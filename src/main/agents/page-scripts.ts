/**
 * Every assumption about the markup of the Gmail and Calendar pages that connected agents
 * need, and nothing else. The assumptions of the rest of Shifted are in `gmail-page.ts`.
 *
 * Google can change these pages at any time. When a tool stops working, fix it here. No
 * script depends on a text of the page, because the page is in the language of the account.
 */

/** The key that Gmail needs for the raw message and the print view. */
export const GMAIL_KEY_SCRIPT = `(() => {
  const key = window.GM_ID_KEY ?? window.GLOBALS?.[9]
  return typeof key === 'string' && /^[0-9a-f]{6,20}$/i.test(key) ? key : null
})()`

/** One conversation in the search results. */
export interface SearchRow {
  conversationId: string
  lastMessageId: string
  unread: boolean
  from: string
  subject: string
  preview: string
  date: string
}

/**
 * The rows of the search results that show now, or `null` while Gmail loads. An empty
 * list means that the table of results is there and has no rows.
 */
export const SEARCH_RESULTS_SCRIPT = `(() => {
  const main = [...document.querySelectorAll('[role="main"]')].find((e) => e.offsetParent !== null)
  if (!main || !main.querySelector('table.F')) return null
  const text = (row, selector) => row.querySelector(selector)?.textContent?.trim() ?? ''
  return [...main.querySelectorAll('tr.zA')].flatMap((row) => {
    const ids = row.querySelector('[data-legacy-thread-id]')
    if (!ids) return []
    return [{
      conversationId: ids.getAttribute('data-legacy-thread-id') ?? '',
      lastMessageId: ids.getAttribute('data-legacy-last-message-id') ?? '',
      unread: row.classList.contains('zE'),
      from: row.querySelector('span[email]')?.getAttribute('email') ?? '',
      subject: text(row, '.bog'),
      preview: text(row, '.y2').replace(/^[\\s-]+/, ''),
      date: row.querySelector('td.xW span')?.getAttribute('title') ?? ''
    }]
  })
})()`

/** What a page with a message to write shows now. */
export type ComposeState = 'ready' | 'reply-opened' | 'has-draft' | null

const MESSAGE_BOX = `[...document.querySelectorAll('div[contenteditable="true"][g_editable="true"]')]
  .find((e) => e.offsetParent !== null)`

/** "ready" when the box for the text of the message shows. */
export const COMPOSE_READY_SCRIPT = `(${MESSAGE_BOX}) ? 'ready' : null`

/**
 * Click "Reply" on the last message of the conversation. A conversation that already has
 * a draft shows the draft in place of the button.
 */
export const OPEN_REPLY_SCRIPT = `(() => {
  if (!document.querySelector('h2.hP')) return null
  if (${MESSAGE_BOX}) return 'has-draft'
  const button = [...document.querySelectorAll('span.ams.bkH')].filter((e) => e.offsetParent !== null).pop()
  if (!button) return null
  button.click()
  return 'reply-opened'
})()`

/** Put the text at the start of the message. Returns true when the text is there. */
export function insertTextScript(text: string): string {
  return `(() => {
    const box = ${MESSAGE_BOX}
    if (!box) return false
    box.focus()
    const range = document.createRange()
    range.setStart(box, 0)
    range.collapse(true)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    const text = ${JSON.stringify(text)}
    document.execCommand('insertText', false, text)
    const plain = (value) => value.replace(/\\s+/g, '')
    return plain(box.innerText).includes(plain(text))
  })()`
}

/** The expression of the field that takes the attachments of the message. */
export const ATTACHMENT_FIELD = `document.querySelector('input[type="file"][name="Filedata"]')`

/** True when the page shows each of these file names. */
export function showsFilesScript(names: readonly string[]): string {
  return `${JSON.stringify(names)}.every((name) => document.body.innerText.includes(name))`
}

/** One event of a Calendar view. */
export interface EventRow {
  eventId: string
  /** The text of the event, as Calendar shows it: the time, the title, the place, the date. */
  text: string
}

/** The events that the Calendar page shows now, or `null` while Calendar loads. */
export const EVENTS_SCRIPT = `(() => {
  if (!document.querySelector('[role="main"]')) return null
  const seen = new Map()
  for (const event of document.querySelectorAll('[data-eventid]')) {
    const eventId = event.getAttribute('data-eventid') ?? ''
    const text = event.innerText.trim()
    if (eventId && text && !seen.has(eventId)) seen.set(eventId, { eventId, text: text.slice(0, 1000) })
  }
  return [...seen.values()]
})()`

export interface EventDetails {
  /** The fields of the event with their labels, in the language of the account. */
  fields: { label: string; value: string }[]
  guests: string[]
}

/** The fields of the event page, or `null` while it loads. */
export const EVENT_DETAILS_SCRIPT = `(() => {
  const fields = [...document.querySelectorAll('input[type="text"], textarea, [contenteditable="true"]')]
    .filter((e) => e.offsetParent !== null)
    .map((e) => ({
      label: e.getAttribute('aria-label') ?? '',
      value: String(e.value ?? e.innerText).trim().slice(0, 20000)
    }))
    .filter((field) => field.label && field.value)
  if (fields.length < 2) return null
  const guests = [...document.querySelectorAll('[data-email]')].map((e) => e.getAttribute('data-email'))
  return { fields, guests: [...new Set(guests)].filter(Boolean).slice(0, 500) }
})()`
