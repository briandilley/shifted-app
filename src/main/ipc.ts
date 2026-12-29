/**
 * The IPC handlers for the screens of Shifted. Only the screens of Shifted can call
 * them: each handler checks the sender. The preload script of Google's pages sends only
 * on the channels of `page-notifications.ts`.
 */
import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import {
  IpcChannel,
  isAgentSetup,
  isAttachRule,
  isBackgroundLoading,
  isGoogleApp,
  isNotificationKind,
  isUnreadCountSource,
  parseQuietHours,
  type SettingsRequest,
  type ViewBounds
} from '../shared/api'
import { buildAccountMenu } from './account-menu'
import type { AccountPicker } from './account-picker'
import type { Accounts } from './accounts'
import type { Agents } from './agents/agents'
import { isAccountId } from './config'
import { isDefaultEmailApp, makeDefaultEmailApp } from './default-email-app'
import { exportConfigurationToFile } from './export-configuration'
import type { ImportWindow } from './import-window'
import type { MemoryWindow } from './memory-window'
import type { ScreenPicker } from './screen-picker'
import type { SettingsWindow } from './settings-window'

function parseBounds(value: unknown): ViewBounds | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const numbers = ['x', 'y', 'width', 'height'].map((key) => record[key])
  if (!numbers.every((number) => typeof number === 'number' && Number.isFinite(number))) {
    return undefined
  }
  const [x, y, width, height] = (numbers as number[]).map((number) =>
    Math.max(0, Math.round(number))
  )
  return { x: x ?? 0, y: y ?? 0, width: width ?? 0, height: height ?? 0 }
}

function logError(action: string): (error: unknown) => void {
  return (error) => {
    console.error(`Shifted could not ${action}:`, error)
  }
}

/** Export and import of the configuration. See "Move to another computer" in `PRODUCT.md`. */
export interface ConfigTransferIpc {
  importWindow: ImportWindow
  /** The "Memory use" window of the Help menu. */
  memoryWindow: MemoryWindow
  /** "Email it to myself": a new message in Gmail of the selected account. */
  emailConfigurationToSelf(): void
}

