/**
 * The hidden Google pages of connected agents. An agent never uses the pages that the
 * person sees, so that it cannot change what the person reads or writes.
 *
 * Each account has at most one hidden Gmail page and one hidden Calendar page. A page
 * loads when a tool needs it, does one task at a time, and closes 5 minutes after the
 * last task.
 */
import { BrowserWindow, type WebContents } from 'electron'
import type { GoogleApp } from '../../shared/api'
import { accountSession, googlePageWebPreferences } from '../account-session'
import { isCalendarLink, isGmailLink, isSignInPageUrl } from '../google-urls'
import { AgentError, SIGNED_OUT_MESSAGE } from './agent-error'

export const AGENT_PAGE_IDLE_MS = 5 * 60 * 1000
const LOAD_TIMEOUT_MS = 45_000
const POLL_MS = 200

/** The web contents of the hidden pages. */
const hiddenPages = new WeakSet<WebContents>()

/** True for a hidden page of connected agents. It gets no permission and no download. */
export function isAgentPage(contents: WebContents | null): boolean {
  return contents !== null && hiddenPages.has(contents)
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Load a URL. A redirect in the page stops the first load, which is not a failure. */
export async function loadPage(contents: WebContents, url: string): Promise<void> {
  const load = contents.loadURL(url).catch((error: unknown) => {
    if ((error as { code?: string }).code === 'ERR_ABORTED') return
    throw new AgentError('Google did not answer. The computer can be offline.')
  })
  await Promise.race([
    load,
    wait(LOAD_TIMEOUT_MS).then(() => {
      throw new AgentError('Google did not answer in time.')
    })
  ])
}

/**
 * Run a script of `page-scripts.ts` once. This is the only place that runs a script for
 * connected agents.
 *
 * @returns The value, or `null` when the script fails, for example while the page changes.
 */
export async function runInPage<T>(contents: WebContents, script: string): Promise<T | null> {
  return (await contents.executeJavaScript(script).catch(() => null)) as T | null
}

/**
 * Run the script until it returns something other than `null` or `false`.
 *
 * @returns The value, or `null` when the time ends or the page closes.
 */
export async function waitFor<T>(
  contents: WebContents,
  script: string,
  timeoutMs: number
): Promise<T | null> {
  const end = Date.now() + timeoutMs
  while (!contents.isDestroyed()) {
    // A script fails while the page changes. Then try again.
    const value = await runInPage<T>(contents, script)
    if (value !== null && (value as unknown) !== false) return value
    if (Date.now() >= end) break
    await wait(POLL_MS)
  }
  return null
}

/** Fail when the page is not a page of Gmail or Calendar: Google signed the account out. */
export function checkSignedIn(contents: WebContents): void {
  const url = contents.isDestroyed() ? '' : contents.getURL()
  if (!isGmailLink(url) && !isCalendarLink(url)) throw new AgentError(SIGNED_OUT_MESSAGE)
}

interface HiddenPage {
  window: BrowserWindow
  /** The end of the last task. */
  last: Promise<unknown>
  waiting: number
  timer: ReturnType<typeof setTimeout> | null
}

export class AgentPages {
  private readonly pages = new Map<string, HiddenPage>()

  constructor(private readonly idleMs = AGENT_PAGE_IDLE_MS) {}

  /** Run a task on the hidden page of the account, after the tasks that already wait. */
  async use<T>(
    accountId: string,
    googleApp: GoogleApp,
    task: (contents: WebContents) => Promise<T>
  ): Promise<T> {
    const key = `${accountId} ${googleApp}`
    const page = this.pages.get(key) ?? this.open(key, accountId)
    if (page.timer) clearTimeout(page.timer)
    page.timer = null
    page.waiting++
    const run = page.last.then(() => {
      if (page.window.isDestroyed()) throw new AgentError('Shifted closed the page.')
      return task(page.window.webContents)
    })
    page.last = run.catch(() => undefined)
    try {
      return await run
    } finally {
      page.waiting--
      if (page.waiting === 0 && !page.window.isDestroyed()) {
        page.timer = setTimeout(() => page.window.destroy(), this.idleMs)
      }
    }
  }

  /** Close the hidden pages of the account, for example before its session is deleted. */
  close(accountId: string): void {
    for (const [key, page] of this.pages) {
      if (key.startsWith(`${accountId} `)) page.window.destroy()
    }
  }

  closeAll(): void {
    for (const page of [...this.pages.values()]) page.window.destroy()
  }

  private open(key: string, accountId: string): HiddenPage {
    const window = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: googlePageWebPreferences(accountSession(accountId), true)
    })
    const contents = window.webContents
    hiddenPages.add(contents)
    // A hidden page must do its work at full speed, and make no sound.
    contents.setBackgroundThrottling(false)
    contents.setAudioMuted(true)
    // It opens nothing, and it stays on Gmail, Calendar, and the cookie trips of Google.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => {
      if (!event.isMainFrame) return
      if (!isGmailLink(event.url) && !isCalendarLink(event.url) && !isSignInPageUrl(event.url)) {
        event.preventDefault()
      }
    })
    contents.on('will-prevent-unload', (event) => event.preventDefault())
    contents.on('render-process-gone', () => {
      if (!window.isDestroyed()) window.destroy()
    })
    const page: HiddenPage = { window, last: Promise.resolve(), waiting: 0, timer: null }
    window.on('closed', () => {
      if (page.timer) clearTimeout(page.timer)
      if (this.pages.get(key) === page) this.pages.delete(key)
    })
    this.pages.set(key, page)
    return page
  }
}
