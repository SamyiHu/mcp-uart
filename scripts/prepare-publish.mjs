#!/usr/bin/env node
/**
 * Stage the host package for `npm publish`.
 *
 * npm can only install one binary per package, so the host declares the
 * per-platform daemons as optionalDependencies; npm then installs exactly the
 * one whose `os`/`cpu` match the machine.
 *
 *   node scripts/prepare-publish.mjs            # writes dist-publish/
 *   npm publish dist-publish
 *
 * The staged manifest is generated rather than committed, so a local
 * `npm install` does not try to fetch platform packages that are not published
 * yet.
 */
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const OUT = join(ROOT, 'dist-publish')
const PLATFORMS = ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64']

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const version = pkg.version

if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

for (const entry of ['dist', 'bin', 'scripts/ensure-uartd.mjs', 'README.md', 'README.zh-CN.md', 'LICENSE']) {
  const from = join(ROOT, entry)
  if (!existsSync(from)) continue
  cpSync(from, join(OUT, entry), { recursive: true })
}

const optionalDependencies = {}
for (const platform of PLATFORMS) optionalDependencies[`mcp-uart-uartd-${platform}`] = version

const manifest = {
  ...pkg,
  optionalDependencies,
  // The host package itself is platform independent.
  os: undefined,
  cpu: undefined,
}
delete manifest.os
delete manifest.cpu
delete manifest.devDependencies

writeFileSync(join(OUT, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')

console.log(`staged ${OUT}`)
console.log(`  version: ${version}`)
console.log(`  optionalDependencies:`)
for (const name of Object.keys(optionalDependencies)) {
  const built = existsSync(join(ROOT, 'packages', name.replace('mcp-uart-uartd-', ''), 'package.json'))
  console.log(`    ${name}@${version}${built ? ' (built)' : ' (missing: run npm run pack:platform on that OS)'}`)
}
