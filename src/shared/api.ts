/**
 * The types and IPC channel names that the main process, the preload script, and the
 * screens of Shifted share. This file holds no code that needs Node.js or Electron.
 */

/** The Google apps of an account. */
export type GoogleApp = 'gmail' | 'calendar'

/** The Google apps in the order of the tab bar. */
export const GOOGLE_APPS: readonly GoogleApp[] = ['gmail', 'calendar']

export function isGoogleApp(value: unknown): value is GoogleApp {
  return value === 'gmail' || value === 'calendar'
}

// The account colors live in `account-colors.ts`, with the backdrops of `DESIGN.md`.
export { ACCOUNT_COLORS, accountColorName, findAccountColor, isSameColor } from './account-colors'

/** The longest nickname that Shifted keeps. */
export const MAX_NICKNAME_LENGTH = 100

/**
 * What the content area shows for one account.
 *
 * - `signed-in`: the Google app of the account.
 * - `signing-in`: the sign-in window of the account is open.
 * - `signed-out`: the account is signed out. The content area shows "Sign in again".
 * - `not-signed-in`: the account came from an import and never signed in on this
 *   computer. Its session is empty. The content area shows "Sign in to <address>.".
 */
export type AccountStatus = 'signed-in' | 'signing-in' | 'signed-out' | 'not-signed-in'

/**
 * Why the page of a Google app stopped. The content area shows a panel with a "Reload"
 * button in place of the page.
 *
 * - `crashed`: the page crashed (`render-process-gone`).
 * - `certificate-error`: the page has a certificate error, and Shifted blocked it.
 */
export type PageProblem = 'crashed' | 'certificate-error'

/**
 * The page permissions that Shifted asks the person about, the first time a page of an
 * account asks for them. `media` is the camera and the microphone together.
 */
export type AskedPermission = 'media' | 'display-capture' | 'clipboard-read'

/** The asked permissions, in the order that the configuration window shows them. */
export const ASKED_PERMISSIONS: readonly AskedPermission[] = [
  'media',
  'display-capture',
  'clipboard-read'
]

export function isAskedPermission(value: unknown): value is AskedPermission {
  return value === 'media' || value === 'display-capture' || value === 'clipboard-read'
}

/** The answer of the person to an asked permission. */
export type PermissionAnswer = 'allow' | 'deny'

/** The saved answers of one account. A missing permission has no answer yet. */
export type PagePermissions = Partial<Record<AskedPermission, PermissionAnswer>>

/** A Gmail Atom feed that the unread count can come from. */
export type FeedChoice = 'whole-inbox' | 'primary' | 'important'

/**
 * Where the unread count of an account comes from. "Automatic" learns the feed that
 * matches the number next to Inbox in Gmail.
 */
export type UnreadCountSource = 'automatic' | FeedChoice

/** The choices of "Unread count source", in the order that the configuration window shows them. */
export const UNREAD_COUNT_SOURCES: readonly UnreadCountSource[] = [
  'automatic',
  'primary',
  'whole-inbox',
  'important'
]

export function isFeedChoice(value: unknown): value is FeedChoice {
  return value === 'whole-inbox' || value === 'primary' || value === 'important'
}

export function isUnreadCountSource(value: unknown): value is UnreadCountSource {
  return value === 'automatic' || isFeedChoice(value)
}

/** The largest unread count that a badge shows as a number. */
export const MAX_BADGE_NUMBER = 99

/** The text of an unread badge: nothing for 0, the number, or "99+" for more than 99. */
export function unreadBadgeText(count: number): string {
  if (count <= 0) return ''
  return count > MAX_BADGE_NUMBER ? `${MAX_BADGE_NUMBER}+` : String(count)
}

/**
 * The kinds of notifications. Each account has one switch for each kind.
 *
 * - `new-mail`: Shifted makes it from the Atom feed.
 * - `calendar`: a web notification of the Calendar page (a Calendar reminder).
 * - `chat`: a web notification of the Gmail page (a Google Chat message).
 */
export type NotificationKind = 'new-mail' | 'calendar' | 'chat'

/** The kinds of notifications, in the order that the configuration window shows them. */
export const NOTIFICATION_KINDS: readonly NotificationKind[] = ['new-mail', 'calendar', 'chat']

export function isNotificationKind(value: unknown): value is NotificationKind {
  return value === 'new-mail' || value === 'calendar' || value === 'chat'
}

/** The three notification switches of an account. All three are on for a new account. */
export type NotificationSwitches = Record<NotificationKind, boolean>

