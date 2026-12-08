/**
 * Bilingual guard.
 *
 * The console and the DSH plugin carry their own zh/en tables. A key added on
 * one side only shows up as an empty label in that language, which is easy to
 * miss when you only ever look at one locale. This test keeps the two sides
 * identical.
 *
 *   node test/i18n-parity-test.mjs
 */
import { existsSync, readFileSync } from 'node:fs'

let failures = 0
function check(name, fn) {
  try { fn(); console.log(`ok: ${name}`) } catch (error) { failures++; console.error(`FAIL: ${name}\n  ${error?.message ?? error}`) }
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }

/** Extract a balanced { ... } object that starts after `const NAME = `. */
function objectAfter(text, marker) {
  const start = text.indexOf(marker)
  if (start < 0) throw new Error(`marker not found: ${marker}`)
  const open = text.indexOf('{', start)
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1
    else if (text[i] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open, i + 1)
    }
  }
  throw new Error(`unbalanced object after ${marker}`)
}

/** Top-level keys of a flat object literal. */
function keysOf(source) {
  return [...source.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9_]*):/gm)].map((match) => match[1])
}

function compare(label, zhKeys, enKeys) {
  const missing = zhKeys.filter((key) => !enKeys.includes(key))
  const extra = enKeys.filter((key) => !zhKeys.includes(key))
  assert(missing.length === 0, `${label}: missing in EN — ${missing.join(', ')}`)
  assert(extra.length === 0, `${label}: only in EN — ${extra.join(', ')}`)
  console.log(`   ${label}: ${zhKeys.length} keys in both languages`)
}

const ui = readFileSync('src/hub/public/uart-ui.js', 'utf8')
check('console UI has the same keys in ZH and EN', () => {
  compare('uart-ui', keysOf(objectAfter(ui, 'const ZH = {')), keysOf(objectAfter(ui, 'const EN = {')))
})

const client = readFileSync('dsh-plugin/client.template.js', 'utf8')
check('DSH client strings have the same keys in zh and en', () => {
  const zhLine = client.split('\n').find((line) => line.includes('const zh = {'))
  const enLine = client.split('\n').find((line) => line.includes('const en = {'))
  assert(zhLine && enLine, 'zh/en dictionaries not found')
  const keys = (line) => [...line.matchAll(/([A-Za-z][A-Za-z0-9_]*):\s*'/g)].map((match) => match[1])
  compare('client.template', keys(zhLine), keys(enLine))
})

check('plugin metadata files are paired', () => {
  for (const dir of ['locale', 'dsh-plugin/locale', 'dsh-plugin/tools/locale']) {
    const zh = JSON.parse(readFileSync(`${dir}/zh.json`, 'utf8'))
    const en = JSON.parse(readFileSync(`${dir}/en.json`, 'utf8'))
    assert(zh.meta?.title && en.meta?.title, `${dir}: missing meta.title`)
    assert(zh.meta?.description && en.meta?.description, `${dir}: missing meta.description`)
    // A title that is identical in both languages is almost always a missed translation.
    assert(zh.meta.title !== en.meta.title, `${dir}: title is identical in zh and en`)
    for (const meta of [zh.meta, en.meta]) {
      if (meta.detail !== undefined) {
        assert(existsSync(meta.detail), `${dir}: declared meta.detail "${meta.detail}" does not exist relative to package root`)
      }
    }
  }
})

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\n=== i18n parity OK ===')
