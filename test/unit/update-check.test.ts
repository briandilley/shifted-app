import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appMenuTemplate, UPDATES_MENU_ITEM_ID } from '../../src/main/app-menu'
import {
  isNewerVersion,
  latestReleaseUrl,
  parseLatestRelease,
  releasePageUrl,
  UpdateChecker
} from '../../src/main/update-check'

describe('versions', () => {
  it('compares each part as a number', () => {
    expect(isNewerVersion('1.0.4', '1.0.3')).toBe(true)
    expect(isNewerVersion('1.0.10', '1.0.9')).toBe(true)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true)
    expect(isNewerVersion('1.0.3', '1.0.3')).toBe(false)
    expect(isNewerVersion('1.0.3', '1.1.0')).toBe(false)
    expect(isNewerVersion('next', '1.0.3')).toBe(false)
  })

  it('takes only a version number from the answer of GitHub', () => {
    expect(parseLatestRelease('{"tag_name":"v1.1.0","html_url":"https://evil.example"}')).toBe(
      '1.1.0'
    )
    for (const body of [
      '',
      'null',
      '[]',
      '{}',
      '{"tag_name":7}',
      '{"tag_name":"v1.1"}',
      '{"tag_name":"v1.1.0-beta"}',
      '{"tag_name":"v1.1.0/../../../other"}'
    ]) {
      expect(parseLatestRelease(body), body).toBeUndefined()
    }
  })

  it('uses the releases of the code repo', () => {
    vi.stubEnv('SHIFTED_TEST_SERVER', '')
    expect(latestReleaseUrl()).toBe(
      'https://api.github.com/repos/briandilley/shifted-app/releases/latest'
    )
    expect(releasePageUrl('1.1.0')).toBe(
      'https://github.com/briandilley/shifted-app/releases/tag/v1.1.0'
    )
    vi.unstubAllEnvs()
  })
})

describe('UpdateChecker', () => {
  const INTERVAL_MS = 1000
  /** The version on GitHub, or `null` when the request fails. */
  let latest: string | null
  const get = vi.fn(() =>
    latest === null
      ? Promise.reject(new Error('offline'))
      : Promise.resolve({
          status: 200,
          text: () => Promise.resolve(JSON.stringify({ tag_name: `v${latest}` }))
        })
  )
  const onChanged = vi.fn()
  const onFound = vi.fn()
  let checker: UpdateChecker

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    latest = '1.0.3'
    checker = new UpdateChecker({ currentVersion: '1.0.3', get, onChanged, onFound }, INTERVAL_MS)
  })

  afterEach(() => {
    checker.stop()
    vi.useRealTimers()
  })

  it('checks at start and then at each interval', async () => {
    checker.start()
    expect(get).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2)
    expect(get).toHaveBeenCalledTimes(3)
    expect(onFound).not.toHaveBeenCalled()
    checker.stop()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2)
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('tells the person once about each newer version', async () => {
    latest = '1.1.0'
    checker.start()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2)
    expect(onFound.mock.calls).toEqual([['1.1.0']])
    expect(checker.available).toBe('1.1.0')
    latest = '1.2.0'
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(onFound.mock.calls).toEqual([['1.1.0'], ['1.2.0']])
    expect(onChanged.mock.calls).toEqual([['1.1.0'], ['1.2.0']])
  })

  it('shows no notification for a version that a check by hand found', async () => {
    latest = '1.1.0'
    expect(await checker.checkByHand()).toEqual({ kind: 'available', version: '1.1.0' })
    checker.start()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS)
    expect(onFound).not.toHaveBeenCalled()
  })

  it('keeps the version that it found when a later check fails', async () => {
    latest = '1.1.0'
    await checker.checkByHand()
    latest = null
    expect(await checker.checkByHand()).toEqual({ kind: 'failed' })
    expect(checker.available).toBe('1.1.0')
  })

  it('checks again when the network comes back, only after a failed check', async () => {
    latest = null
    checker.start()
    await vi.advanceTimersByTimeAsync(0)
    latest = '1.1.0'
    checker.networkBack()
    await vi.advanceTimersByTimeAsync(0)
    expect(onFound.mock.calls).toEqual([['1.1.0']])
    checker.networkBack()
    expect(get).toHaveBeenCalledTimes(2)
  })
})

describe('the menu item of the update check', () => {
  const actions = {
    runShortcut: () => undefined,
    snooze: () => undefined,
    stopSnooze: () => undefined,
    showMemoryUse: () => undefined,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn()
  }

  it('is in the Shifted menu on macOS, and in the Help menu on Windows and Linux', () => {
    for (const [platform, index] of [
      ['darwin', 0],
      ['win32', 5],
      ['linux', 5]
    ] as const) {
      const label = (update: string | null): string | undefined => {
        const submenu = appMenuTemplate(actions, null, [], platform, update)[index]?.submenu
        return Array.isArray(submenu)
          ? submenu.find((item) => item.id === UPDATES_MENU_ITEM_ID)?.label
          : undefined
      }
      expect(label(null)).toBe('Check for updates…')
      expect(label('1.1.0')).toBe('Download Shifted 1.1.0…')
    }
  })
})