export function defaultNotificationSwitches(): NotificationSwitches {
  return { 'new-mail': true, calendar: true, chat: true }
}

/**
 * The quiet hours of an account. While they are on, the account shows no notifications:
 *
 * - every day from `start` to `end` (the range can cross midnight, for example 22:00 to
 *   07:00; the same start and end give no daily range), and
 * - all day on each day in `days`.
 */
export interface QuietHours {
  enabled: boolean
  /** The start of the daily range, `HH:MM` in 24-hour time. */
  start: string
  /** The end of the daily range, `HH:MM` in 24-hour time. The range stops just before it. */
  end: string
  /** The days that are quiet all day: 0 is Sunday, 1 is Monday, and so on to 6, Saturday. */
  days: number[]
}

export function defaultQuietHours(): QuietHours {
  return { enabled: false, start: '22:00', end: '07:00', days: [] }
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

/** True when the value is a time of day in the form `HH:MM`, from `00:00` to `23:59`. */
export function isTimeOfDay(value: unknown): value is string {
  return typeof value === 'string' && TIME_PATTERN.test(value)
}

/**
 * Read quiet hours from a value, for example from the configuration file or from an IPC
 * message.
 *
 * @returns The quiet hours, with the days sorted and each day once, or `undefined` if the
 *   value is not valid.
 */
export function parseQuietHours(value: unknown): QuietHours | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { enabled, start, end, days } = value as Record<string, unknown>
  if (typeof enabled !== 'boolean' || !isTimeOfDay(start) || !isTimeOfDay(end)) return undefined
  if (!Array.isArray(days)) return undefined
  if (
    !days.every((day) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6)
  ) {
    return undefined
  }
  const unique = [...new Set(days as number[])].sort((a, b) => a - b)
  return { enabled, start, end, days: unique }
}

/** The choices of snooze. */
export type SnoozeChoice = '30-minutes' | '1-hour' | 'tomorrow-8' | 'until-turned-off'

/** The snooze choices, in the order that the menus show them. */
export const SNOOZE_CHOICES: readonly SnoozeChoice[] = [
  '30-minutes',
  '1-hour',
  'tomorrow-8',
  'until-turned-off'
]

/** The names of the snooze choices in the menus. */
export const SNOOZE_CHOICE_NAMES: Readonly<Record<SnoozeChoice, string>> = {
  '30-minutes': 'For 30 minutes',
  '1-hour': 'For 1 hour',
  'tomorrow-8': 'Until 8:00 tomorrow',
  'until-turned-off': 'Until I turn it off'
}

export function isSnoozeChoice(value: unknown): value is SnoozeChoice {
  return (SNOOZE_CHOICES as readonly unknown[]).includes(value)
}

/**
 * Snooze stops all notifications of all accounts. `until` is the end of the snooze, in
 * milliseconds since 1970 (as `Date.now()` gives), or `null` for "until I turn it off".
 */
export interface Snooze {
  until: number | null
}

/**
 * "Background loading": which Google apps stay loaded in the background. See "Background
 * loading" in `docs/spec/PRODUCT.md`.
 *
 * - `everything`: Gmail and Calendar of every account.
 * - `calendars-only`: Calendar of every account, and the Google apps of the selected account.
 * - `selected-account-only`: the Google apps of the selected account.
 */
export type BackgroundLoading = 'everything' | 'calendars-only' | 'selected-account-only'

/** The values of "Background loading", in the order that the configuration window shows them. */
export const BACKGROUND_LOADING_VALUES: readonly BackgroundLoading[] = [
  'everything',
  'calendars-only',
  'selected-account-only'
]

export function isBackgroundLoading(value: unknown): value is BackgroundLoading {
  return (BACKGROUND_LOADING_VALUES as readonly unknown[]).includes(value)
}

/** The values of the General page of the configuration window. */
export interface GeneralConfig {
  /** Show a save dialog for each download. Off by default. */
  askWhereToSave: boolean
  /** "Background loading". `everything` by default. */
  backgroundLoading: BackgroundLoading
  /** "Open at login". Off by default. */
  openAtLogin: boolean
}

