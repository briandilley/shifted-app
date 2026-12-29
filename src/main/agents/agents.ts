/**
 * Connected agents: the MCP server, its configuration, and the activity list. See
 * "Connected agents" in `docs/spec/PRODUCT.md`.
 */
import { app, clipboard, type BrowserWindow } from 'electron'
import { chmodSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  type AgentAction,
  type AgentActivity,
  type AgentSetup,
  type AgentsState,
  type AttachRule
} from '../../shared/api'
import type { Accounts } from '../accounts'
import { calendarEventUrl, gmailConversationUrl } from '../google-urls'
import { AgentError, SIGNED_OUT_MESSAGE } from './agent-error'
import { AgentFiles, findFiles, sizeText, type FileToAttach } from './agent-files'
import { AgentGoogle } from './agent-google'
import { AgentPages } from './agent-pages'
import { AgentServer } from './agent-server'
import { createAgentMcpServer, type AgentWork, type DraftResult } from './agent-tools'
import { AgentsStore, newToken, type AgentsConfig } from './agents-store'
import { limitText } from './raw-message'

/** The activity list keeps this many entries, in memory only. */
const MAX_ACTIVITY = 200
/** A broken agent must not fill the screen with windows. */
const MAX_OPEN_DRAFTS = 10

const HELPER_NAME = process.platform === 'win32' ? 'shifted-mcp.exe' : 'shifted-mcp'

/** The helper program that ships with Shifted, or the one of `scripts/build-helper.mjs`. */
function shippedHelperPath(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'helper', HELPER_NAME)
  const os = { darwin: 'mac', win32: 'win' }[process.platform as string] ?? 'linux'
  return resolve(app.getAppPath(), 'build', 'helper', `${os}-${process.arch}`, HELPER_NAME)
}

export class Agents {
  private config: AgentsConfig
  private readonly store: AgentsStore
  private readonly pages = new AgentPages()
  private readonly files: AgentFiles
  private readonly google: AgentGoogle
  private readonly server: AgentServer
  private readonly activity: AgentActivity[] = []
  private readonly drafts = new Set<BrowserWindow>()
  private readonly listeners = new Set<(state: AgentsState) => void>()
  private running = false
  private problem: string | null = null
  /** The end of the last start or stop of the server, so that they never overlap. */
  private last: Promise<void> = Promise.resolve()

  constructor(
    private readonly accounts: Accounts,
    private readonly userData: string
  ) {
    this.store = new AgentsStore(userData)
    this.config = this.store.load()
    this.files = new AgentFiles(userData, {
      rules: () => this.config.attachRules,
      addRules: (rules) => this.addAttachRules(rules)
    })
    this.google = new AgentGoogle({
      pages: this.pages,
      session: (accountId) => accounts.sessionOf(accountId),
      openDraftWindow: (accountId) => this.openDraftWindow(accountId)
    })
    this.server = new AgentServer({
      token: () => this.config.token,
      createServer: () =>
        createAgentMcpServer(app.getVersion(), (agent, action) => this.work(agent, action))
    })
    accounts.onAgentAccessEnded((accountId) => this.google.forget(accountId))
  }

  /** Start the server if it is on in the configuration. */
  start(): void {
    this.files.empty()
    if (this.config.enabled) this.apply()
  }

  /** Shifted quits. */
  stop(): void {
    this.pages.closeAll()
    this.files.empty()
    this.running = false
    void this.server.stop()
  }

  state(): AgentsState {
    return {
      enabled: this.config.enabled,
      running: this.running,
      problem: this.problem,
      attachRules: [...this.config.attachRules],
      activity: [...this.activity]
    }
  }

