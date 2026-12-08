#!/usr/bin/env node
/**
 * Resolve the native `uartd` binary for this platform.
 *
 *   1. The optional platform package (`serialkit-uartd-<os>-<arch>`) — the way a
 *      normal `npm install` delivers a working binary.
 *   2. A vendored binary in this repo under `bin/<os>-<arch>/`.
 *   3. Build from `rust/` with cargo (developer fallback).
 *
 * Prints the absolute path to stdout; nothing else. Used by the npm bin
 * wrappers and by `npm install` (prebuild step).
 */
import { existsSync, mkdirSync, chmodSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const key = `${process.platform}-${process.arch}`
const PLATFORM_PACKAGE = `serialkit-uartd-${key}`
const VENDORED = {
  'win32-x64': 'bin/win32-x64/uartd.exe',
  'linux-x64': 'bin/linux-x64/uartd',
  'linux-arm64': 'bin/linux-arm64/uartd',
  'darwin-x64': 'bin/darwin-x64/uartd',
  'darwin-arm64': 'bin/darwin-arm64/uartd',
}
const suffix = process.platform === 'win32' ? '.exe' : ''

const require = createRequire(import.meta.url)

/** The per-platform package, when npm installed one for this machine. */
function fromPlatformPackage() {
  try {
    // The manifest sits next to the binary inside the platform package.
    const manifest = require.resolve(`${PLATFORM_PACKAGE}/package.json`, { paths: [ROOT, process.cwd()] })
    const binary = join(dirname(manifest), `uartd${suffix}`)
    if (existsSync(binary)) return binary
  } catch {
    /* not installed: fall through */
  }
  return null
}

export function resolveUartd() {
  const packaged = fromPlatformPackage()
  if (packaged) {
    if (process.platform !== 'win32') chmodSync(packaged, 0o755)
    return packaged
  }
  const vendored = VENDORED[key]
  if (vendored) {
    const p = join(ROOT, vendored)
    if (existsSync(p)) {
      if (process.platform !== 'win32') chmodSync(p, 0o755)
      return p
    }
  }
  // Fall back: build from source with cargo.
  const target = join(ROOT, 'rust', 'target')
  const built = join(target, 'release', `uartd${suffix}`)
  if (existsSync(built)) return built

  const cargo = process.platform === 'win32' ? 'cargo.exe' : 'cargo'
  mkdirSync(target, { recursive: true })
  const result = spawnSync(cargo, ['build', '--release', '--manifest-path', join(ROOT, 'rust', 'Cargo.toml')], {
    cwd: ROOT,
    env: { ...process.env, CARGO_TARGET_DIR: target },
    stdio: 'inherit',
  })
  if (result.status !== 0 || !existsSync(built)) {
    throw new Error(
      `no uartd binary for ${key}: install the matching platform package `
      + `(${PLATFORM_PACKAGE}) or a Rust toolchain to build it`,
    )
  }
  return built
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.stdout.write(resolveUartd() + '\n')
  } catch (error) {
    console.error(String(error?.message ?? error))
    process.exit(1)
  }
}