/** One account, as the screens of Shifted see it. */
export interface AccountState {
  id: string
  /** The email address of the account. Empty until Shifted reads the Atom feed. */
  email: string
  nickname: string
  color: string
  status: AccountStatus
  /** The Google app that the account used last. The tab bar selects it. */
  lastGoogleApp: GoogleApp
  /** The saved profile photo as a `data:` URL, or `null` if Shifted has no photo. */
  photo: string | null
  /** The saved answers to the asked page permissions. */
  pagePermissions: PagePermissions
  /** The unread count from the last good read of the feed, or `null` before the first one. */
  unreadCount: number | null
  /**
   * Why the last read of the feed failed, for example "Signed out" or "Offline", or `null`
   * if it worked. The badge shows a warning mark in place of the number.
   */
  unreadWarning: string | null
  /** "Unread count source" in the configuration. */
  unreadCountSource: UnreadCountSource
  /** The feed that Shifted reads now for the unread count. */
  unreadFeed: FeedChoice
  /** True when "Automatic" found the feed that matches Gmail and saved it. */
  automaticFeedLearned: boolean
  /** The notification switches of the account. */
  notifications: NotificationSwitches
  /** The quiet hours of the account. */
  quietHours: QuietHours
  /** The Google apps of the account whose page stopped, and why. */
  pageProblems: Partial<Record<GoogleApp, PageProblem>>
  /**
   * The Google apps of the account whose page went to Google's sign-in host. Shifted
   * hides the page while it checks whether Google signed the account out. The content
   * area shows "Loading…" in its place.
   */
  checkingSignIn: GoogleApp[]
  /** "Agent access": connected agents can see this account. Off for a new account. */
  agentAccess: boolean
}

/** The state that the screens of Shifted show. */
export interface ShiftedState {
  accounts: AccountState[]
  selectedAccountId: string | null
  general: GeneralConfig
  /** The snooze that runs now, or `null` when notifications are not snoozed. */
  snooze: Snooze | null
  /** The account of "Always use this account" in the account picker, or `null`. */
  mailtoDefaultAccountId: string | null
  /**
   * True after a `mailto:` link came from another app while Shifted had no accounts. The
   * main window then says "Add an account first".
   */
  addAccountFirst: boolean
  /** True while the MCP server runs. Then the sidebar marks the accounts with agent access. */
  agentServerRunning: boolean
}

/** A file or a folder that connected agents can always attach to a draft. */
export interface AttachRule {
  kind: 'file' | 'folder'
  /** The real path, with no symbolic link in it. */
  path: string
}

export function isAttachRule(value: unknown): value is AttachRule {
  if (typeof value !== 'object' || value === null) return false
  const { kind, path } = value as Record<string, unknown>
  return (kind === 'file' || kind === 'folder') && typeof path === 'string'
}

/** What a connected agent did. There is one for each tool of the MCP server. */
export type AgentAction =
  | 'list-accounts'
  | 'search-mail'
  | 'read-message'
  | 'read-conversation'
  | 'download-attachment'
  | 'draft-message'
  | 'draft-reply'
  | 'list-events'
  | 'read-event'
  | 'draft-event'
  | 'show-message'
  | 'show-event'

/** One line of the activity list. It never has search words, subjects, or text of mail. */
export interface AgentActivity {
  /** The time in milliseconds since 1970. */
  at: number
  /** The name that the agent gives itself. Shifted cannot check it. */
  agent: string
  action: AgentAction
  /** The address of the account, or `null` for the list of accounts. */
  accountName: string | null
}

/** How an agent connects: with HTTP, or with the helper program over stdio. */
export type AgentSetup = 'http' | 'helper'

export function isAgentSetup(value: unknown): value is AgentSetup {
  return value === 'http' || value === 'helper'
}

/** What the Agents page shows, besides the accounts. */
export interface AgentsState {
  enabled: boolean
  running: boolean
  /** Why the MCP server is on in the configuration but does not run, or `null`. */
  problem: string | null
  attachRules: AttachRule[]
  /** The newest activity first, in memory only. */
  activity: AgentActivity[]
}

/** A rectangle in the window, in points, where a Google page shows. */
export interface ViewBounds {
  x: number
  y: number
  width: number
  height: number
}

/** A page of the configuration window: General, Notifications, Agents, or one account. */
export type SettingsPage = 'general' | 'notifications' | 'agents' | `account/${string}`

/** The field of an account page that gets the keyboard focus. */
export type SettingsFocus = 'nickname' | 'color' | 'notifications'

function isSettingsFocus(value: unknown): value is SettingsFocus {
  return value === 'nickname' || value === 'color' || value === 'notifications'
}

/** Which page the configuration window shows, and which field gets the focus. */
export interface SettingsRequest {
  page: SettingsPage
  focus?: SettingsFocus
}

