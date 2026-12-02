#!/usr/bin/env node
/**
 * Desensitisation guard.
 *
 * The repository is public. This script fails when a tracked file contains a
 * proprietary chip identifier, a personal absolute path, or something that
 * looks like a credential — the three ways private bench data has leaked into
 * this project before.
 *
 *   node scripts/check-desensitized.mjs            # tracked files
 *   node scripts/check-desensitized.mjs --staged   # staged files only (pre-commit)
 *
 * Only files tracked by git are inspected, so local scratch data (ignored via
 * .gitignore) never trips it.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const BINARY = /\.(exe|dll|png|jpe?g|gif|webp|ico|zip|gz|tgz|pdf|woff2?|ttf|otf)$/i

/** Only these profiles may ship; every other profile is bench data. */
const PUBLIC_PROFILES = new Set([
  'src/orchestrator/profiles/frame-demo.json',
  'src/orchestrator/profiles/text-console.json',
])

const RULES = [
  {
    name: 'chip model',
    // A "W" followed by four digits is this bench's family identifier; the
    // SC92F / NUC4 prefixes cover the other two families in use.
    pattern: /\bW\d{4}\b|\bSC92F\d+\b|\bNUC4\d+\b/i,
    hint: 'replace it with a neutral example (EXAMPLE-IC-A) or keep the file local',
  },
  {
    name: 'personal path',
    pattern: /[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}[A-Za-z0-9._-]+|[A-Za-z]:[\\/]{1,2}Desktop_Projects/i,
    hint: 'use a relative path or an environment variable',
  },
  {
    name: 'credential',
    pattern: /(ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/,
    hint: 'remove the secret and rotate it',
  },
]

function listFiles(stagedOnly) {
  const args = stagedOnly
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
    : ['ls-files', '-z']
  const out = execFileSync('git', args, { encoding: 'utf8' })
  return out.split('\0').filter(Boolean)
}

const stagedOnly = process.argv.includes('--staged')
const files = listFiles(stagedOnly).filter((file) => !BINARY.test(file))

const findings = []
for (const file of files) {
  let text
  try { text = readFileSync(file, 'utf8') } catch { continue }

  if (file.startsWith('src/orchestrator/profiles/') && file.endsWith('.json') && !PUBLIC_PROFILES.has(file)) {
    findings.push({ file, rule: 'private profile', line: 0, text: file })
  }

  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    for (const rule of RULES) {
      if (!rule.pattern.test(lines[i])) continue
      findings.push({ file, rule: rule.name, line: i + 1, text: lines[i].trim().slice(0, 120), hint: rule.hint })
    }
  }
}

if (findings.length === 0) {
  console.log(`ok: ${files.length} tracked files contain no chip models, personal paths or credentials`)
  process.exit(0)
}

console.error(`found ${findings.length} sensitive item(s):\n`)
for (const finding of findings) {
  console.error(`  ${finding.file}:${finding.line}  [${finding.rule}]`)
  console.error(`    ${finding.text}`)
  if (finding.hint) console.error(`    → ${finding.hint}`)
}
console.error('\nNothing was committed. Fix the items above, or add a local file to .gitignore.')
process.exit(1)
