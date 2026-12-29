import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentName } from '../../src/main/agents/agent-tools'
import {
  isRawMessage,
  htmlToText,
  readRawMessage,
  safeFileName
} from '../../src/main/agents/raw-message'
import {
  AGENTS_FILE_NAME,
  AgentsStore,
  parseAgentsConfig
} from '../../src/main/agents/agents-store'
import { isAllowedFile, isHiddenPath, rulesToOffer } from '../../src/main/agents/attach-rules'
import { eventDates, isDate } from '../../src/main/agents/event-dates'
import { newAccount, parseConfig } from '../../src/main/config'
import {
  exportConfiguration,
  mergeImport,
  toFileForm,
  readExportedConfiguration
} from '../../src/main/config-transfer'
import { isCalendarEventId, isGmailId } from '../../src/main/google-urls'

const folder = resolve('/work/reports')
const file = join(folder, '2026', 'plan.pdf')

describe('the files that agents can always attach', () => {
  it('has the files of a folder and its subfolders', () => {
    const rules = [{ kind: 'folder' as const, path: folder }]
    expect(isAllowedFile(file, rules)).toBe(true)
    expect(isAllowedFile(resolve('/work/reports-old/plan.pdf'), rules)).toBe(false)
    expect(isAllowedFile(resolve('/work/plan.pdf'), rules)).toBe(false)
    expect(isAllowedFile(file, [])).toBe(false)
  })

  it('has only the named file for a file rule', () => {
    const rules = [{ kind: 'file' as const, path: file }]
    expect(isAllowedFile(file, rules)).toBe(true)
    expect(isAllowedFile(join(folder, 'other.pdf'), rules)).toBe(false)
  })

  it('never has a hidden file, also in an allowed folder', () => {
    const hidden = join(folder, '.keys', 'id')
    expect(isHiddenPath(hidden)).toBe(true)
    expect(isAllowedFile(hidden, [{ kind: 'folder', path: folder }])).toBe(false)
    expect(isAllowedFile(hidden, [{ kind: 'file', path: hidden }])).toBe(false)
    expect(rulesToOffer([hidden], homedir())).toEqual({ files: [], folders: [] })
  })

  it('offers no rule for the home folder, a folder above it, or a whole disk', () => {
    const home = resolve('/people/ana')
    for (const path of [join(home, 'a.txt'), resolve('/people/a.txt'), resolve('/a.txt')]) {
      expect(rulesToOffer([path], home).folders).toEqual([])
      expect(rulesToOffer([path], home).files).toHaveLength(1)
    }
    expect(rulesToOffer([join(home, 'docs', 'a.txt')], home).folders).toEqual([
      { kind: 'folder', path: join(home, 'docs') }
    ])
  })
})

describe('a raw message', () => {
  const raw = [
    'From: =?utf-8?Q?Ren=C3=A9?= <rene@example.com>',
    'To: ana@example.com, bo@example.com',
    'Subject: Plan',
    'Content-Type: multipart/mixed; boundary=x',
    '',
    '--x',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<style>p{}</style><p>Hello&nbsp;Ana</p><p>1 &lt; 2 &#x1F600;</p>',
    '--x',
    'Content-Type: text/plain; name="../../a.txt"',
    'Content-Disposition: attachment; filename="../../a.txt"',
    'Content-Transfer-Encoding: base64',
    '',
    'aGk=',
    '--x--'
  ].join('\r\n')

  it('gives the headers, the text, and the attachments', async () => {
    expect(isRawMessage(Buffer.from(raw))).toBe(true)
    const message = await readRawMessage(Buffer.from(raw))
    expect(message).toMatchObject({
      from: 'René <rene@example.com>',
      to: 'ana@example.com, bo@example.com',
      subject: 'Plan',
      text: 'Hello Ana\n1 < 2 😀'
    })
    expect(message.attachments).toHaveLength(1)
    expect(Buffer.from(message.attachments[0]?.content ?? []).toString()).toBe('hi')
  })

  it('is not an HTML page', () => {
    expect(isRawMessage(Buffer.from('<!DOCTYPE html><html>'))).toBe(false)
    expect(isRawMessage(Buffer.from(''))).toBe(false)
  })

  it('has no script or comment in its text', () => {
    expect(htmlToText('a<!-- b --><script>c</script><br>d')).toBe('a\nd')
  })

  it('gives an attachment a safe file name', () => {
    expect(safeFileName('../../a.txt')).toBe('_.._a.txt')
    expect(safeFileName('a\\b:c\n.txt')).toBe('a_b_c_.txt')
    expect(safeFileName('.bashrc')).toBe('bashrc')
    expect(safeFileName('CON.txt')).toBe('file-CON.txt')
    expect(safeFileName('..')).toBe('file-')
    expect(safeFileName('x'.repeat(500) + '.pdf')).toHaveLength(150)
  })
})

