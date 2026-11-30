/**
 * Parity guard: the DSH plugin's native tools must cover every action the Rust
 * daemon exposes over MCP stdio, tool by tool.
 *
 * The two surfaces are separate code paths (the plugin proxies the Hub over
 * HTTP, the daemon speaks MCP), so a new action added on one side silently goes
 * missing on the other. This test fails when they drift.
 *
 *   node test/action-parity-test.mjs [path-to-uartd]
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolveUartd } from '../scripts/ensure-uartd.mjs'
import { createAgentTools } from '../dsh-plugin/tools/agent-tools.js'

let EXE = process.argv[2] || process.env.UARTD_BIN
if (!EXE) {
  try { EXE = resolveUartd() } catch { EXE = null }
}

/**
 * Actions the daemon has but the plugin intentionally does not, per tool, with
 * the reason. Keep this list short and explicit: every entry is a real gap that
 * a DSH agent cannot call today.
 */
const DAEMON_ONLY = {
  uart_serial: {},
  uart_view: {},
  uart_orchestrator: {},
}

let failures = 0
function check(name, fn) {
  try { fn(); console.log(`ok: ${name}`) } catch (error) { failures++; console.error(`FAIL: ${name}\n  ${error?.message ?? error}`) }
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }

function pluginActions(toolName) {
  const tools = createAgentTools(() => 'http://127.0.0.1:1')
  const tool = tools.find((entry) => entry.name === toolName)
  assert(tool, `${toolName} missing from the plugin`)
  const values = tool.parameters?.properties?.action?.enum
  assert(Array.isArray(values), `${toolName} has no action enum`)
  return new Set(values)
}

function daemonActionSets(exe) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['stdio'], { stdio: ['pipe', 'pipe', 'pipe'] })
    let buffer = ''
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      child.kill()
      if (error) reject(error)
      else resolve(value)
    }
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (!line) continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message.id !== 2) continue
        const sets = {}
        for (const tool of message.result?.tools ?? []) {
          const values = tool.inputSchema?.properties?.action?.enum
          if (Array.isArray(values)) sets[tool.name] = new Set(values)
        }
        return finish(null, sets)
      }
    })
    child.on('error', (error) => finish(error))
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n')
    setTimeout(() => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n'), 200)
    setTimeout(() => finish(new Error('daemon did not answer tools/list in 8s')), 8000)
  })
}

if (!existsSync(EXE)) {
  console.log(`skipped: uartd not found at ${EXE} (run "npm run build:rust")`)
  process.exit(0)
}

const daemon = await daemonActionSets(EXE)

for (const toolName of Object.keys(DAEMON_ONLY)) {
  const daemonSet = daemon[toolName]
  if (!daemonSet) {
    console.error(`FAIL: daemon has no tool ${toolName}`)
    failures += 1
    continue
  }
  const pluginSet = pluginActions(toolName)
  const gaps = DAEMON_ONLY[toolName]
  const missing = [...daemonSet].filter((action) => !pluginSet.has(action) && !(action in gaps))
  const extra = [...pluginSet].filter((action) => !daemonSet.has(action))
  const stale = Object.keys(gaps).filter((action) => !daemonSet.has(action))

  check(`${toolName}: plugin covers every daemon action`, () => {
    assert(missing.length === 0, `missing from the DSH plugin: ${missing.join(', ')}`)
  })
  check(`${toolName}: plugin has no action the daemon cannot serve`, () => {
    assert(extra.length === 0, `plugin-only actions (would fail at runtime): ${extra.join(', ')}`)
  })
  check(`${toolName}: documented gaps are still real`, () => {
    assert(stale.length === 0, `stale gap entries: ${stale.join(', ')}`)
  })
  console.log(`   ${toolName}: plugin ${pluginSet.size} · daemon ${daemonSet.size} · gaps ${Object.keys(gaps).length}`)
  for (const [action, reason] of Object.entries(gaps)) console.log(`     gap: ${action} — ${reason}`)
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\n=== action parity OK ===')
