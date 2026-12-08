#!/usr/bin/env node
/**
 * Build the per-platform npm package that carries the native daemon.
 *
 * npm can only install one binary per package, so each OS/arch pair gets its
 * own tiny package (`serialkit-uartd-<platform>-<arch>`) declared as an
 * optionalDependency of the host package. npm skips the ones whose `os`/`cpu`
 * do not match, and `scripts/ensure-uartd.mjs` resolves the installed one.
 *
 *   node scripts/build-platform-package.mjs [--binary <path>] [--out <dir>]
 *
 * CI runs this on each runner and uploads packages/ as the publish artifact.
 */
import { copyFileSync, mkdirSync, writeFileSync, existsSync, chmodSync, statSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const key = `${process.platform}-${process.arch}`
const suffix = process.platform === 'win32' ? '.exe' : ''
const PKG_NAME = `serialkit-uartd-${key}`

function argValue(flag) {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const explicitBinary = argValue('--binary')
const outRoot = argValue('--out') ?? join(ROOT, 'packages')

const candidates = [
  explicitBinary,
  join(ROOT, 'bin', key, `uartd${suffix}`),
  join(ROOT, 'rust', 'target', 'release', `uartd${suffix}`),
  join(process.env.CARGO_TARGET_DIR ?? '', 'release', `uartd${suffix}`),
].filter(Boolean)

const binary = candidates.find((path) => existsSync(path) && statSync(path).isFile())
if (!binary) {
  console.error(`no uartd binary for ${key}; looked at:\n  ${candidates.join('\n  ')}`)
  process.exit(1)
}

const outDir = join(outRoot, key)
mkdirSync(outDir, { recursive: true })
const target = join(outDir, `uartd${suffix}`)
copyFileSync(binary, target)
if (process.platform !== 'win32') chmodSync(target, 0o755)

const rootPkg = JSON.parse(await import('node:fs/promises').then((m) => m.readFile(join(ROOT, 'package.json'), 'utf8')))
const manifest = {
  name: PKG_NAME,
  version: rootPkg.version,
  description: `Native uartd daemon for ${key} (installed automatically by ${rootPkg.name})`,
  license: rootPkg.license ?? 'MIT',
  repository: rootPkg.repository,
  os: [process.platform],
  cpu: [process.arch],
  files: [basename(target)],
  // No `main`: the host package resolves the binary file directly.
}
writeFileSync(join(outDir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
writeFileSync(join(outDir, 'README.md'), `# ${PKG_NAME}\n\nNative \`uartd\` daemon for ${key}.\nInstalled automatically by \`${rootPkg.name}\`; do not depend on it directly.\n`)

console.log(`built ${PKG_NAME} ${manifest.version}`)
console.log(`  binary: ${binary}`)
console.log(`  output: ${outDir}`)
