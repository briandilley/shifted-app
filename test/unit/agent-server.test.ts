/**
 * The MCP server over HTTP and through the helper program, with fake work behind the tools.
 * The helper needs `npm run build:helper` first.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentError } from '../../src/main/agents/agent-error'
import { AgentServer } from '../../src/main/agents/agent-server'
import { createAgentMcpServer, type AgentWork } from '../../src/main/agents/agent-tools'
import { newToken } from '../../src/main/agents/agents-store'

const HELPER = resolve(
  __dirname,
  '../../build/helper',
  `${{ darwin: 'mac', win32: 'win' }[process.platform as string] ?? 'linux'}-${process.arch}`,
  process.platform === 'win32' ? 'shifted-mcp.exe' : 'shifted-mcp'
)

const token = newToken()
let server: AgentServer
let port = 0
let calls: string[] = []

const work = (agent: string, action: string): AgentWork =>
  ({
    listAccounts: () => {
      calls.push(`${agent} ${action}`)
      return [{ account: 'ana@example.com' }]
    },
    searchMail: () => Promise.reject(new AgentError('Google signed this account out.')),
    readMessage: () => Promise.reject(new Error('secret detail'))
  }) as unknown as AgentWork

beforeEach(async () => {
  calls = []
  server = new AgentServer({
    token: () => token,
    createServer: () => createAgentMcpServer('1.0.0', work)
  })
  port = await server.start(0)
})
afterEach(() => server.stop())

/** Send an "initialize" message with these headers. Returns the HTTP status. */
function post(headers: Record<string, string>, method = 'POST'): Promise<number> {
  return new Promise((done, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/mcp',
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...headers
        }
      },
      (response) => {
        response.resume()
        done(response.statusCode ?? 0)
      }
    )
    req.on('error', reject)
    req.end(
      method === 'POST'
        ? JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo: { name: 'test', version: '1' }
            }
          })
        : undefined
    )
  })
}

async function connect(transport: unknown): Promise<Client> {
  const client = new Client({ name: 'Test agent', version: '1' })
  await client.connect(transport as Transport)
  return client
}

function text(result: unknown): string {
  return (result as { content: { text: string }[] }).content[0]?.text ?? ''
}

describe('the MCP server', () => {
  it('refuses a request with no token, a wrong token, a web page, or another host', async () => {
    const Authorization = `Bearer ${token}`
    expect(await post({ Authorization })).toBe(200)
    expect(await post({})).toBe(401)
    expect(await post({ Authorization: `Bearer ${newToken()}` })).toBe(401)
    expect(await post({ Authorization, Origin: 'https://example.com' })).toBe(401)
    expect(await post({ Authorization, Host: 'evil.example.com' })).toBe(401)
    expect(await post({ Authorization }, 'GET')).toBe(405)
    expect(await post({ Authorization, 'Mcp-Session-Id': 'gone' })).toBe(404)
  })

  it('gives the tools, and only an AgentError tells the agent why', async () => {
    const client = await connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } }
      })
    )
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual([
      'list_accounts',
      'search_mail',
      'read_message',
      'read_conversation',
      'download_attachment',
      'draft_message',
      'draft_reply',
      'list_events',
      'read_event',
      'draft_event',
      'show_message',
      'show_event'
    ])
    expect(text(await client.callTool({ name: 'list_accounts' }))).toContain('ana@example.com')
    expect(calls).toEqual(['Test agent list-accounts'])

    const account = 'ana@example.com'
    const signedOut = await client.callTool({
      name: 'search_mail',
      arguments: { account, query: 'a' }
    })
    expect(signedOut.isError).toBe(true)
    expect(text(signedOut)).toBe('Google signed this account out.')
    const failed = await client.callTool({
      name: 'read_message',
      arguments: { account, message_id: '1a2c052af94f0599' }
    })
    expect(text(failed)).toBe('Shifted could not do this.')
    const wrong = await client.callTool({
      name: 'read_message',
      arguments: { account, message_id: '1a2c&view=x' }
    })
    expect(wrong.isError).toBe(true)
    await client.close()
  })
})

describe('the helper program', () => {
  let dir = ''
  const saveConfig = (enabled: boolean): void =>
    writeFileSync(join(dir, 'agents.json'), JSON.stringify({ version: 1, enabled, port, token }))

  beforeEach(() => {
    expect(existsSync(HELPER), 'Run "npm run build:helper" first.').toBe(true)
    dir = mkdtempSync(join(tmpdir(), 'shifted-helper-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const start = (): Promise<Client> =>
    connect(new StdioClientTransport({ command: HELPER, env: { SHIFTED_USER_DATA_DIR: dir } }))

  it('has the same tools, and works again after a restart of Shifted', async () => {
    saveConfig(true)
    const client = await start()
    expect((await client.listTools()).tools).toHaveLength(12)

    await server.stop()
    await expect(client.callTool({ name: 'list_accounts' })).rejects.toThrow(
      'Shifted is not running'
    )
    port = await server.start(0)
    saveConfig(true)
    expect(text(await client.callTool({ name: 'list_accounts' }))).toContain('ana@example.com')
    await client.close()
  })

  it('says that the MCP server is off', async () => {
    saveConfig(false)
    await expect(start()).rejects.toThrow('Shifted is not running, or its MCP server is off')
  })
})
