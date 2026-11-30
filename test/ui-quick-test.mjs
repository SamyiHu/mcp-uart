/**
 * UI regression: quick commands (add / persist / render) and the composer
 * extras (repeat-send controls, export + replay buttons).
 *
 * Runs against the fake hub so it needs no serial hardware.
 *   node test/ui-quick-test.mjs [chrome-path]
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

const CHROME = process.argv[2] || process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

if (!existsSync(CHROME)) {
  console.log(`skipped: Chrome not found at ${CHROME} (set CHROME_PATH to run this test)`)
  process.exit(0)
}
const HUB_PORT = 8843

let failures = 0
function check(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => console.log(`ok: ${name}`))
    .catch((error) => { failures += 1; console.error(`FAIL: ${name}\n  ${error?.message ?? error}`) })
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const hub = spawn(process.execPath, ['test/fake-hub-server.mjs', String(HUB_PORT)], { stdio: 'ignore' })
const chromePort = 9700 + Math.floor(Math.random() * 40)
const profile = mkdtempSync(join(tmpdir(), 'ui-quick-'))
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run',
  `--remote-debugging-port=${chromePort}`, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' })

try {
  for (let i = 0; i < 80; i += 1) {
    try { await fetch(`http://127.0.0.1:${chromePort}/json/version`); break } catch { await sleep(200) }
  }
  const target = await (await fetch(
    `http://127.0.0.1:${chromePort}/json/new?${encodeURIComponent(`http://127.0.0.1:${HUB_PORT}/`)}`,
    { method: 'PUT' },
  )).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  const pending = new Map()
  let id = 1
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id !== undefined) { pending.get(m.id)?.(m.result); pending.delete(m.id) }
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params = {}) => new Promise((r) => {
    const n = id++
    pending.set(n, r)
    ws.send(JSON.stringify({ id: n, method, params }))
  })
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value

  await send('Page.enable')
  await sleep(3500)

  await check('composer extras render', async () => {
    const raw = await evaluate(`JSON.stringify({
      quickBar: !!document.querySelector('.uart-quick'),
      quickAdd: !!document.querySelector('.uart-quick-add'),
      autoRow: !!document.querySelector('.uart-auto-row'),
      autoToggle: [...document.querySelectorAll('button')].some(b => b.textContent.includes('循环发送')),
      exportCsv: [...document.querySelectorAll('button')].some(b => b.textContent === '导出 CSV'),
      exportJson: [...document.querySelectorAll('button')].some(b => b.textContent === '导出 JSON'),
      replay: [...document.querySelectorAll('button')].some(b => b.textContent === '回放')
    })`)
    const flags = JSON.parse(raw)
    for (const [key, value] of Object.entries(flags)) assert(value === true, `${key} missing`)
  })

  await check('a quick command is added and persisted', async () => {
    const raw = await evaluate(`(() => {
      window.prompt = () => '测试指令'
      const area = document.querySelector('.uart-textarea')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(area, 'AT+VERSION?')
      area.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.uart-quick-add').click()
      const chips = [...document.querySelectorAll('.uart-quick-chip')].map(c => c.textContent.replace('×','').trim())
      const saved = JSON.parse(localStorage.getItem('mcp-uart.ui') || '{}')
      return JSON.stringify({ chips, saved: saved.quick ?? null })
    })()`)
    const { chips, saved } = JSON.parse(raw)
    assert(chips.includes('测试指令'), `chip not rendered: ${JSON.stringify(chips)}`)
    assert(Array.isArray(saved) && saved[0]?.text === 'AT+VERSION?', `not persisted: ${JSON.stringify(saved)}`)
  })

  await check('quick commands survive a reload', async () => {
    await send('Page.reload')
    await sleep(3000)
    const raw = await evaluate(`JSON.stringify([...document.querySelectorAll('.uart-quick-chip')].map(c => c.textContent.replace('×','').trim()))`)
    assert(JSON.parse(raw).includes('测试指令'), 'chip lost after reload')
  })

  ws.close()
} finally {
  chrome.kill()
  hub.kill('SIGKILL')
  await new Promise((r) => setTimeout(r, 200))
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\n=== UI quick-command tests done ===')
