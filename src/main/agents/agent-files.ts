/**
 * The files of connected agents: the attachments that an agent downloads, and the files
 * that an agent wants to put on a draft.
 *
 * Downloaded attachments go to a folder in the user data folder that only the person can
 * read. Shifted empties it when it starts and when it quits.
 */
import { dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { realpath, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import type { AttachRule } from '../../shared/api'
import { AgentError } from './agent-error'
import { isAllowedFile, MAX_ATTACHMENT_BYTES, rulesToOffer } from './attach-rules'
import { safeFileName, type MessageAttachment } from './raw-message'

export const AGENT_ATTACHMENTS_FOLDER = 'agent-attachments'

export interface FileToAttach {
  /** The real path, with no symbolic link in it. */
  path: string
  name: string
  size: number
}

/** The size for the person, for example "1.4 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/** One line of a message box. A path or a name cannot add lines to it. */
function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?').slice(0, 400)
}

/** Find the files that the agent named, and check them. Nothing is read or sent yet. */
export async function findFiles(paths: readonly string[]): Promise<FileToAttach[]> {
  const files: FileToAttach[] = []
  for (const given of paths) {
    if (!isAbsolute(given)) throw new AgentError('Give the full path of each file.')
    const path = await realpath(given).catch(() => {
      throw new AgentError(`Shifted found no file at ${given}.`)
    })
    const info = await stat(path)
    if (!info.isFile()) throw new AgentError(`${given} is not a file.`)
    if (!files.some((file) => file.path === path)) {
      files.push({ path, name: basename(path), size: info.size })
    }
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_ATTACHMENT_BYTES) {
    throw new AgentError('The files are larger than 25 MB together. Gmail does not send them.')
  }
  return files
}

export interface AttachQuestion {
  files: readonly FileToAttach[]
  agent: string
  accountName: string
  /** The recipients of a new message, or `null` for a reply. */
  recipients: readonly string[] | null
}

/**
 * Ask the person once about all files of a draft.
 *
 * @returns Whether to attach them, and the rules of "Always allow".
 */
async function askToAttach(
  window: BrowserWindow,
  { files, agent, accountName, recipients }: AttachQuestion
): Promise<{ allowed: boolean; rules: AttachRule[] }> {
  const offer = rulesToOffer(
    files.map((file) => file.path),
    homedir()
  )
  const many = files.length > 1
  const answers: { label: string; rules: AttachRule[] | null }[] = [
    { label: 'Attach', rules: [] },
    { label: "Don't attach", rules: null },
    ...(offer.files.length > 0
      ? [
          {
            label: many ? 'Always allow these files' : 'Always allow this file',
            rules: offer.files
          }
        ]
      : []),
    ...(offer.folders.length > 0
      ? [
          {
            label:
              offer.folders.length > 1 ? 'Always allow these folders' : 'Always allow this folder',
            rules: offer.folders
          }
        ]
      : [])
  ]
  const { response } = await dialog.showMessageBox(window, {
    type: 'question',
    message: many
      ? `Attach ${files.length} files to this draft?`
      : `Attach ${oneLine(files[0]?.name ?? '')} to this draft?`,
    detail: [
      `${oneLine(agent)} wants to attach:`,
      ...files.map((file) => `${oneLine(file.path)} (${sizeText(file.size)})`),
      '',
      `Account: ${accountName}`,
      recipients === null
        ? 'To: the people in the reply in this window'
        : `To: ${recipients.length > 0 ? recipients.map(oneLine).join(', ') : 'nobody yet'}`,
      '',
      'Gmail uploads the files to the draft at once. Nothing is sent until you click Send.'
    ].join('\n'),
    buttons: answers.map((answer) => answer.label),
    defaultId: 1,
    cancelId: 1,
    noLink: true
  })
  const rules = answers[response]?.rules ?? null
  return { allowed: rules !== null, rules: rules ?? [] }
}

export interface AgentFilesDeps {
  rules(): readonly AttachRule[]
  addRules(rules: readonly AttachRule[]): void
}

export class AgentFiles {
  private readonly folder: string

  constructor(
    userData: string,
    private readonly deps: AgentFilesDeps
  ) {
    this.folder = join(userData, AGENT_ATTACHMENTS_FOLDER)
  }

  /** True when the person allows the files, now or with a rule from before. */
  async mayAttach(window: BrowserWindow, question: AttachQuestion): Promise<boolean> {
    const rules = this.deps.rules()
    if (question.files.every((file) => isAllowedFile(file.path, rules))) return true
    const { allowed, rules: added } = await askToAttach(window, question)
    if (added.length > 0) this.deps.addRules(added)
    return allowed
  }

  /** Save an attachment of a message. Returns its path. */
  async save(attachment: MessageAttachment): Promise<string> {
    if (attachment.content.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new AgentError('This attachment is larger than 25 MB.')
    }
    const folder = join(this.folder, randomUUID())
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const path = join(folder, safeFileName(attachment.name))
    await writeFile(path, attachment.content, { mode: 0o600, flag: 'wx' })
    return path
  }

  /** Delete every downloaded attachment. */
  empty(): void {
    try {
      rmSync(this.folder, { recursive: true, force: true })
    } catch (error) {
      console.error('Shifted could not delete the attachments of connected agents:', error)
    }
  }
}
