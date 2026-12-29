/**
 * What connected agents do with Gmail and Calendar of one account. See
 * `docs/adr/0007-read-google-pages-for-agents.md` in the spec repo.
 *
 * - Whole messages and conversations come from requests with the session of the account.
 *   Gmail does not mark them as read.
 * - Search results and events come from hidden pages.
 * - Drafts open in a child window. Nothing here clicks Send, Save, or Delete.
 */
import type { BrowserWindow, Session, WebContents } from 'electron'
import {
  calendarEventUrl,
  calendarNewEventUrl,
  calendarWeekUrl,
  gmailConversationUrl,
  gmailNewMessageUrl,
  gmailPrintUrl,
  gmailRawMessageUrl,
  gmailSearchUrl,
  gmailUrl
} from '../google-urls'
import { sessionGet, type SessionResponse } from '../session-fetch'
import { AgentError, SIGNED_OUT_MESSAGE } from './agent-error'
import { checkSignedIn, loadPage, wait, waitFor, type AgentPages } from './agent-pages'
import {
  ATTACHMENT_FIELD,
  COMPOSE_READY_SCRIPT,
  EVENT_DETAILS_SCRIPT,
  EVENTS_SCRIPT,
  GMAIL_KEY_SCRIPT,
  insertTextScript,
  OPEN_REPLY_SCRIPT,
  SEARCH_RESULTS_SCRIPT,
  showsFilesScript,
  type ComposeState,
  type EventDetails,
  type EventRow,
  type SearchRow
} from './page-scripts'
import { htmlToText, isRawMessage, readRawMessage, type ReadMessage } from './raw-message'

const PAGE_TIMEOUT_MS = 30_000
/** A message has at most 25 MB of attachments, and base64 adds a third. */
const MAX_MESSAGE_BYTES = 50 * 1024 * 1024
const MESSAGE_TIMEOUT_MS = 120_000

const CHANGED_MESSAGE =
  'Shifted cannot read this page of Google. Google can have changed it. An update of Shifted can fix this.'

export interface NewMessage {
  to: readonly string[]
  cc: readonly string[]
  bcc: readonly string[]
  subject: string
  body: string
}

export interface NewEvent {
  title: string
  dates: string
  details: string
  location: string
  guests: readonly string[]
}

export interface AgentGoogleDeps {
  pages: AgentPages
  session(accountId: string): Session
  /** Open a child window of the account that does not take the focus. */
  openDraftWindow(accountId: string): BrowserWindow
}

export class AgentGoogle {
  /** The key of the Gmail page of each account, in memory only. */
  private readonly keys = new Map<string, string>()

  constructor(private readonly deps: AgentGoogleDeps) {}

  /** Forget what belongs to the session of the account. */
  forget(accountId: string): void {
    this.keys.delete(accountId)
    this.deps.pages.close(accountId)
  }

  async search(accountId: string, query: string): Promise<SearchRow[]> {
    return this.deps.pages.use(accountId, 'gmail', async (contents) => {
      // Load Gmail again for each search. In an open Gmail, the results of the search
      // before stay on the page for a moment, and look like the new ones.
      await loadPage(contents, 'about:blank')
      await loadPage(contents, gmailSearchUrl(query))
      let rows = await waitFor<SearchRow[]>(contents, SEARCH_RESULTS_SCRIPT, PAGE_TIMEOUT_MS)
      if (rows?.length === 0) {
        // The table shows with its rows. Look once more, in case it did not.
        await wait(1000)
        rows = await waitFor<SearchRow[]>(contents, SEARCH_RESULTS_SCRIPT, 1000)
      }
      checkSignedIn(contents)
      if (!rows) throw new AgentError(CHANGED_MESSAGE)
      // Gmail can show a result twice: in "most relevant", and in the list.
      return [...new Map(rows.map((row) => [row.conversationId, row])).values()]
    })
  }