export function registerIpc(
  accounts: Accounts,
  settings: SettingsWindow,
  screenPicker: ScreenPicker,
  accountPicker: AccountPicker,
  transfer: ConfigTransferIpc,
  agents: Agents
): void {
  const isMainScreen = (sender: WebContents): boolean => accounts.isMainScreen(sender)
  /** The main window or the configuration window. */
  const isShiftedScreen = (sender: WebContents): boolean =>
    accounts.isMainScreen(sender) || settings.isScreen(sender)

  const openSettings = (request: SettingsRequest): void => settings.open(request)
  const signOut = (accountId: string): void => {
    accounts.signOut(accountId).catch(logError('sign the account out'))
  }

  ipcMain.handle(IpcChannel.getState, (event) => {
    // The account picker lists the accounts, so it also reads the state.
    if (!isShiftedScreen(event.sender) && !accountPicker.isScreen(event.sender)) {
      throw new Error('Not a screen of Shifted.')
    }
    return accounts.state()
  })

  ipcMain.on(IpcChannel.addAccount, (event) => {
    if (!isMainScreen(event.sender)) return
    accounts.addAccount()
  })

  ipcMain.on(IpcChannel.selectAccount, (event, accountId: unknown) => {
    if (!isMainScreen(event.sender) || !isAccountId(accountId)) return
    accounts.selectAccount(accountId)
  })

  ipcMain.on(IpcChannel.selectGoogleApp, (event, googleApp: unknown) => {
    if (!isMainScreen(event.sender) || !isGoogleApp(googleApp)) return
    accounts.selectGoogleApp(googleApp)
  })

  ipcMain.on(IpcChannel.reloadGoogleApp, (event) => {
    if (!isMainScreen(event.sender)) return
    accounts.reloadGoogleApp()
  })

  ipcMain.on(IpcChannel.moveAccount, (event, accountId: unknown, toIndex: unknown) => {
    if (!isMainScreen(event.sender) || !isAccountId(accountId)) return
    if (typeof toIndex !== 'number' || !Number.isInteger(toIndex)) return
    accounts.moveAccount(accountId, toIndex)
  })

  ipcMain.on(IpcChannel.showAccountMenu, (event, accountId: unknown) => {
    if (!isMainScreen(event.sender) || !isAccountId(accountId)) return
    const account = accounts.account(accountId)
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!account || !window) return
    const menu = buildAccountMenu(account, {
      openSettings,
      signOut,
      remove: (id) => {
        accounts.confirmAndRemove(id, window).catch(logError('remove the account'))
      }
    })
    menu.popup({ window })
  })

  ipcMain.on(IpcChannel.removeAccount, (event, accountId: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    const window = BrowserWindow.fromWebContents(event.sender)
    accounts.confirmAndRemove(accountId, window).catch(logError('remove the account'))
  })

  ipcMain.on(IpcChannel.signOut, (event, accountId: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    signOut(accountId)
  })

  ipcMain.on(IpcChannel.signInAgain, (event, accountId: unknown) => {
    if (!isMainScreen(event.sender) || !isAccountId(accountId)) return
    accounts.signInAgain(accountId)
  })

  ipcMain.on(IpcChannel.setNickname, (event, accountId: unknown, nickname: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    if (typeof nickname !== 'string') return
    accounts.setNickname(accountId, nickname)
  })

  ipcMain.on(IpcChannel.setColor, (event, accountId: unknown, color: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    if (typeof color !== 'string') return
    accounts.setColor(accountId, color)
  })

  ipcMain.on(IpcChannel.setViewBounds, (event, value: unknown) => {
    const bounds = parseBounds(value)
    if (!bounds) return
    if (!accounts.isMainScreen(event.sender) && !accounts.isSignInScreen(event.sender)) return
    accounts.setViewBounds(event.sender, bounds)
  })

  ipcMain.on(IpcChannel.setAskWhereToSave, (event, value: unknown) => {
    if (!isShiftedScreen(event.sender) || typeof value !== 'boolean') return
    accounts.setAskWhereToSave(value)
  })

  ipcMain.on(IpcChannel.setBackgroundLoading, (event, value: unknown) => {
    if (!isShiftedScreen(event.sender) || !isBackgroundLoading(value)) return
    accounts.setBackgroundLoading(value)
  })

  ipcMain.on(IpcChannel.setOpenAtLogin, (event, value: unknown) => {
    if (!isShiftedScreen(event.sender) || typeof value !== 'boolean') return
    accounts.setOpenAtLogin(value)
  })

  ipcMain.on(IpcChannel.resetPagePermissions, (event, accountId: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    accounts.resetPagePermissions(accountId)
  })

  ipcMain.on(IpcChannel.setUnreadCountSource, (event, accountId: unknown, source: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    if (!isUnreadCountSource(source)) return
    accounts.setUnreadCountSource(accountId, source)
  })

  ipcMain.on(
    IpcChannel.setNotificationSwitch,
    (event, accountId: unknown, kind: unknown, on: unknown) => {
      if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
      if (!isNotificationKind(kind) || typeof on !== 'boolean') return
      accounts.setNotificationSwitch(accountId, kind, on)
    }
  )

  ipcMain.on(IpcChannel.setQuietHours, (event, accountId: unknown, value: unknown) => {
    if (!isShiftedScreen(event.sender) || !isAccountId(accountId)) return
    const quietHours = parseQuietHours(value)
    if (!quietHours) return
    accounts.setQuietHours(accountId, quietHours)
  })

  ipcMain.on(IpcChannel.stopSnooze, (event) => {
    if (!isShiftedScreen(event.sender)) return
    accounts.stopSnooze()
  })

  ipcMain.handle(IpcChannel.getScreenSources, (event) => {
    if (!screenPicker.isScreen(event.sender)) throw new Error('Not the screen picker.')
    return screenPicker.info()
  })

  ipcMain.on(IpcChannel.chooseScreenSource, (event, sourceId: unknown) => {
    if (!screenPicker.isScreen(event.sender)) return
    if (sourceId !== null && typeof sourceId !== 'string') return
    screenPicker.choose(sourceId)
  })

  ipcMain.on(IpcChannel.clearMailtoDefault, (event) => {
    if (!isShiftedScreen(event.sender)) return
    accounts.clearMailtoDefault()
  })

  ipcMain.handle(IpcChannel.isDefaultEmailApp, (event) => {
    if (!settings.isScreen(event.sender)) throw new Error('Not the configuration window.')
    return isDefaultEmailApp()
  })

  ipcMain.handle(IpcChannel.makeDefaultEmailApp, (event) => {
    if (!settings.isScreen(event.sender)) throw new Error('Not the configuration window.')
    return makeDefaultEmailApp()
  })

  ipcMain.handle(IpcChannel.getMailtoPicker, (event) => {
    if (!accountPicker.isScreen(event.sender)) throw new Error('Not the account picker.')
    return accountPicker.info()
  })

  ipcMain.on(IpcChannel.chooseMailtoAccount, (event, accountId: unknown, always: unknown) => {
    if (!accountPicker.isScreen(event.sender) || !isAccountId(accountId)) return
    if (typeof always !== 'boolean') return
    accountPicker.choose(accountId, always)
  })

  ipcMain.on(IpcChannel.cancelMailtoPicker, (event) => {
    if (!accountPicker.isScreen(event.sender)) return
    accountPicker.cancel()
  })

  const { importWindow } = transfer

  ipcMain.handle(IpcChannel.exportConfiguration, (event) => {
    if (!settings.isScreen(event.sender)) throw new Error('Not the configuration window.')
    return exportConfigurationToFile(accounts, BrowserWindow.fromWebContents(event.sender))
  })

  ipcMain.on(IpcChannel.emailConfiguration, (event) => {
    if (!settings.isScreen(event.sender)) return
    transfer.emailConfigurationToSelf()
  })

  ipcMain.on(IpcChannel.openImportWindow, (event) => {
    if (!isShiftedScreen(event.sender)) return
    importWindow.open(BrowserWindow.fromWebContents(event.sender))
  })

  ipcMain.handle(IpcChannel.chooseImportFile, (event) => {
    if (!importWindow.isScreen(event.sender)) throw new Error('Not the import window.')
    return importWindow.chooseFile()
  })

  ipcMain.handle(IpcChannel.readImportText, (event, text: unknown) => {
    if (!importWindow.isScreen(event.sender)) throw new Error('Not the import window.')
    if (typeof text !== 'string') throw new Error('The pasted text is not text.')
    return importWindow.readText(text)
  })

  ipcMain.on(IpcChannel.confirmImport, (event) => {
    if (!importWindow.isScreen(event.sender)) return
    importWindow.confirm()
  })

  ipcMain.on(IpcChannel.cancelImport, (event) => {
    if (!importWindow.isScreen(event.sender)) return
    importWindow.close()
  })

  ipcMain.handle(IpcChannel.getMemoryUse, (event) => {
    if (!transfer.memoryWindow.isScreen(event.sender)) throw new Error('Not the memory window.')
    return transfer.memoryWindow.info()
  })

  // Only the configuration window changes what connected agents can do.
  agents.subscribe((state) => settings.send(IpcChannel.agentsChanged, state))

  ipcMain.handle(IpcChannel.getAgents, (event) => {
    if (!settings.isScreen(event.sender)) throw new Error('Not the configuration window.')
    return agents.state()
  })

  ipcMain.on(IpcChannel.setAgentServer, (event, on: unknown) => {
    if (!settings.isScreen(event.sender) || typeof on !== 'boolean') return
    agents.setEnabled(on)
  })

  ipcMain.on(IpcChannel.setAgentAccess, (event, accountId: unknown, on: unknown) => {
    if (!settings.isScreen(event.sender) || !isAccountId(accountId)) return
    if (typeof on !== 'boolean') return
    accounts.setAgentAccess(accountId, on)
  })

  ipcMain.on(IpcChannel.copyAgentSetup, (event, setup: unknown) => {
    if (!settings.isScreen(event.sender) || !isAgentSetup(setup)) return
    agents.copySetup(setup)
  })

  ipcMain.on(IpcChannel.renewAgentToken, (event) => {
    if (!settings.isScreen(event.sender)) return
    agents.renewToken()
  })

  ipcMain.on(IpcChannel.removeAttachRule, (event, rule: unknown) => {
    if (!settings.isScreen(event.sender) || !isAttachRule(rule)) return
    agents.removeAttachRule(rule)
  })
}
