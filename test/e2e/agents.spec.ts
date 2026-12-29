import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FAKE_EVENT_ID } from '../fake-google/agent-pages'
import {
  addAccountAndSignIn,
  expect,
  findPage,
  openSettingsFromAppMenu,
  settingsWindowPage,
  sidebarAccount,
  test,
  visibleGoogleApp
} from './fixtures'

const ANA = 'ana@example.com'
const BO = 'bo@example.com'
const MESSAGE = {
  id: '1a2c052af94f0001',
  conversationId: '1a2c052af94f0000',
  from: 'eve@example.com',
  to: ANA,
  subject: 'Plan',
  text: 'The plan for Monday.',
  attachment: { name: 'plan.txt', content: 'the attached plan' }
}

interface Questions {
  shiftedTestQuestions?: { message: string; detail: string; buttons: string[] }[]
}

/** Answer each question with the button with this label, and keep the questions. */
async function answerQuestions(app: ElectronApplication, label: string): Promise<void> {
  await app.evaluate(({ dialog }, wanted) => {
    const holder = globalThis as Questions
    holder.shiftedTestQuestions = []
    const answer = (
      _window: unknown,
      options: Electron.MessageBoxOptions
    ): Promise<Electron.MessageBoxReturnValue> => {
      const { message, detail = '', buttons = [] } = options
      holder.shiftedTestQuestions?.push({ message, detail, buttons })
      return Promise.resolve({ response: buttons.indexOf(wanted), checkboxChecked: false })
    }
    dialog.showMessageBox = answer as unknown as typeof dialog.showMessageBox
  }, label)
}

function questions(app: ElectronApplication): Promise<{ message: string; detail: string }[]> {
  return app.evaluate(() => (globalThis as Questions).shiftedTestQuestions ?? [])
}

/** Open the Agents page of the configuration window. */
async function agentsPage(app: ElectronApplication): Promise<Page> {
  await openSettingsFromAppMenu(app)
  const settings = await settingsWindowPage(app)
  await settings.getByRole('button', { name: 'Agents' }).click()
  return settings
}

async function connect(userDataDir: string): Promise<Client> {
  const file = join(userDataDir, 'agents.json')
  const read = (): { port: number; token: string } =>
    JSON.parse(readFileSync(file, 'utf8')) as { port: number; token: string }
  await expect.poll(() => existsSync(file) && read().port).toBeGreaterThan(0)
  const { port, token } = read()
  const client = new Client({ name: 'Test agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } }
    }) as Transport
  )
  return client
}

async function call(
  client: Client,
  name: string,
  input: Record<string, unknown> = {}
): Promise<string> {
  const result = await client.callTool({ name, arguments: input })
  return (result as { content: { text: string }[] }).content[0]?.text ?? ''
}

test('a connected agent sees only the accounts with agent access', async ({
  shifted,
  mainWindow,
  fakeGoogle,
  userDataDir
}) => {
  await addAccountAndSignIn(shifted, mainWindow, fakeGoogle, ANA)
  await addAccountAndSignIn(shifted, mainWindow, fakeGoogle, BO)
  // The server is off until the person turns it on.
  expect(existsSync(join(userDataDir, 'agents.json'))).toBe(false)

  const settings = await agentsPage(shifted)
  await expect(settings.getByRole('switch', { name: 'MCP server' })).not.toBeChecked()
  await expect(settings.getByRole('switch', { name: ANA })).not.toBeChecked()
  await settings.getByRole('switch', { name: 'MCP server' }).click()
  const client = await connect(userDataDir)
  expect(await call(client, 'list_accounts')).toBe('[]')

  await settings.getByRole('switch', { name: ANA }).click()
  await expect(sidebarAccount(mainWindow, ANA).locator('[data-agent-mark]')).toBeVisible()
  await expect(sidebarAccount(mainWindow, BO).locator('[data-agent-mark]')).toHaveCount(0)
  expect(await call(client, 'list_accounts')).toContain(ANA)

  // An account without access looks the same as an account that does not exist.
  const hidden = await call(client, 'search_mail', { account: BO, query: 'Plan' })
  expect(hidden).toContain('No account with this address')
  expect(await call(client, 'search_mail', { account: 'no@example.com', query: 'Plan' })).toBe(
    hidden
  )

  // The activity list has the agent and the account, and never the search words.
  await call(client, 'search_mail', { account: ANA, query: 'secretword' })
  const activity = settings.locator('[data-agent-activity]')
  await expect(activity.getByText(`Test agent: searched mail (${ANA})`)).toHaveCount(1)
  await expect(settings.getByText('secretword')).toHaveCount(0)

  await settings.getByRole('switch', { name: 'MCP server' }).click()
  await expect(sidebarAccount(mainWindow, ANA).locator('[data-agent-mark]')).toHaveCount(0)
  await expect(client.callTool({ name: 'list_accounts' })).rejects.toThrow()
})