  async readMessage(accountId: string, messageId: string): Promise<ReadMessage> {
    const response = await this.getWithKey(
      accountId,
      (key) => gmailRawMessageUrl(key, messageId),
      (candidate) => isRawMessage(candidate.bytes())
    )
    return readRawMessage(response.bytes())
  }

  async readConversation(accountId: string, conversationId: string): Promise<string> {
    const response = await this.getWithKey(
      accountId,
      (key) => gmailPrintUrl(key, conversationId),
      (candidate) => candidate.bytes().includes('class="message"')
    )
    return htmlToText(response.bytes().toString('utf8'))
  }

  /** The events of the week that has the date. */
  async listEvents(accountId: string, date: string): Promise<EventRow[]> {
    return this.deps.pages.use(accountId, 'calendar', async (contents) => {
      await loadPage(contents, 'about:blank')
      await loadPage(contents, calendarWeekUrl(date))
      const first = await waitFor<EventRow[]>(contents, EVENTS_SCRIPT, PAGE_TIMEOUT_MS)
      checkSignedIn(contents)
      if (!first) throw new AgentError(CHANGED_MESSAGE)
      let events: EventRow[] = first
      // The events of each calendar come one after the other. Wait until no more come.
      const end = Date.now() + 15_000
      for (let quietMs = 0; quietMs < 2000 && Date.now() < end; quietMs += 500) {
        await wait(500)
        const now: EventRow[] = (await waitFor<EventRow[]>(contents, EVENTS_SCRIPT, 1000)) ?? events
        if (now.length !== events.length) quietMs = 0
        events = now
      }
      return events
    })
  }

  async readEvent(accountId: string, eventId: string): Promise<EventDetails> {
    return this.deps.pages.use(accountId, 'calendar', async (contents) => {
      await loadPage(contents, 'about:blank')
      await loadPage(contents, calendarEventUrl(eventId))
      const first = await waitFor(contents, EVENT_DETAILS_SCRIPT, PAGE_TIMEOUT_MS)
      checkSignedIn(contents)
      if (!first) throw new AgentError('Shifted found no event with this ID.')
      // The guests and the description come a moment after the title.
      await wait(1500)
      const details = await waitFor<EventDetails>(contents, EVENT_DETAILS_SCRIPT, 1000)
      // Leave the page of the event, so that nothing can change it.
      await loadPage(contents, 'about:blank')
      if (!details) throw new AgentError(CHANGED_MESSAGE)
      return details
    })
  }

  /** Open a new message in a child window. The person clicks Send. */
  async draftMessage(accountId: string, message: NewMessage): Promise<BrowserWindow> {
    const url = gmailNewMessageUrl({
      to: message.to.join(','),
      cc: message.cc.join(','),
      bcc: message.bcc.join(','),
      subject: message.subject
    })
    return this.draft(accountId, url, async (contents) => {
      const ready = await waitFor<ComposeState>(contents, COMPOSE_READY_SCRIPT, PAGE_TIMEOUT_MS)
      checkSignedIn(contents)
      if (!ready) throw new AgentError(CHANGED_MESSAGE)
      await this.insertText(contents, message.body)
    })
  }

  /** Open a reply to the last message of a conversation in a child window. */
  async draftReply(
    accountId: string,
    conversationId: string,
    body: string
  ): Promise<BrowserWindow> {
    return this.draft(accountId, gmailConversationUrl(conversationId), async (contents) => {
      const state = await waitFor<ComposeState>(contents, OPEN_REPLY_SCRIPT, PAGE_TIMEOUT_MS)
      checkSignedIn(contents)
      if (state === 'has-draft') {
        throw new AgentError(
          'This conversation already has a draft. Shifted does not change it. The person can edit it, or delete it first.'
        )
      }
      if (state !== 'reply-opened') {
        throw new AgentError(
          'Shifted could not open a reply in this conversation. Check the conversation ID.'
        )
      }
      const ready = await waitFor<ComposeState>(contents, COMPOSE_READY_SCRIPT, PAGE_TIMEOUT_MS)
      if (!ready) throw new AgentError(CHANGED_MESSAGE)
      await this.insertText(contents, body)
    })
  }

