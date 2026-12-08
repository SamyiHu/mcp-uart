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

const STAGE_ENTRIES = [
  'dist',
  'bin',
  'scripts/ensure-uartd.mjs',
  'README.md',
  'README.zh-CN.md',
  'LICENSE',
  'locale',
  'dsh-plugin/index.js',
  'dsh-plugin/hub-host.js',
  'dsh-plugin/client.js',
  'dsh-plugin/cordis.patch.yml',
  'dsh-plugin/icon.svg',
  'dsh-plugin/locale',
  'dsh-plugin/tools',
  'dsh-plugin/docs/DETAIL.md',
]

for (const entry of STAGE_ENTRIES) {
  const from = join(ROOT, entry)
  if (!existsSync(from)) continue
  const to = join(OUT, entry)
  mkdirSync(dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true })
}

const optionalDependencies = {}
for (const platform of PLATFORMS) optionalDependencies[`serialkit-uartd-${platform}`] = version

const manifest = {
  ...pkg,
  optionalDependencies,
  // The host package itself is platform independent.
  os: undefined,
  cpu: undefined,
}
// All assets and dsh-plugin/client.js are already built and copied into
// dist-publish/; drop `prepare` so `npm pack ./dist-publish` does not try
// to re-run `npm run build` inside the staged directory (which has no src/).
if (manifest.scripts) {
  manifest.scripts = { ...manifest.scripts }
  delete manifest.scripts.prepare
}
delete manifest.os
delete manifest.cpu
delete manifest.devDependencies

writeFileSync(join(OUT, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')

console.log(`staged ${OUT}`)
console.log(`  version: ${version}`)
console.log(`  optionalDependencies:`)
for (const name of Object.keys(optionalDependencies)) {
  const built = existsSync(join(ROOT, 'packages', name.replace('serialkit-uartd-', ''), 'package.json'))
  console.log(`    ${name}@${version}${built ? ' (built)' : ' (missing: run npm run pack:platform on that OS)'}`)
}
