/**
 * The update check. See "Updates" in the `PRODUCT.md` of the spec repo.
 *
 * Shifted asks GitHub for the newest release of the code repo at start and every 6 hours.
 * It never downloads or installs a release: the packages are unsigned, and macOS lets only
 * a signed app replace itself. It tells the person, who opens the release page.
 *
 * This module needs no Electron, so that unit tests can use it.
 */
import { testServerUrl } from './google-urls'

/** The time between two automatic checks. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

const CODE_REPO = 'briandilley/shifted-app'

/** The URL that gives the newest release. GitHub leaves out drafts and prereleases. */
export function latestReleaseUrl(): string {
  const server = testServerUrl()
  return server
    ? `${server}/updates/latest`
    : `https://api.github.com/repos/${CODE_REPO}/releases/latest`
}

/** The page of a release, where the person downloads it. */
export function releasePageUrl(version: string): string {
  return `https://github.com/${CODE_REPO}/releases/tag/v${version}`
}

const VERSION_PATTERN = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

function versionNumbers(version: string): number[] | undefined {
  return VERSION_PATTERN.exec(version)?.slice(1).map(Number)
}

/** True when `candidate` is a newer version than `current`. Both look like "1.0.3". */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = versionNumbers(candidate)
  const b = versionNumbers(current)
  if (!a || !b) return false
  for (let index = 0; index < 3; index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return false
}

/**
 * Read the version from the answer of GitHub. The answer comes from the network, so
 * Shifted takes only a version number from it, and never a URL or a text.
 *
 * @returns The version with no "v", for example "1.0.3", or `undefined`.
 */
export function parseLatestRelease(body: string): string | undefined {
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const tag = (value as Record<string, unknown>)['tag_name']
  return typeof tag === 'string' ? versionNumbers(tag)?.join('.') : undefined
}

export type UpdateCheckResult =
  { kind: 'available'; version: string } | { kind: 'newest' } | { kind: 'failed' }

export interface UpdateCheckerDeps {
  /** The version of this Shifted, for example "1.0.3". */
  currentVersion: string
  /** Send a GET request, with no cookies of an account. */
  get(url: string): Promise<{ status: number; text(): Promise<string> }>
  /** The newer version changed, or there is none any more. The menus show it. */
  onChanged(version: string | null): void
  /** An automatic check found this version for the first time since Shifted started. */
  onFound(version: string): void
}

export class UpdateChecker {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<UpdateCheckResult> | null = null
  private lastFailed = false
  private version: string | null = null
  /** The last version that the person heard about, so that each one shows once. */
  private told: string | null = null

  constructor(
    private readonly deps: UpdateCheckerDeps,
    private readonly intervalMs = UPDATE_CHECK_INTERVAL_MS
  ) {}

  /** The newer version that the last good check found, or `null`. */
  get available(): string | null {
    return this.version
  }

  /** Check now, and then at each interval. */
  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.checkAutomatically(), this.intervalMs)
    void this.checkAutomatically()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** The network came back. Check again if the last check failed. */
  networkBack(): void {
    if (this.timer && this.lastFailed) void this.checkAutomatically()
  }

  /** "Check for updates…": the caller shows the result, so no notification shows. */
  async checkByHand(): Promise<UpdateCheckResult> {
    const result = await this.check()
    if (result.kind === 'available') this.told = result.version
    return result
  }

  private async checkAutomatically(): Promise<void> {
    const result = await this.check()
    // Shifted can stop while the request runs.
    if (!this.timer || result.kind !== 'available' || result.version === this.told) return
    this.told = result.version
    this.deps.onFound(result.version)
  }

  /** Two checks at the same time share one request. */
  private check(): Promise<UpdateCheckResult> {
    this.running ??= this.request().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async request(): Promise<UpdateCheckResult> {
    const latest = await this.latestVersion()
    this.lastFailed = latest === undefined
    if (latest === undefined) return { kind: 'failed' }
    const version = isNewerVersion(latest, this.deps.currentVersion) ? latest : null
    if (version !== this.version) {
      this.version = version
      this.deps.onChanged(version)
    }
    return version === null ? { kind: 'newest' } : { kind: 'available', version }
  }

  private async latestVersion(): Promise<string | undefined> {
    try {
      const response = await this.deps.get(latestReleaseUrl())
      return response.status === 200 ? parseLatestRelease(await response.text()) : undefined
    } catch {
      return undefined
    }
  }
}
