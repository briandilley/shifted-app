/**
 * What the person sees of the update check (`update-check.ts`): the message box of "Check
 * for updates…", the notification, and the release page in the default browser.
 */
import { app, dialog, Notification, session } from 'electron'
import { openInDefaultBrowser } from './external'
import { sessionGet } from './session-fetch'
import { testRecords } from './test-hooks'
import { releasePageUrl, UpdateChecker } from './update-check'

export interface UpdatesDeps {
  /** True while a snooze runs. Snooze stops all notifications. */
  isSnoozed(): boolean
  /** The newer version changed. The app menu and the tray menu show it. */
  onChanged(): void
}

export class Updates {
  private readonly checker: UpdateChecker
  /** Keep the notification, so that its click still works. */
  private notification: Notification | null = null
  private asking = false

  constructor(private readonly deps: UpdatesDeps) {
    // A session of its own, in memory only. The request has no cookie of an account, and
    // its user agent has only the name and the version of Shifted.
    const updateSession = session.fromPartition('updates')
    updateSession.setUserAgent(`Shifted/${app.getVersion()}`)
    this.checker = new UpdateChecker({
      currentVersion: app.getVersion(),
      get: (url) => sessionGet(updateSession, url),
      onChanged: () => deps.onChanged(),
      onFound: (version) => this.notify(version)
    })
  }

  /** The newer version, or `null`. */
  get available(): string | null {
    return this.checker.available
  }

  start(): void {
    this.checker.start()
  }

  stop(): void {
    this.checker.stop()
  }

  networkBack(): void {
    this.checker.networkBack()
  }

  /** Open the release page of the newer version in the default browser. */
  download(): void {
    if (this.available) openInDefaultBrowser(releasePageUrl(this.available))
  }

  /** "Check for updates…": check now, and show the result in a message box. */
  async checkByHand(): Promise<void> {
    if (this.asking) return
    this.asking = true
    try {
      const result = await this.checker.checkByHand()
      if (result.kind !== 'available') {
        const failed = result.kind === 'failed'
        await dialog.showMessageBox({
          type: failed ? 'warning' : 'info',
          message: failed ? 'Shifted could not check for updates.' : 'Shifted is up to date.',
          detail: failed
            ? 'Make sure that this computer is online, then try again.'
            : `Shifted ${app.getVersion()} is the newest version.`,
          buttons: ['OK']
        })
        return
      }
      const { response } = await dialog.showMessageBox({
        type: 'info',
        message: `Shifted ${result.version} is available.`,
        detail: `You have Shifted ${app.getVersion()}. Download opens the release page in your default browser.`,
        buttons: ['Download', 'Later'],
        defaultId: 0,
        cancelId: 1
      })
      if (response === 0) openInDefaultBrowser(releasePageUrl(result.version))
    } finally {
      this.asking = false
    }
  }

  private notify(version: string): void {
    if (this.deps.isSnoozed()) return
    const title = `Shifted ${version} is available`
    const body = 'Click to open the release page.'
    const click = (): void => openInDefaultBrowser(releasePageUrl(version))
    const records = testRecords()
    if (records) {
      records.updateNotifications.push({ title, body, click })
      return
    }
    if (!Notification.isSupported()) return
    this.notification?.close()
    const notification = new Notification({ title, body })
    notification.on('click', click)
    notification.show()
    this.notification = notification
  }
}
