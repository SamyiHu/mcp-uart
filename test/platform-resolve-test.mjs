/**
 * Platform packaging checks.
 *
 * The native daemon ships as one npm package per OS/arch; a normal install must
 * never fall back to compiling. These checks cover the resolver order and the
 * generated platform package manifest without needing the other platforms.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { resolveUartd } from '../scripts/ensure-uartd.mjs'

let failures = 0
function check(name, fn) {
  try { fn(); console.log(`ok: ${name}`) } catch (error) { failures++; console.error(`FAIL: ${name}\n  ${error?.message ?? error}`) }
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }

check('the resolver returns an existing binary for this machine', () => {
  const binary = resolveUartd()
  assert(existsSync(binary), `missing binary: ${binary}`)
})

check('the platform package manifest declares os and cpu', () => {
  const out = mkdtempSync(join(tmpdir(), 'platform-pkg-'))
  try {
    execFileSync(process.execPath, ['scripts/build-platform-package.mjs', '--out', out], { stdio: 'pipe' })
    const key = `${process.platform}-${process.arch}`
    const manifestPath = join(out, key, 'package.json')
    assert(existsSync(manifestPath), `no manifest at ${manifestPath}`)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    assert(manifest.name === `serialkit-uartd-${key}`, `unexpected name: ${manifest.name}`)
    assert(Array.isArray(manifest.os) && manifest.os[0] === process.platform, 'os field missing')
    assert(Array.isArray(manifest.cpu) && manifest.cpu[0] === process.arch, 'cpu field missing')
    const suffix = process.platform === 'win32' ? '.exe' : ''
    assert(existsSync(join(out, key, `uartd${suffix}`)), 'binary not copied into the package')
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

check('the publish staging injects every optional dependency', () => {
  execFileSync(process.execPath, ['scripts/prepare-publish.mjs'], { stdio: 'pipe' })
  const manifest = JSON.parse(readFileSync('dist-publish/package.json', 'utf8'))
  const names = Object.keys(manifest.optionalDependencies ?? {})
  const expected = ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64']
    .map((key) => `serialkit-uartd-${key}`)
  for (const name of expected) assert(names.includes(name), `missing optional dependency: ${name}`)
  for (const name of names) assert(manifest.optionalDependencies[name] === manifest.version, `${name} version mismatch`)
  rmSync('dist-publish', { recursive: true, force: true })
})

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\n=== platform packaging OK ===')