  subscribe(listener: (state: AgentsState) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Turn the MCP server on or off. */
  setEnabled(enabled: boolean): void {
    if (this.config.enabled === enabled) return
    this.save({ enabled })
    this.apply()
  }

  /** Make a new token. Every agent needs the new setup, except those with the helper. */
  renewToken(): void {
    this.save({ token: newToken() })
    // A new start ends the sessions of the old token.
    if (this.config.enabled) this.apply()
  }

  removeAttachRule(rule: AttachRule): void {
    this.save({
      attachRules: this.config.attachRules.filter(
        (candidate) => candidate.kind !== rule.kind || candidate.path !== rule.path
      )
    })
  }

  /**
   * Copy the setup for an agent. The token goes from the main process to the clipboard,
   * so that no screen has it.
   */
  copySetup(setup: AgentSetup): void {
    if (this.config.port === 0) return
    const shifted =
      setup === 'helper'
        ? { command: this.helperPath() }
        : {
            type: 'http',
            url: `http://127.0.0.1:${this.config.port}/mcp`,
            headers: { Authorization: `Bearer ${this.config.token}` }
          }
    clipboard.writeText(JSON.stringify({ mcpServers: { shifted } }, null, 2))
  }

  /**
   * The path of the helper program. An AppImage has another path at each start, so its
   * helper is a copy in the user data folder.
   */
  private helperPath(): string {
    const shipped = shippedHelperPath()
    return process.env['APPIMAGE'] ? join(this.userData, HELPER_NAME) : shipped
  }

  private copyHelper(): void {
    if (!process.env['APPIMAGE']) return
    try {
      copyFileSync(shippedHelperPath(), this.helperPath())
      chmodSync(this.helperPath(), 0o755)
    } catch (error) {
      // An agent that runs the helper now keeps the old copy in use.
      console.error('Shifted could not copy its helper program:', error)
    }
  }

  private save(change: Partial<AgentsConfig>): void {
    this.config = { ...this.config, ...change }
    this.store.save(this.config)
    this.publish()
  }

  private publish(): void {
    this.accounts.setAgentServerRunning(this.running)
    const state = this.state()
    for (const listener of this.listeners) listener(state)
  }

  private addAttachRules(rules: readonly AttachRule[]): void {
    const added = rules.filter(
      (rule) =>
        !this.config.attachRules.some(
          (candidate) => candidate.kind === rule.kind && candidate.path === rule.path
        )
    )
    this.save({ attachRules: [...this.config.attachRules, ...added] })
  }

  /** Start or stop the server, as the configuration says. */
  private apply(): void {
    this.last = this.last.then(async () => {
      this.running = false
      this.problem = null
      await this.server.stop()
      if (!this.config.enabled) {
        this.pages.closeAll()
        this.publish()
        return
      }
      this.copyHelper()
      try {
        const port = await this.server.start(this.config.port)
        this.running = true
        this.save({ port })
      } catch (error) {
        console.error('Shifted could not start its MCP server:', error)
        this.problem =
          'The MCP server could not start, because another program uses its port. Turn it off and on to get a new port. Then copy the setup again.'
        // The next start takes any free port.
        this.save({ port: 0 })
      }
    })
  }

  private openDraftWindow(accountId: string): BrowserWindow {
    if (this.drafts.size >= MAX_OPEN_DRAFTS) {
      throw new AgentError(
        `${MAX_OPEN_DRAFTS} drafts are open. The person must send or close some of them first.`
      )
    }
    const window = this.accounts.openDraftWindow(accountId)
    this.drafts.add(window)
    window.once('closed', () => this.drafts.delete(window))
    return window
  }

  private record(agent: string, action: AgentAction, accountName: string | null): void {
    this.activity.unshift({ at: Date.now(), agent, action, accountName })
    this.activity.length = Math.min(this.activity.length, MAX_ACTIVITY)
    this.publish()
  }

  /** The account with this address, if agents can use it. */
  private findAccount(address: string): { id: string; email: string } {
    const wanted = address.trim().toLowerCase()
    const account = this.accounts
      .state()
      .accounts.find(
        (candidate) => candidate.agentAccess && candidate.email.toLowerCase() === wanted
      )
    if (!account || !account.email) {
      // The same answer for an account without agent access, so that it stays invisible.
      throw new AgentError(
        'No account with this address is available to you. Use list_accounts to see the accounts.'
      )
    }
    if (account.status !== 'signed-in') throw new AgentError(SIGNED_OUT_MESSAGE)
    return { id: account.id, email: account.email }
  }

  /** The work of one tool call. */
  private work(agent: string, action: AgentAction): AgentWork {
    /** Find the account, write the call in the activity list, and do the task. */
    const on = async <T>(
      address: string,
      task: (account: { id: string; email: string }) => Promise<T>
    ): Promise<T> => {
      const account = this.findAccount(address)
      this.record(agent, action, account.email)
      const result = await task(account)
      // The person can turn the access off during a slow task.
      this.findAccount(address)
      return result
    }

    const attach = async (
      window: BrowserWindow,
      files: readonly FileToAttach[],
      accountName: string,
      recipients: readonly string[] | null
    ): Promise<string> => {
      if (files.length === 0) return ''
      const allowed = await this.files.mayAttach(window, { files, agent, accountName, recipients })
      if (!allowed) return ' The person did not allow the files, so the draft has no attachments.'
      await this.google.attach(
        window,
        files.map((file) => file.path),
        files.map((file) => file.name)
      )
      return ` It has ${files.length === 1 ? 'the file' : `the ${files.length} files`}.`
    }

    return {
      listAccounts: () => {
        this.record(agent, action, null)
        return this.accounts
          .state()
          .accounts.filter((account) => account.agentAccess && account.email)
          .map((account) => ({
            account: account.email,
            nickname: account.nickname || undefined,
            signed_in: account.status === 'signed-in',
            unread: account.unreadCount ?? undefined
          }))
      },
      searchMail: (address, query) =>
        on(address, async ({ id }) =>
          (await this.google.search(id, query)).map((row) => ({
            conversation_id: row.conversationId,
            last_message_id: row.lastMessageId,
            unread: row.unread,
            from: row.from,
            subject: row.subject,
            preview: row.preview,
            date: row.date
          }))
        ),
      readMessage: (address, messageId) =>
        on(address, async ({ id }) => {
          const { attachments, text, ...headers } = await this.google.readMessage(id, messageId)
          return {
            ...headers,
            attachments: attachments.map((attachment, index) => ({
              attachment: index + 1,
              name: attachment.name,
              type: attachment.type,
              size: sizeText(attachment.content.byteLength)
            })),
            text: limitText(text)
          }
        }),
      readConversation: (address, conversationId) =>
        on(address, async ({ id }) =>
          limitText(await this.google.readConversation(id, conversationId))
        ),
      downloadAttachment: (address, messageId, attachment) =>
        on(address, async ({ id }) => {
          const message = await this.google.readMessage(id, messageId)
          const found = message.attachments[attachment - 1]
          if (!found) throw new AgentError('The message has no attachment with this number.')
          // Check again before a file reaches the disk.
          this.findAccount(address)
          return { path: await this.files.save(found), type: found.type }
        }),
      draftMessage: (address, { files, ...message }) =>
        on(address, async ({ id, email }): Promise<DraftResult> => {
          const found = await findFiles(files)
          const window = await this.google.draftMessage(id, message)
          const recipients = [...message.to, ...message.cc, ...message.bcc]
          const attached = await attach(window, found, email, recipients)
          return { result: `The draft is open for the person. It is not sent.${attached}` }
        }),
      draftReply: (address, { conversationId, body, files }) =>
        on(address, async ({ id, email }): Promise<DraftResult> => {
          const found = await findFiles(files)
          const window = await this.google.draftReply(id, conversationId, body)
          const attached = await attach(window, found, email, null)
          return { result: `The reply is open for the person. It is not sent.${attached}` }
        }),
      listEvents: (address, date) =>
        on(address, async ({ id }) =>
          (await this.google.listEvents(id, date)).map((event) => ({
            event_id: event.eventId,
            text: event.text
          }))
        ),
      readEvent: (address, eventId) => on(address, ({ id }) => this.google.readEvent(id, eventId)),
      draftEvent: (address, event) =>
        on(address, async ({ id }): Promise<DraftResult> => {
          await this.google.draftEvent(id, event)
          return { result: 'The event is open for the person. It is not saved.' }
        }),
      showMessage: (address, conversationId) =>
        on(address, async ({ id }): Promise<DraftResult> => {
          this.accounts.showInGoogleApp(id, 'gmail', gmailConversationUrl(conversationId))
          return Promise.resolve({ result: 'Shifted shows the conversation.' })
        }),
      showEvent: (address, eventId) =>
        on(address, async ({ id }): Promise<DraftResult> => {
          this.accounts.showInGoogleApp(id, 'calendar', calendarEventUrl(eventId))
          return Promise.resolve({ result: 'Shifted shows the event.' })
        })
    }
  }
}
