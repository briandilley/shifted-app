/**
 * Reads a raw message (RFC 5322) and turns HTML into text, for connected agents. This
 * module needs no Electron, so that unit tests can use it.
 */
import PostalMime, { type Address } from 'postal-mime'

/** The longest text that a tool returns. */
export const MAX_TEXT_LENGTH = 200_000

export interface MessageAttachment {
  name: string
  type: string
  content: Uint8Array
}

export interface ReadMessage {
  from: string
  to: string
  cc: string
  subject: string
  date: string
  text: string
  attachments: MessageAttachment[]
}

/** Raw messages start with a header line. A Google error page does not. */
export function isRawMessage(bytes: Uint8Array): boolean {
  return /^[!-9;-~]+:[ \t]?/.test(Buffer.from(bytes.subarray(0, 200)).toString('latin1'))
}

function addressText(addresses: readonly Address[] | undefined): string {
  return (addresses ?? [])
    .flatMap((address) => address.group ?? [address])
    .map(({ name, address }) => (name ? `${name} <${address ?? ''}>` : (address ?? '')))
    .join(', ')
}

export async function readRawMessage(bytes: Uint8Array): Promise<ReadMessage> {
  const mail = await PostalMime.parse(bytes)
  return {
    from: addressText(mail.from ? [mail.from] : []),
    to: addressText(mail.to),
    cc: addressText(mail.cc),
    subject: mail.subject ?? '',
    date: mail.date ?? '',
    text: (mail.text?.trim() || htmlToText(mail.html ?? '')).trim(),
    attachments: mail.attachments.map((attachment, index) => ({
      name: attachment.filename || `attachment-${index + 1}`,
      type: attachment.mimeType,
      content:
        typeof attachment.content === 'string'
          ? Buffer.from(attachment.content, 'utf8')
          : new Uint8Array(attachment.content)
    }))
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

function decodeEntity(match: string, name: string): string {
  if (name.startsWith('#')) {
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
  }
  return ENTITIES[name.toLowerCase()] ?? match
}

/** The text of an HTML page, with line breaks where a block ends. For reading only. */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<(br|hr)\b[^>]*>|<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, decodeEntity)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Cut a long text, and say so. */
export function limitText(text: string): string {
  return text.length <= MAX_TEXT_LENGTH
    ? text
    : `${text.slice(0, MAX_TEXT_LENGTH)}\n\n[Shifted cut this text. It has ${text.length} characters.]`
}

/**
 * A file name that is safe in the folder of the attachments: no path, no control
 * characters, no leading dot, and none of the characters that Windows refuses.
 */
export function safeFileName(name: string): string {
  const cleaned = [...name.normalize('NFC')]
    .map((character) =>
      character < ' ' || character === '\u007f' || '<>:"/\\|?*'.includes(character)
        ? '_'
        : character
    )
    .join('')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(-150)
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) || cleaned === ''
    ? `file-${cleaned}`
    : cleaned
}
