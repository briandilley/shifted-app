/**
 * The parts of the fake Gmail and Calendar that connected agents use. They have the markup
 * that `src/main/agents/page-scripts.ts` looks for, as the real pages had on 2026-12-28.
 */
export interface FakeMessage {
  /** Hexadecimal, like the IDs of Gmail. */
  id: string
  conversationId: string
  from: string
  to: string
  subject: string
  text: string
  attachment?: { name: string; content: string }
}

export const FAKE_GMAIL_KEY = '0123456789'

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
}

function rawMessage(message: FakeMessage): string {
  const headers = [
    `From: ${message.from}`,
    `To: ${message.to}`,
    `Subject: ${message.subject}`,
    'Date: Mon, 28 Dec 2026 10:00:00 +0000',
    'MIME-Version: 1.0'
  ]
  if (!message.attachment) {
    return [...headers, 'Content-Type: text/plain; charset=utf-8', '', message.text].join('\r\n')
  }
  return [
    ...headers,
    'Content-Type: multipart/mixed; boundary="part"',
    '',
    '--part',
    'Content-Type: text/plain; charset=utf-8',
    '',
    message.text,
    '--part',
    `Content-Type: application/octet-stream; name="${message.attachment.name}"`,
    `Content-Disposition: attachment; filename="${message.attachment.name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(message.attachment.content).toString('base64'),
    '--part--',
    ''
  ].join('\r\n')
}

/** The compose form: the box for the text, and the field for the attachments. */
const COMPOSE_FORM = `<div contenteditable="true" g_editable="true" style="min-height: 100px"></div>
<input type="file" name="Filedata" multiple style="display: none" /><p id="files"></p>`

const SHOW_FILES = `document.querySelector('input[name="Filedata"]').onchange = (event) => {
  document.getElementById('files').textContent = [...event.target.files].map((f) => f.name + ' ' + f.size).join(', ')
}`

/** The answer of `/gmail/?view=…`, or `undefined` for the normal page. */
export function gmailAgentPage(
  url: URL,
  messages: readonly FakeMessage[]
): { type: string; body: string } | undefined {
  const html = 'text/html; charset=utf-8'
  const query = url.searchParams
  const view = query.get('view')
  const id = query.get('th')
  if (view === 'cm') {
    return {
      type: html,
      body: `<!doctype html><title>Compose</title><p id="fields">${escapeHtml(
        ['to', 'cc', 'bcc', 'su'].map((name) => `${name}=${query.get(name)}`).join(' ')
      )}</p>${COMPOSE_FORM}<script>${SHOW_FILES}</script>`
    }
  }
  if (view !== 'att' && view !== 'pt') return undefined
  const noMail = { type: html, body: '<!doctype html><title>Gmail</title><p>Error</p>' }
  if (query.get('ik') !== FAKE_GMAIL_KEY) return noMail
  if (view === 'att') {
    const message = messages.find((candidate) => candidate.id === id)
    return message ? { type: 'message/rfc822', body: rawMessage(message) } : noMail
  }
  const conversation = messages.filter((candidate) => candidate.conversationId === id)
  if (conversation.length === 0) return noMail
  return {
    type: html,
    body: conversation
      .map((m) => `<table class="message"><tr><td>${escapeHtml(m.text)}</td></tr></table>`)
      .join('')
  }
}

/** The search results and the conversations of the fake Gmail, by the hash of the URL. */
export function gmailAgentScript(messages: readonly FakeMessage[]): string {
  const data = JSON.stringify(messages).replace(/</g, '\\u003c')
  return `<div id="agent-main"></div><script>
window.GM_ID_KEY = '${FAKE_GMAIL_KEY}'
const fakeMessages = ${data}
function showHash() {
  const box = document.getElementById('agent-main')
  const [, kind, value] = /^#(search|all)\\/(.*)$/.exec(location.hash) ?? []
  box.innerHTML = ''
  if (!kind) return
  const words = decodeURIComponent(value)
  if (kind === 'search') {
    setTimeout(() => {
      box.innerHTML = '<div role="main"><table class="F"></table><p>Results</p></div>'
      for (const m of fakeMessages.filter((m) => m.subject.includes(words))) {
        const row = box.querySelector('table').insertRow()
        row.className = 'zA zE'
        row.innerHTML = '<td><span></span></td><td><span class="bog"></span><span class="y2"></span></td><td class="xW"><span></span></td>'
        row.querySelector('span').setAttribute('email', m.from)
        const subject = row.querySelector('.bog')
        subject.textContent = m.subject
        subject.setAttribute('data-legacy-thread-id', m.conversationId)
        subject.setAttribute('data-legacy-last-message-id', m.id)
        row.querySelector('.y2').textContent = ' - ' + m.text.slice(0, 20)
      }
    }, 300)
    return
  }
  const message = fakeMessages.find((m) => m.conversationId === words)
  if (!message) return
  box.innerHTML = '<h2 class="hP"></h2><span class="ams bkH">Reply</span><div id="reply"></div>'
  box.querySelector('h2').textContent = message.subject
  box.querySelector('.bkH').onclick = () => {
    box.querySelector('.bkH').remove()
    document.getElementById('reply').innerHTML = ${JSON.stringify(COMPOSE_FORM)}
    ${SHOW_FILES}
  }
}
addEventListener('hashchange', showHash)
showHash()
</script>`
}

export const FAKE_EVENT_ID = 'ZmFrZWV2ZW50'

/** The week view, the page of an event, and the page of a new event. */
export function calendarAgentPage(url: URL): string {
  if (url.pathname.startsWith('/calendar/week/')) {
    return `<div role="main"><div data-eventid="${FAKE_EVENT_ID}">10:00 to 11:00, Planning, ${escapeHtml(url.pathname.slice('/calendar/week/'.length))}</div></div>`
  }
  const query = url.searchParams
  const isNew = url.pathname === '/calendar/eventedit'
  const field = (label: string, value: string): string =>
    `<input type="text" aria-label="${label}" value="${escapeHtml(value)}" />`
  return isNew
    ? field('Title', query.get('text') ?? '') +
        field('Dates', query.get('dates') ?? '') +
        field('Location', query.get('location') ?? '')
    : `${field('Title', 'Planning')}${field('Location', 'Room 1')}<p data-email="ana@example.com">Ana</p>`
}