/** The page of the configuration window for one account. */
export function accountSettingsPage(accountId: string): SettingsPage {
  return `account/${accountId}`
}

/** The account of a page of the configuration window, or `undefined` for another page. */
export function settingsPageAccountId(page: SettingsPage): string | undefined {
  return page.startsWith('account/') ? page.slice('account/'.length) : undefined
}

/** The URL hash of the screen of the configuration window. */
export const SETTINGS_SCREEN_HASH = 'settings'

/** The URL hash that opens the configuration window at a page. */
export function settingsHash(request: SettingsRequest): string {
  const parts = [SETTINGS_SCREEN_HASH, request.page]
  if (request.focus) parts.push(request.focus)
  return parts.join('/')
}

const ACCOUNT_ID_PART = /^[0-9a-f-]{36}$/i

/**
 * Read a request for the configuration window from a value: a URL hash (with or without
 * `#`) or an IPC message.
 *
 * @returns The request, or `undefined` if the value is not a valid request.
 */
export function parseSettingsRequest(value: unknown): SettingsRequest | undefined {
  if (typeof value === 'string') {
    const parts = value.replace(/^#/, '').split('/')
    if (parts[0] !== SETTINGS_SCREEN_HASH) return undefined
    if (parts.length === 1) return { page: 'general' }
    if (parts[1] === 'account') {
      return parseSettingsRequest({ page: `account/${parts[2] ?? ''}`, focus: parts[3] })
    }
    return parseSettingsRequest({ page: parts[1], focus: parts[2] })
  }
  if (typeof value !== 'object' || value === null) return undefined
  const { page, focus } = value as Record<string, unknown>
  if (typeof page !== 'string') return undefined
  if (focus !== undefined && !isSettingsFocus(focus)) return undefined
  const withFocus = (valid: SettingsPage): SettingsRequest =>
    focus === undefined ? { page: valid } : { page: valid, focus }
  if (page === 'general' || page === 'notifications' || page === 'agents') return withFocus(page)
  const accountId = page.startsWith('account/') ? page.slice('account/'.length) : ''
  if (!ACCOUNT_ID_PART.test(accountId)) return undefined
  return withFocus(accountSettingsPage(accountId))
}

/** The functions that the preload script gives to the screens of Shifted. */
export interface ShiftedApi {
  findInPage(text: string, direction?: 'next' | 'previous'): void
  closeFind(): void
  onFindResult(listener: (result: FindResult) => void): () => void
  onFocusFind(listener: () => void): () => void
  /** The operating system: `darwin`, `win32`, or `linux`. */
  readonly platform: string
  getState(): Promise<ShiftedState>
  /** Calls the listener each time the state changes. Returns a function that stops it. */
  onStateChanged(listener: (state: ShiftedState) => void): () => void
  /** Make a new account and open its sign-in window. */
  addAccount(): void
  /** Show this account in the content area. */
  selectAccount(accountId: string): void
  /** Show this Google app of the selected account in the content area. */
  selectGoogleApp(googleApp: GoogleApp): void
  /**
   * Reload the Google app in the content area, as Cmd+R does. The "Reload" button of the
   * panel "This page stopped." uses it.
   */
  reloadGoogleApp(): void
  /** Move the account to this place in the sidebar. The first place is 0. */
  moveAccount(accountId: string, toIndex: number): void
  /** Open the context menu of the account. */
  showAccountMenu(accountId: string): void
  /** Ask the person to confirm, then remove the account and delete its session. */
  removeAccount(accountId: string): void
  /** Clear the session of the account and show the signed-out panel. */
  signOut(accountId: string): void
  /** Open the sign-in window for an account that is signed out. */
  signInAgain(accountId: string): void
  setNickname(accountId: string, nickname: string): void
  /** Set the color of the account. The color must be one of `ACCOUNT_COLORS`. */
  setColor(accountId: string, color: string): void
  /** Tell Shifted where the Google page of this window shows. */
  setViewBounds(bounds: ViewBounds): void
  /**
   * The configuration window only: calls the listener when Shifted asks it to show a
   * page. Returns a function that stops it.
   */
  onShowSettingsPage(listener: (request: SettingsRequest) => void): () => void
  /** Turn "Ask where to save each file" on or off. */
  setAskWhereToSave(value: boolean): void
  /** Set "Background loading". */
  setBackgroundLoading(value: BackgroundLoading): void
  /** Turn "Open at login" on or off. */
  setOpenAtLogin(value: boolean): void
  /** Forget the saved answers to the page permissions of the account. */
  resetPagePermissions(accountId: string): void
  /** Set "Unread count source" of the account. */
  setUnreadCountSource(accountId: string, source: UnreadCountSource): void
  /** Turn one notification switch of the account on or off. */
  setNotificationSwitch(accountId: string, kind: NotificationKind, on: boolean): void
  /** Set the quiet hours of the account. */
  setQuietHours(accountId: string, quietHours: QuietHours): void
  /** Stop the snooze. */
  stopSnooze(): void
  /** The screen picker only: the screens and windows that the person can share. */
  getScreenSources(): Promise<ScreenPickerInfo>
  /** The screen picker only: share this screen or window. `null` shares nothing. */
  chooseScreenSource(sourceId: string | null): void
  /** Forget the account of "Always use this account" of the account picker. */
  clearMailtoDefault(): void
  /** True when Shifted is the default email app of the computer now. */
  isDefaultEmailApp(): Promise<boolean>
  /**
   * Make Shifted the default email app. On Windows, this opens the "Default apps" page of
   * Windows. Gives the new answer of `isDefaultEmailApp`.
   */
  makeDefaultEmailApp(): Promise<boolean>
  /** The account picker only: what it shows. */
  getMailtoPicker(): Promise<MailtoPickerInfo>
  /**
   * The account picker only: calls the listener when a new `mailto:` link replaces the one
   * that it shows. Returns a function that stops it.
   */
  onMailtoPickerChanged(listener: (info: MailtoPickerInfo) => void): () => void
  /** The account picker only: open the new message in this account. */
  chooseMailtoAccount(accountId: string, always: boolean): void
  /** The account picker only: close it, and open no new message. */
  cancelMailtoPicker(): void
  /**
   * The configuration window only: "Export configuration…". Shows a save dialog, then
   * writes the exported configuration as a file.
   */
  exportConfiguration(): Promise<ExportFileResult>
  /**
   * The configuration window only: "Email it to myself". Opens a new message with the
   * exported configuration in Gmail of the selected account, in the main window.
   */
  emailConfiguration(): void
  /** "Import configuration…": open the import window, or bring it to the front. */
  openImportWindow(): void
  /** The import window only: choose a file, read it, and show what will change. */
  chooseImportFile(): Promise<ImportReadResult>
  /** The import window only: read the pasted text, and show what will change. */
  readImportText(text: string): Promise<ImportReadResult>
  /** The import window only: apply the configuration that it read, then close it. */
  confirmImport(): void
  /** The import window only: close it, and change nothing. */
  cancelImport(): void
  /** The "Memory use" window only: the memory of each Google app of each account now. */
  getMemoryUse(): Promise<MemoryUse>
  /** The configuration window only: what the Agents page shows. */
  getAgents(): Promise<AgentsState>
  /** Calls the listener each time the state of `getAgents` changes. */
  onAgentsChanged(listener: (state: AgentsState) => void): () => void
  /** Turn the MCP server on or off. */
  setAgentServer(on: boolean): void
  /** Turn "Agent access" of the account on or off. */
  setAgentAccess(accountId: string, on: boolean): void
  /** Copy the setup for an agent to the clipboard. */
  copyAgentSetup(setup: AgentSetup): void
  /** Make a new token, so that agents with the old one cannot connect. */
  renewAgentToken(): void
  /** Forget an "Always allow" answer. */
  removeAttachRule(rule: AttachRule): void
}

/** The memory of one Google app of one account, in the "Memory use" window. */
export interface MemoryUseRow {
  /** The name of the account: its nickname, or its address. */
  accountName: string
  googleApp: GoogleApp
  /** The memory of its processes in kilobytes, or `null` when the Google app is asleep. */
  kilobytes: number | null
}

/** What the "Memory use" window shows, from `app.getAppMetrics()`. */
export interface MemoryUse {
  rows: MemoryUseRow[]
  /** The memory of every other process of Shifted: the main process, the GPU, the screens. */
  otherKilobytes: number
  /** The memory of all processes of Shifted. */
  totalKilobytes: number
}

/** The result of "Export configuration…". */
export type ExportFileResult =
  { kind: 'saved'; fileName: string } | { kind: 'canceled' } | { kind: 'error'; message: string }

/** What an import will change. The import window shows it before the person confirms. */
export interface ImportPreview {
  /** When the configuration was exported, as an ISO 8601 time, or `null`. */
  exportedAt: string | null
  /** The list of changes, for example "Add 3 accounts: …". Empty when nothing changes. */
  changes: string[]
}

/** What the import window shows after it reads a file or the pasted text. */
export type ImportReadResult =
  | { kind: 'preview'; preview: ImportPreview }
  | { kind: 'error'; message: string }
  | { kind: 'canceled' }

/** What the account picker shows. */
export interface MailtoPickerInfo {
  /** The top line, for example "New message to bob@example.com". */
  heading: string
  /** The account that is selected when the picker opens. */
  selectedAccountId: string | null
}

/** One screen or window that the screen picker lists. */
export interface ScreenSource {
  id: string
  name: string
  kind: 'screen' | 'window'
  /** A small picture of the screen or window, as a `data:` URL. */
  thumbnail: string
}

/** What the screen picker shows. */
export interface ScreenPickerInfo {
  /** The name of the account whose page asks to share the screen. */
  accountName: string
  sources: ScreenSource[]
}

export const IpcChannel = {
  findInPage: 'shifted:find-in-page',
  closeFind: 'shifted:close-find',
  findResult: 'shifted:find-result',
  focusFind: 'shifted:focus-find',
  getState: 'shifted:get-state',
  stateChanged: 'shifted:state-changed',
  addAccount: 'shifted:add-account',
  selectAccount: 'shifted:select-account',
  selectGoogleApp: 'shifted:select-google-app',
  reloadGoogleApp: 'shifted:reload-google-app',
  moveAccount: 'shifted:move-account',
  showAccountMenu: 'shifted:show-account-menu',
  removeAccount: 'shifted:remove-account',
  signOut: 'shifted:sign-out',
  signInAgain: 'shifted:sign-in-again',
  setNickname: 'shifted:set-nickname',
  setColor: 'shifted:set-color',
  setViewBounds: 'shifted:set-view-bounds',
  showSettingsPage: 'shifted:show-settings-page',
  setAskWhereToSave: 'shifted:set-ask-where-to-save',
  setBackgroundLoading: 'shifted:set-background-loading',
  setOpenAtLogin: 'shifted:set-open-at-login',
  resetPagePermissions: 'shifted:reset-page-permissions',
  setUnreadCountSource: 'shifted:set-unread-count-source',
  setNotificationSwitch: 'shifted:set-notification-switch',
  setQuietHours: 'shifted:set-quiet-hours',
  stopSnooze: 'shifted:stop-snooze',
  getScreenSources: 'shifted:get-screen-sources',
  chooseScreenSource: 'shifted:choose-screen-source',
  clearMailtoDefault: 'shifted:clear-mailto-default',
  isDefaultEmailApp: 'shifted:is-default-email-app',
  makeDefaultEmailApp: 'shifted:make-default-email-app',
  getMailtoPicker: 'shifted:get-mailto-picker',
  mailtoPickerChanged: 'shifted:mailto-picker-changed',
  chooseMailtoAccount: 'shifted:choose-mailto-account',
  cancelMailtoPicker: 'shifted:cancel-mailto-picker',
  exportConfiguration: 'shifted:export-configuration',
  emailConfiguration: 'shifted:email-configuration',
  openImportWindow: 'shifted:open-import-window',
  chooseImportFile: 'shifted:choose-import-file',
  readImportText: 'shifted:read-import-text',
  confirmImport: 'shifted:confirm-import',
  cancelImport: 'shifted:cancel-import',
  getMemoryUse: 'shifted:get-memory-use',
  getAgents: 'shifted:get-agents',
  agentsChanged: 'shifted:agents-changed',
  setAgentServer: 'shifted:set-agent-server',
  setAgentAccess: 'shifted:set-agent-access',
  copyAgentSetup: 'shifted:copy-agent-setup',
  renewAgentToken: 'shifted:renew-agent-token',
  removeAttachRule: 'shifted:remove-attach-rule'
} as const

/** The URL hash of the screen at the top of the sign-in window. */
export const SIGN_IN_SCREEN_HASH = 'sign-in'

/** The URL hash of the screen picker. */
export const SCREEN_PICKER_HASH = 'screen-picker'

/** The URL hash of the account picker. */
export const MAILTO_PICKER_HASH = 'mailto-picker'

/** The URL hash of the import window. */
export const IMPORT_WINDOW_HASH = 'import'

/** The URL hash of the "Memory use" window. */
export const MEMORY_WINDOW_HASH = 'memory'

export const FIND_SCREEN_HASH = 'find'

export interface FindResult {
  text: string
  activeMatchOrdinal: number
  matches: number
}
