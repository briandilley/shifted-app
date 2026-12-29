/**
 * The file `agents.json` in the user data folder: whether the MCP server is on, its port
 * and its token, and the files that agents can always attach. Only the person can read
 * the file, because the token opens the mail of the accounts with agent access. The
 * helper program reads the port and the token from it.
 *
 * It is a file of its own, and never a part of an exported configuration.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { AttachRule } from '../../shared/api'

export const AGENTS_FILE_NAME = 'agents.json'

export interface AgentsConfig {
  version: 1
  enabled: boolean
  /** The port of the MCP server, or 0 until the server started once. */
  port: number
  token: string
  attachRules: AttachRule[]
}

export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

function parseRule(value: unknown): AttachRule[] {
  if (typeof value !== 'object' || value === null) return []
  const { kind, path } = value as Record<string, unknown>
  if ((kind !== 'file' && kind !== 'folder') || typeof path !== 'string') return []
  return isAbsolute(path) ? [{ kind, path }] : []
}

/** Read the file. A broken file gives the defaults: off, with a new token and no rules. */
export function parseAgentsConfig(value: unknown): AgentsConfig {
  const defaults: AgentsConfig = {
    version: 1,
    enabled: false,
    port: 0,
    token: newToken(),
    attachRules: []
  }
  if (typeof value !== 'object' || value === null) return defaults
  const { version, enabled, port, token, attachRules } = value as Record<string, unknown>
  if (version !== 1 || typeof enabled !== 'boolean') return defaults
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port > 65535) {
    return defaults
  }
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) return defaults
  return {
    version: 1,
    enabled,
    port,
    token,
    attachRules: Array.isArray(attachRules) ? attachRules.flatMap(parseRule) : []
  }
}

export class AgentsStore {
  private readonly path: string

  constructor(private readonly dir: string) {
    this.path = join(dir, AGENTS_FILE_NAME)
  }

  load(): AgentsConfig {
    try {
      return parseAgentsConfig(JSON.parse(readFileSync(this.path, 'utf8')))
    } catch {
      return parseAgentsConfig(undefined)
    }
  }

  save(config: AgentsConfig): void {
    mkdirSync(this.dir, { recursive: true })
    const temporaryPath = `${this.path}.tmp`
    writeFileSync(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
    // `mode` does not change a file that a crash left behind.
    chmodSync(temporaryPath, 0o600)
    renameSync(temporaryPath, this.path)
  }
}