describe('the dates of a new event', () => {
  it('turns times into UTC', () => {
    expect(eventDates('2026-12-28T10:00:00+01:00', '2026-12-28T11:30+01:00')).toBe(
      '20261228T090000Z/20261228T103000Z'
    )
  })

  it('has the last day of an event that takes whole days', () => {
    expect(eventDates('2026-12-31', '2026-12-31')).toBe('20261231/20270101')
  })

  it('refuses dates that make no event', () => {
    expect(eventDates('2026-12-28', '2026-12-27')).toBeUndefined()
    expect(eventDates('2026-12-28', '2026-12-28T10:00:00Z')).toBeUndefined()
    expect(eventDates('2026-12-28T10:00:00', '2026-12-28T11:00:00')).toBeUndefined()
    expect(isDate('2026-02-30')).toBe(false)
  })
})

describe('the values from an agent', () => {
  it('refuses an ID that could change a URL', () => {
    expect(isGmailId('1a2c052af94f0599')).toBe(true)
    expect(isGmailId('1a2c052af94f0599&view=x')).toBe(false)
    expect(isCalendarEventId('ZmFrZQ==')).toBe(true)
    expect(isCalendarEventId('../settings')).toBe(false)
  })

  it('cleans the name of an agent', () => {
    expect(agentName(' Claude\nCode ')).toBe('ClaudeCode')
    expect(agentName(undefined)).toBe('Unnamed agent')
  })
})

describe('agents.json', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is off by default, and only the person can read the file', () => {
    dir = mkdtempSync(join(tmpdir(), 'shifted-agents-'))
    const store = new AgentsStore(dir)
    const config = store.load()
    expect(config).toMatchObject({ enabled: false, port: 0, attachRules: [] })
    store.save({ ...config, enabled: true, port: 4000 })
    expect(store.load()).toEqual({ ...config, enabled: true, port: 4000 })
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, AGENTS_FILE_NAME)).mode & 0o777).toBe(0o600)
    }
    writeFileSync(join(dir, AGENTS_FILE_NAME), '{')
    expect(store.load().enabled).toBe(false)
  })

  it('refuses a weak token and a relative path', () => {
    const good = parseAgentsConfig(undefined)
    expect(parseAgentsConfig({ ...good, enabled: true, token: '' }).enabled).toBe(false)
    expect(
      parseAgentsConfig({ ...good, attachRules: [{ kind: 'folder', path: '..' }] }).attachRules
    ).toEqual([])
  })
})

describe('agent access', () => {
  it('is off for a new account, is saved, and is never exported or imported', () => {
    const base = parseConfig({ version: 1, accounts: [] })
    if (!base) throw new Error('The empty configuration is not valid.')
    const account = { ...newAccount([]), email: 'ana@example.com' }
    expect(account.agentAccess).toBeUndefined()
    const config = { ...base, accounts: [{ ...account, agentAccess: true as const }] }
    expect(parseConfig(JSON.parse(JSON.stringify(config)))?.accounts[0]?.agentAccess).toBe(true)

    const text = toFileForm(exportConfiguration(config, new Date()))
    expect(text).not.toContain('agentAccess')
    const result = readExportedConfiguration(text)
    if (!result.ok) throw new Error('The export is not valid.')
    const imported = result.configuration
    expect(mergeImport({ ...base, accounts: [] }, imported).config.accounts[0]?.agentAccess).toBe(
      undefined
    )
    expect(mergeImport(config, imported).config.accounts[0]?.agentAccess).toBe(true)
  })
})
