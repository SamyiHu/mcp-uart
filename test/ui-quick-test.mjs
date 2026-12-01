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

const hub = spawn(process.execPath, ['test/helpers/ui-stub-hub.mjs', String(HUB_PORT)], { stdio: 'ignore' })
const chromePort = 9700 + Math.floor(Math.random() * 40)
const profile = mkdtempSync(join(tmpdir(), 'ui-quick-'))
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run',
  // Force English: CI runners are en-US, and the panel localises itself, so the
  // test must not depend on the developer machine's locale.
  '--lang=en-US',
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
      autoToggle: !!document.querySelector('.uart-auto-row button'),
      exportCsv: !!document.querySelector('[data-action="export-csv"]'),
      exportJson: !!document.querySelector('[data-action="export-json"]'),
      replay: !!document.querySelector('[data-action="replay"]')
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

  await check('in-tape search highlights and jumps', async () => {
    // Connect so the fake hub starts streaming the PING frames we search for.
    await evaluate(`(() => {
      const input = document.querySelector('#uart-path')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'COM1')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const connect = document.querySelector('[data-action="connect"]')
      if (connect && !connect.disabled) connect.click()
      return true
    })()`)
    await sleep(2500)

    const raw = await evaluate(`(() => {
      const input = document.querySelector('.uart-search-input')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'PING')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const hits = document.querySelectorAll('.uart-frame.is-hit').length
      const current = document.querySelectorAll('.uart-frame.is-current-hit').length
      const count = document.querySelector('.uart-search-count')?.textContent ?? ''
      return JSON.stringify({ hits, current, count })
    })()`)
    const { hits, current, count } = JSON.parse(raw)
    assert(hits > 0, 'no rows highlighted')
    assert(current === 1, `expected exactly one current hit, got ${current}`)
    assert(/^\d+\/\d+$/.test(count), `unexpected counter: ${count}`)

    const before = count
    const afterRaw = await evaluate(`(() => {
      const input = document.querySelector('.uart-search-input')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      return document.querySelector('.uart-search-count')?.textContent ?? ''
    })()`)
    assert(afterRaw !== before || afterRaw.endsWith('/1'), `jump did not advance: ${before} -> ${afterRaw}`)

    const cleared = await evaluate(`(() => {
      const input = document.querySelector('.uart-search-input')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return document.querySelectorAll('.uart-frame.is-hit').length
    })()`)
    assert(cleared === 0, 'Escape did not clear the highlight')
  })

  await check('a search with no match reports it', async () => {
    const raw = await evaluate(`(() => {
      const input = document.querySelector('.uart-search-input')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'ZZZZ-NOT-PRESENT')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const counter = document.querySelector('.uart-search-count')
      return JSON.stringify({ empty: counter?.classList.contains('is-empty') ?? false, text: counter?.textContent ?? '' })
    })()`)
    const counter = JSON.parse(raw)
    assert(counter.empty, `expected the no-match state, got "${counter.text}"`)
  })

  await check('the capture tab runs a real capture', async () => {
    const opened = await evaluate(`(() => {
      const tab = document.querySelector('[data-tab="capture"]')
      if (!tab) return 'no-tab'
      tab.click()
      const frames = document.querySelector('.uart-capture-body input[type=number]')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(frames, '2')
      frames.dispatchEvent(new Event('input', { bubbles: true }))
      const run = document.querySelector('[data-action="capture-run"]')
      if (!run) return 'no-button'
      run.click()
      return 'clicked'
    })()`)
    assert(opened === 'clicked', `capture tab not usable: ${opened}`)
    await sleep(2500)
    const output = await evaluate(`document.querySelector('.uart-capture-output')?.textContent ?? ''`)
    assert(/\d+ms/.test(output) && !/失败|Failed/.test(output), `unexpected capture output: ${output.slice(0, 120)}`)
    assert(/\+\s*\d+ms|\d+B/.test(output) || output.length > 10, 'capture output looks empty')
  })

  await check('the timeline editor reports step jitter', async () => {
    const ran = await evaluate(`(() => {
      const area = document.querySelector('.uart-capture-body textarea')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(area, '0: mark start\\n50: mark mid\\n100: mark end')
      area.dispatchEvent(new Event('input', { bubbles: true }))
      const run = document.querySelector('[data-action="timeline-run"]')
      if (!run) return 'no-button'
      run.click()
      return 'clicked'
    })()`)
    assert(ran === 'clicked', `timeline editor not usable: ${ran}`)
    await sleep(2500)
    const output = await evaluate(`document.querySelector('.uart-capture-output')?.textContent ?? ''`)
    assert(/→/.test(output) && /\d+ms/.test(output), `unexpected timeline output: ${output.slice(0, 160)}`)
    assert(/\[0\]/.test(output), `missing step detail: ${output.slice(0, 160)}`)
  })

  await check('capture fields stay aligned with their labels', async () => {
    const raw = await evaluate(`(() => {
      const fields = [...document.querySelectorAll('.uart-capture-body .uart-cap-field')]
      const problems = []
      for (const field of fields) {
        const label = field.querySelector('.uart-cap-label')
        const control = field.querySelector('input, button')
        if (!label || !control) continue
        const l = label.getBoundingClientRect()
        const c = control.getBoundingClientRect()
        // The control must sit directly under its own label and share its left edge.
        if (c.top < l.bottom - 1) problems.push('control above label: ' + label.textContent)
        if (Math.abs(c.left - l.left) > 2) problems.push('left edge differs: ' + label.textContent)
      }
      const body = document.querySelector('.uart-capture-body')
      const overflow = body ? body.scrollWidth - body.clientWidth : 0
      return JSON.stringify({ fields: fields.length, problems, overflow })
    })()`)
    const { fields, problems, overflow } = JSON.parse(raw)
    assert(fields >= 6, `expected the capture form fields, got ${fields}`)
    assert(problems.length === 0, problems.join('; '))
    assert(overflow <= 1, `capture body overflows horizontally by ${overflow}px`)
  })

  await check('the telemetry strip is a plain inline line', async () => {
    const raw = await evaluate(`(() => {
      const row = document.querySelector('.uart-tape-meta')
      const tele = document.querySelector('.uart-telemetry')
      if (!row || !tele) return JSON.stringify({ ok: false })
      const cs = getComputedStyle(tele)
      const r = tele.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      return JSON.stringify({
        ok: true,
        border: cs.borderTopWidth + cs.borderLeftWidth,
        background: cs.backgroundColor,
        // Left-aligned with the toolbar row it belongs to.
        alignedLeft: Math.abs(r.left - rowRect.left) < 40,
        hasRate: !!tele.querySelector('.uart-rate'),
        hasTally: !!tele.querySelector('.uart-tally'),
        svgCount: document.querySelectorAll('.uart-tape-head svg').length,
      })
    })()`)
    const info = JSON.parse(raw)
    assert(info.ok, 'telemetry strip missing')
    assert(info.border === '0px0px', `telemetry must not draw a border, got ${info.border}`)
    assert(info.background === 'rgba(0, 0, 0, 0)', `telemetry must stay transparent, got ${info.background}`)
    assert(info.alignedLeft, 'telemetry is not aligned with its row')
    assert(info.hasRate && info.hasTally, 'telemetry must contain the rate and the RX/TX totals')
    assert(info.svgCount === 0, 'the toolbar must not render an empty sparkline box')
  })

  await check('the capture page groups its work into three sections', async () => {
    const raw = await evaluate(`(() => {
      const titles = [...document.querySelectorAll('.uart-cap-section-title')].map(t => t.textContent.trim())
      const actions = document.querySelector('.uart-cap-actions')
      const output = document.querySelector('.uart-capture-output')
      return JSON.stringify({
        titles,
        actionInsideRow: !!(actions && actions.querySelector('button')),
        hasEmptyHint: !!(output && output.getAttribute('data-empty')),
        outputEmpty: output ? output.textContent.trim().length === 0 : false,
      })
    })()`)
    const info = JSON.parse(raw)
    assert(info.titles.length === 3, `expected 3 sections, got ${info.titles.length}`)
    assert(info.actionInsideRow, 'the primary action must live in the action row')
    assert(info.hasEmptyHint, 'the result pane must carry an empty-state hint')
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
