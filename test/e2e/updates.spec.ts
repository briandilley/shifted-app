import type { ElectronApplication } from '@playwright/test'
import { startFakeGoogle } from '../fake-google/server'
import {
  clickAppMenuItem,
  expect,
  launchShifted,
  mainWindowPage,
  test as base,
  testRecords
} from './fixtures'

interface Release {
  /** The tag of the newest release, or `null` to answer HTTP 500. */
  tag: string | null
  /** The headers of each request. */
  requests: Record<string, string | string[] | undefined>[]
}

const test = base.extend<{ release: Release }>({
  // eslint-disable-next-line no-empty-pattern
  release: async ({}, use) => {
    await use({ tag: null, requests: [] })
  },
  fakeGoogle: async ({ release }, use) => {
    const server = await startFakeGoogle()
    server.addRoute({
      method: 'GET',
      path: '/updates/latest',
      handler: ({ req, res }) => {
        release.requests.push(req.headers)
        res.writeHead(release.tag === null ? 500 : 200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ tag_name: release.tag }))
      }
    })
    await use(server)
    await server.close()
  }
})

interface Holder {
  shiftedTestRecords?: { updateNotifications: { title: string; click(): void }[] }
  shiftedTestMessages?: string[]
}

const PAGE = 'https://github.com/briandilley/shifted-app/releases/tag/v99.0.0'

function notificationTitles(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() =>
    ((globalThis as Holder).shiftedTestRecords?.updateNotifications ?? []).map(({ title }) => title)
  )
}

function menuLabel(app: ElectronApplication): Promise<string | undefined> {
  return app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('updates')?.label)
}

/** Answer each message box with its first button, and keep the messages. */
async function answerMessageBoxes(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const holder = globalThis as Holder
    holder.shiftedTestMessages = []
    const answer = (
      options: Electron.MessageBoxOptions
    ): Promise<Electron.MessageBoxReturnValue> => {
      holder.shiftedTestMessages?.push(options.message)
      return Promise.resolve({ response: 0, checkboxChecked: false })
    }
    dialog.showMessageBox = answer as typeof dialog.showMessageBox
  })
}

function messages(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as Holder).shiftedTestMessages ?? [])
}

test('Shifted finds a newer version at start and opens its release page', async ({
  fakeGoogle,
  release,
  userDataDir
}) => {
  release.tag = 'v99.0.0'
  const app = await launchShifted(fakeGoogle, userDataDir)
  try {
    await mainWindowPage(app)
    await expect.poll(() => notificationTitles(app)).toEqual(['Shifted 99.0.0 is available'])
    expect(await menuLabel(app)).toBe('Download Shifted 99.0.0…')

    await app.evaluate(() =>
      (globalThis as Holder).shiftedTestRecords?.updateNotifications[0]?.click()
    )
    await clickAppMenuItem(app, 'updates')
    expect((await testRecords(app)).openExternal).toEqual([PAGE, PAGE])

    // The request has no cookie, and only the name and the version of Shifted.
    expect(release.requests).toHaveLength(1)
    expect(release.requests[0]?.['cookie']).toBeUndefined()
    expect(release.requests[0]?.['user-agent']).toMatch(/^Shifted\/\d+\.\d+\.\d+$/)
  } finally {
    await app.close()
  }
})

test('"Check for updates…" shows each result', async ({ release, shifted, mainWindow }) => {
  await expect(mainWindow.getByText('No accounts yet')).toBeVisible()
  // The check at start fails. It shows nothing.
  await expect.poll(() => release.requests.length).toBe(1)
  await answerMessageBoxes(shifted)
  expect(await notificationTitles(shifted)).toEqual([])

  await clickAppMenuItem(shifted, 'updates')
  await expect.poll(() => messages(shifted)).toEqual(['Shifted could not check for updates.'])

  release.tag = 'v0.0.1'
  await clickAppMenuItem(shifted, 'updates')
  await expect.poll(async () => (await messages(shifted))[1]).toBe('Shifted is up to date.')

  release.tag = 'v99.0.0'
  await clickAppMenuItem(shifted, 'updates')
  await expect.poll(async () => (await messages(shifted))[2]).toBe('Shifted 99.0.0 is available.')
  await expect.poll(async () => (await testRecords(shifted)).openExternal).toEqual([PAGE])
  expect(await notificationTitles(shifted)).toEqual([])
})
