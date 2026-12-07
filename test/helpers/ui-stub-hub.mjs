/**
 * Minimal stub hub for UI tests.
 *
 * Serves the built console from dist/hub/public and implements just enough of
 * the HTTP API for the panel: connect / frames / write / capture / timeline.
 * It is a test double, not a second implementation: capture and timeline simply
 * echo deterministic data so the UI wiring can be asserted without hardware.
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname, normalize } from 'node:path'

const PORT = Number(process.argv[2] || 8850)
const ROOT = 'dist/hub/public'
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
}

let connected = false
const frames = []
let seq = 0
let timer = null
/** Open SSE clients; the panel streams frames instead of polling. */
const streamClients = new Set()
/** Request counter, so a test can prove the panel actually opened the stream. */
const hits = {}

function pushFrame(direction, text) {
  seq += 1
  frames.push({
    seq,
    timestamp: new Date().toISOString(),
    direction,
    raw: Buffer.from(text, 'utf8').toString('hex').toUpperCase(),
    data: text,
    length: Buffer.byteLength(text),
  })
  if (frames.length > 500) frames.splice(0, frames.length - 500)
  const frame = frames[frames.length - 1]
  for (const res of streamClients) {
    try {
      res.write(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`)
    } catch {
      streamClients.delete(res)
    }
  }
}

function startStream() {
  if (timer) return
  timer = setInterval(() => {
    if (!connected) return
    pushFrame('rx', `PING ${String(seq + 1).padStart(4, '0')}\r\n`)
  }, 120)
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(text)
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (chunks.length === 0) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return {} }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const path = url.pathname
  hits[path] = (hits[path] || 0) + 1

  // SSE must be handled before the /api/ branch: EventSource is not under /api/.
  if (path === '/events/stream') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    res.write(': stub hub stream\n\n')
    streamClients.add(res)
    req.on('close', () => streamClients.delete(res))
    return
  }

  if (path.startsWith('/api/')) {
    if (path === '/api/health') {
      return json(res, 200, {
        ok: true, activeConnectionId: connected ? 'c1' : null, ownsPort: true,
        frameCount: frames.length, seq, orchestrator: true, pid: process.pid,
        startedAt: new Date().toISOString(), features: { history: true, orchestrator: true },
      })
    }
    if (path === '/api/ports') {
      return json(res, 200, { ok: true, ports: [{ path: 'COM1', manufacturer: 'Stub' }, { path: 'COM2' }] })
    }
    if (path === '/api/status') {
      return json(res, 200, {
        ok: true, active: connected ? { id: 'c1', config: { path: 'COM1', baudRate: 115200, encoding: 'utf8', protocol: 'line' } } : null,
        activeConnectionId: connected ? 'c1' : null, frameCount: frames.length, seq, connections: [],
      })
    }
    if (path === '/api/connect') {
      const body = await readBody(req)
      if (!body.path) return json(res, 400, { ok: false, error: 'path is required' })
      connected = true
      startStream()
      return json(res, 200, { ok: true, connectionId: 'c1', reused: false })
    }
    if (path === '/api/detach' || path === '/api/disconnect') {
      connected = false
      return json(res, 200, { ok: true })
    }
    if (path === '/api/__stats') {
      return json(res, 200, { ok: true, clients: streamClients.size, frames: frames.length, seq, hits })
    }
    if (path === '/api/frames') {
      const limit = Number(url.searchParams.get('limit') ?? 200)
      return json(res, 200, { ok: true, seq, frames: frames.slice(-limit) })
    }
    if (path === '/api/write') {
      const body = await readBody(req)
      pushFrame('tx', String(body.data ?? ''))
      return json(res, 200, { ok: true, bytesWritten: Buffer.byteLength(String(body.data ?? '')), raw: '' })
    }
    if (path === '/api/monitor/start') {
      return json(res, 200, { ok: true, logPath: 'serial_stub.log' })
    }
    if (path === '/api/monitor/stop') {
      return json(res, 200, { ok: true, result: { logPath: 'serial_stub.log', messageCount: frames.length, durationMs: 120 } })
    }
    if (path === '/api/visualize') {
      return json(res, 200, { ok: true, htmlPath: 'timeline_stub.html' })
    }
    if (path === '/api/capture') {
      const body = await readBody(req)
      const want = Number(body?.stop?.frames ?? 1) || 1
      const timeout = Number(body?.timeoutMs ?? 1000)
      const started = Date.now()
      const from = frames.length
      while (frames.length - from < want && Date.now() - started < timeout) {
        await new Promise((r) => setTimeout(r, 25))
      }
      const picked = frames.slice(from)
      return json(res, 200, {
        ok: true,
        reason: picked.length >= want ? 'frames' : 'timeout',
        elapsedMs: Date.now() - started,
        frameCount: picked.length,
        totalBytes: picked.reduce((sum, f) => sum + f.length, 0),
        frames: picked.map((f, index) => ({ ...f, tMs: index * 25, direction: f.direction })),
      })
    }
    if (path === '/api/timeline') {
      const body = await readBody(req)
      const steps = Array.isArray(body.steps) ? body.steps : []
      const started = Date.now()
      await new Promise((r) => setTimeout(r, Math.min(300, (steps.at(-1)?.atMs ?? 0) + 20)))
      const elapsed = Date.now() - started
      return json(res, 200, {
        ok: true,
        elapsedMs: elapsed,
        steps: steps.map((step, i) => ({
          i, action: step.mark ? 'mark' : step.send ? 'send' : 'wait',
          plannedMs: step.atMs ?? 0, actualMs: step.atMs ?? 0, jitterMs: 0,
          ...(step.mark ? { mark: step.mark } : {}),
        })),
        frames: [],
        summary: { stepCount: steps.length, frameCount: 0, totalBytes: 0, jitterMaxMs: 0, jitterAvgMs: 0 },
      })
    }
    return json(res, 404, { ok: false, error: `Not found: ${req.method} ${path}` })
  }

  // Static console. index.html asks for /static/app.js while the built files
  // sit at the root of dist/hub/public (the real hub strips the prefix too).
  const rel = path === '/'
    ? 'index.html'
    : path.replace(/^\//, '').replace(/^static\//, '')
  const file = join(ROOT, normalize(rel).replace(/^(\.\.[/\\])+/, ''))
  try {
    const data = await readFile(file)
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`ui stub hub on http://127.0.0.1:${PORT}`)
})