test('a connected agent reads mail and events, and prepares drafts', async ({
  shifted,
  mainWindow,
  fakeGoogle,
  userDataDir
}) => {
  fakeGoogle.state.messages.push(MESSAGE)
  await addAccountAndSignIn(shifted, mainWindow, fakeGoogle, ANA)
  const settings = await agentsPage(shifted)
  await settings.getByRole('switch', { name: 'MCP server' }).click()
  await settings.getByRole('switch', { name: ANA }).click()
  const client = await connect(userDataDir)
  const account = ANA
  await expect.poll(() => call(client, 'list_accounts')).toContain(ANA)

  // Search and read.
  const found = JSON.parse(await call(client, 'search_mail', { account, query: 'Plan' })) as unknown
  expect(found).toEqual([
    expect.objectContaining({
      conversation_id: MESSAGE.conversationId,
      last_message_id: MESSAGE.id,
      unread: true,
      from: MESSAGE.from,
      subject: 'Plan'
    })
  ])
  expect(await call(client, 'search_mail', { account, query: 'nothing' })).toBe('[]')
  const message = await call(client, 'read_message', { account, message_id: MESSAGE.id })
  expect(JSON.parse(message)).toMatchObject({
    from: MESSAGE.from,
    text: MESSAGE.text,
    attachments: [{ attachment: 1, name: 'plan.txt', size: '17 bytes' }]
  })
  expect(
    await call(client, 'read_conversation', { account, conversation_id: MESSAGE.conversationId })
  ).toContain(MESSAGE.text)
  expect(await call(client, 'read_message', { account, message_id: '1a2c052af94fffff' })).toBe(
    'Shifted found no mail with this ID.'
  )

  // An attachment goes to the private folder.
  const saved = JSON.parse(
    await call(client, 'download_attachment', { account, message_id: MESSAGE.id, attachment: 1 })
  ) as { path: string }
  expect(saved.path.startsWith(join(userDataDir, 'agent-attachments'))).toBe(true)
  expect(readFileSync(saved.path, 'utf8')).toBe('the attached plan')

  // A new message, with a file that the person refuses.
  const file = join(userDataDir, 'report.txt')
  writeFileSync(file, 'four')
  await answerQuestions(shifted, "Don't attach")
  const draft = {
    account,
    to: [BO],
    subject: 'Hello & welcome',
    body: 'Line one\nLine two',
    files: [file]
  }
  expect(await call(client, 'draft_message', draft)).toContain('did not allow the files')
  const [question] = await questions(shifted)
  expect(question?.message).toBe('Attach report.txt to this draft?')
  expect(question?.detail).toContain(`${realpathSync.native(file)} (4 bytes)`)
  expect(question?.detail).toContain(`Account: ${ANA}`)
  expect(question?.detail).toContain(`To: ${BO}`)
  const refused = await findPage(shifted, (url) => url.includes('view=cm'))
  await expect(refused.locator('#fields')).toContainText(`to=${BO}`)
  await expect(refused.locator('#fields')).toContainText('su=Hello & welcome')
  await expect(refused.locator('[g_editable]')).toContainText('Line one')
  await expect(refused.locator('#files')).toBeEmpty()
  await refused.close()

  // A reply, with a file that the person allows for later drafts too.
  await answerQuestions(shifted, 'Always allow this file')
  const reply = {
    account,
    conversation_id: MESSAGE.conversationId,
    body: 'Thank you',
    files: [file]
  }
  expect(await call(client, 'draft_reply', reply)).toContain('It has the file.')
  const replyPage = await findPage(shifted, (url) => url.endsWith(`#all/${MESSAGE.conversationId}`))
  await expect(replyPage.locator('[g_editable]')).toHaveText('Thank you')
  await expect(replyPage.locator('#files')).toHaveText('report.txt 4')
  await replyPage.close()
  expect(await questions(shifted)).toHaveLength(1)
  await expect(settings.getByText(realpathSync.native(file))).toBeVisible()
  expect(await call(client, 'draft_reply', reply)).toContain('It has the file.')
  expect(await questions(shifted)).toHaveLength(1)

  // Calendar.
  const events = await call(client, 'list_events', { account, date: '2026-12-30' })
  expect(JSON.parse(events)).toEqual([
    { event_id: FAKE_EVENT_ID, text: '10:00 to 11:00, Planning, 2026/12/30' }
  ])
  const event = await call(client, 'read_event', { account, event_id: FAKE_EVENT_ID })
  expect(JSON.parse(event)).toMatchObject({ guests: [ANA] })
  await call(client, 'draft_event', {
    account,
    title: 'Lunch',
    start: '2026-12-30T12:00:00Z',
    end: '2026-12-30T13:00:00Z'
  })
  const eventPage = await findPage(shifted, (url) => url.includes('/calendar/eventedit?'))
  await expect(eventPage.getByLabel('Dates')).toHaveValue('20261230T120000Z/20261230T130000Z')

  // Show the conversation in the main window.
  await call(client, 'show_message', { account, conversation_id: MESSAGE.conversationId })
  await expect
    .poll(async () => (await visibleGoogleApp(shifted))?.url)
    .toBe(`${fakeGoogle.url}/gmail/#all/${MESSAGE.conversationId}`)

  // Quit deletes the downloaded attachment.
  await client.close()
  await shifted.close()
  expect(existsSync(saved.path)).toBe(false)
})