  /** Open a new event in a child window. The person clicks Save. */
  async draftEvent(accountId: string, event: NewEvent): Promise<BrowserWindow> {
    return this.draft(accountId, calendarNewEventUrl(event), async (contents) => {
      const ready = await waitFor(contents, EVENT_DETAILS_SCRIPT, PAGE_TIMEOUT_MS)
      checkSignedIn(contents)
      if (!ready) throw new AgentError(CHANGED_MESSAGE)
    })
  }

  /**
   * Put files on the open draft. Gmail uploads them at once, so the person must have
   * allowed them before.
   *
   * @param names The names of the files, as the page shows them.
   */
  async attach(
    window: BrowserWindow,
    paths: readonly string[],
    names: readonly string[]
  ): Promise<void> {
    if (window.isDestroyed()) throw new AgentError('The person closed the draft.')
    const contents = window.webContents
    const cdp = contents.debugger
    // The debugger of Electron works inside Shifted. It opens no port.
    cdp.attach('1.3')
    try {
      const answer = (await cdp.sendCommand('Runtime.evaluate', {
        expression: ATTACHMENT_FIELD
      })) as { result: { objectId?: string } }
      const { objectId } = answer.result
      if (!objectId) throw new AgentError(CHANGED_MESSAGE)
      await cdp.sendCommand('DOM.setFileInputFiles', { files: [...paths], objectId })
    } finally {
      cdp.detach()
    }
    if (!(await waitFor<boolean>(contents, showsFilesScript(names), PAGE_TIMEOUT_MS))) {
      throw new AgentError('Gmail did not show the attachments. The person must check the draft.')
    }
  }

  private async draft(
    accountId: string,
    url: string,
    fill: (contents: WebContents) => Promise<void>
  ): Promise<BrowserWindow> {
    const window = this.deps.openDraftWindow(accountId)
    try {
      await loadPage(window.webContents, url)
      await fill(window.webContents)
      return window
    } catch (error) {
      if (window.isDestroyed()) throw new AgentError('The person closed the draft.')
      window.destroy()
      throw error
    }
  }

  private async insertText(contents: WebContents, text: string): Promise<void> {
    if (text === '') return
    const done = (await contents.executeJavaScript(insertTextScript(text))) as boolean
    if (!done) throw new AgentError(CHANGED_MESSAGE)
  }

  /**
   * Send a request that needs the key of the Gmail page. An old key fails, so Shifted
   * reads the key again once.
   */
  private async getWithKey(
    accountId: string,
    url: (key: string) => string,
    isGood: (response: SessionResponse) => boolean
  ): Promise<SessionResponse> {
    const known = this.keys.get(accountId)
    for (const key of known ? [known, undefined] : [undefined]) {
      const target = url(key ?? (await this.readKey(accountId)))
      const response = await sessionGet(
        this.deps.session(accountId),
        target,
        MESSAGE_TIMEOUT_MS,
        MAX_MESSAGE_BYTES
      ).catch(() => {
        throw new AgentError('Google did not answer. The computer can be offline.')
      })
      if (response.status === 200 && isGood(response)) return response
      if (response.status === 401 || response.status === 403) {
        throw new AgentError(SIGNED_OUT_MESSAGE)
      }
    }
    throw new AgentError('Shifted found no mail with this ID.')
  }

  private readKey(accountId: string): Promise<string> {
    return this.deps.pages.use(accountId, 'gmail', async (contents) => {
      let key = await waitFor<string>(contents, GMAIL_KEY_SCRIPT, 0)
      if (!key) {
        await loadPage(contents, gmailUrl())
        key = await waitFor<string>(contents, GMAIL_KEY_SCRIPT, PAGE_TIMEOUT_MS)
        checkSignedIn(contents)
      }
      if (!key) throw new AgentError(CHANGED_MESSAGE)
      this.keys.set(accountId, key)
      return key
    })
  }
}
