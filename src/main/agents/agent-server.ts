/**
 * The MCP server of Shifted over HTTP, for connected agents.
 *
 * It listens on 127.0.0.1 only. Each request needs the token. A request from a web page
 * has an `Origin` header, and a request through another host name (DNS rebinding) has
 * another `Host` header. The server refuses both, also with the right token.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

const PATH = '/mcp'
const HOST = '127.0.0.1'
const MAX_BODY_BYTES = 5 * 1024 * 1024
/** An agent that goes away does not always end its session. The oldest session ends then. */
const MAX_SESSIONS = 32

export interface AgentServerDeps {
  token(): string
  /** Make the MCP server of one session, with its tools. */
  createServer(): McpServer
}

/** True when the request comes from a program on this computer that has the token. */
export function isAllowedRequest(
  headers: IncomingMessage['headers'],
  port: number,
  token: string
): boolean {
  if (headers.origin !== undefined) return false
  if (headers.host !== `${HOST}:${port}` && headers.host !== `localhost:${port}`) return false
  const given = Buffer.from(headers.authorization ?? '')
  const expected = Buffer.from(`Bearer ${token}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('The message is too large.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

function refuse(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }))
}

export class AgentServer {
  private server: Server | null = null
  private readonly sessions = new Map<string, StreamableHTTPServerTransport>()

  constructor(private readonly deps: AgentServerDeps) {}

  /**
   * Start to listen.
   *
   * @param port The port, or 0 for any free port.
   * @returns The port. The promise fails when another program uses the port.
   */
  async start(port: number): Promise<number> {
    await this.stop()
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        console.error('The MCP server of Shifted could not answer a request:', error)
        if (!response.headersSent) refuse(response, 400, 'Shifted could not read the message.')
        else response.end()
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, HOST, resolve)
    })
    this.server = server
    return (server.address() as AddressInfo).port
  }

  /** Stop to listen, and end every session. */
  async stop(): Promise<void> {
    const { server } = this
    this.server = null
    const sessions = [...this.sessions.values()]
    this.sessions.clear()
    for (const session of sessions) await session.close()
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const port = (this.server?.address() as AddressInfo | null)?.port ?? 0
    if (!isAllowedRequest(request.headers, port, this.deps.token())) {
      return refuse(response, 401, 'Shifted refused this request. Check the token.')
    }
    if (request.url !== PATH) return refuse(response, 404, 'Not found.')
    if (request.method !== 'POST' && request.method !== 'DELETE') {
      response.setHeader('Allow', 'POST, DELETE')
      return refuse(response, 405, 'Shifted sends no messages of its own.')
    }
    const body = request.method === 'POST' ? await readBody(request) : undefined
    const sessionId = request.headers['mcp-session-id']
    if (typeof sessionId === 'string') {
      const session = this.sessions.get(sessionId)
      if (!session) return refuse(response, 404, 'This session ended.')
      // The session that an agent used last is the newest one.
      this.sessions.delete(sessionId)
      this.sessions.set(sessionId, session)
      return session.handleRequest(request, response, body)
    }
    await (await this.newSession()).handleRequest(request, response, body)
  }

  /** A session starts with an "initialize" message. The transport refuses any other. */
  private async newSession(): Promise<StreamableHTTPServerTransport> {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (id) => {
        this.sessions.set(id, transport)
        const [oldest] = this.sessions
        if (oldest && this.sessions.size > MAX_SESSIONS) {
          this.sessions.delete(oldest[0])
          void oldest[1].close()
        }
      },
      onsessionclosed: (id) => {
        this.sessions.delete(id)
      }
    })
    await this.deps.createServer().connect(transport as Transport)
    return transport
  }
}
