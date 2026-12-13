/**
 * Shared Chromium loader/resolver for the headless tests.
 *
 * Problems it solves:
 *   1. No absolute paths to somebody's home directory / install revision.
 *   2. `node_modules/playwright-core` may be a stale pnpm Junction pointing at
 *      a different checkout, so a plain `require('playwright-core')` can fail
 *      even though the package is present in `.pnpm`. We load it directly
 *      from the store inside this repo instead.
 *   3. Browser auto-detection uses playwright-core's own `executablePath()`
 *      (revision-matched), with `DSH_CHROMIUM` as an explicit override.
 *
 * Usage in a test:
 *   import { loadChromium } from './chromium.mjs'
 *   const { chromium } = loadChromium()
 *   const executablePath = resolveChromium(chromium)
 *   await chromium.launch({ executablePath, headless: true })
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { homedir, platform } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))          // <repo>/test
const REPO = dirname(HERE)                                    // <repo>
const PNPM_STORE = join(REPO, 'node_modules', '.pnpm')

/** Load playwright-core from this repo, preferring the top-level link but
 *  falling back to the on-disk pnpm store when that link is stale/broken. */
export function loadChromium() {
  const require = createRequire(import.meta.url)

  // 1) Normal linked dependency (works on a fresh `pnpm install`).
  try {
    return require('playwright-core')
  } catch {}

  // 2) Walk the pnpm virtual store for the package entry.
  if (existsSync(PNPM_STORE)) {
    for (const entry of readdirSync(PNPM_STORE)) {
      if (!entry.startsWith('playwright-core@')) continue
      const pkgDir = join(PNPM_STORE, entry, 'node_modules', 'playwright-core')
      const pkgJson = join(pkgDir, 'package.json')
      // Require the directory (Node resolves its `exports`/`main`), not the
      // package.json file itself — the latter would be loaded as plain JSON.
      if (existsSync(pkgJson)) return require(pkgDir)
    }
  }

  throw new Error(
    'playwright-core not found. Run `pnpm install` in the project root ' +
    '(it is a devDependency of this repo).'
  )
}

/** Locate any Chromium already cached by Playwright on this machine.
 *  Uses the standard ~/.cache/ms-playwright (Linux/mac) or
 *  %LOCALAPPDATA%\ms-playwright (Windows) location. */
function findCachedChromium() {
  const root = platform() === 'win32'
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
    : join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'ms-playwright')
  if (!existsSync(root)) return null

  const candidates = []
  for (const entry of readdirSync(root)) {
    if (!entry.startsWith('chromium-') && !entry.startsWith('chromium_headless_shell-')) continue
    const dir = join(root, entry)
    if (!statSync(dir).isDirectory()) continue
    for (const rel of [
      join('chrome-win64', 'chrome.exe'),      // Windows (newer Playwright)
      join('chrome-win', 'chrome.exe'),        // Windows (older Playwright)
      join('chrome-linux', 'chrome'),          // Linux
      join('chrome-linux64', 'chrome'),        // Linux (newer Playwright)
      join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'), // macOS
    ]) {
      const exe = join(dir, rel)
      if (existsSync(exe)) candidates.push(exe)
    }
  }
  // Prefer full Chromium over the headless shell (both are usable, but the
  // full build matches the tests' assumptions more closely).
  candidates.sort((a, b) => {
    const aHeadless = a.includes('headless_shell') ? 1 : 0
    const bHeadless = b.includes('headless_shell') ? 1 : 0
    return aHeadless - bHeadless
  })
  return candidates[0] ?? null
}

/** Resolve a usable Chromium executable path:
 *   1. DSH_CHROMIUM explicit override;
 *   2. the revision matched to this playwright-core version;
 *   3. any other Chromium found in the local Playwright cache. */
export function resolveChromium(chromium) {
  const explicit = process.env.DSH_CHROMIUM
  if (explicit && explicit.trim() !== '') {
    const p = explicit.trim()
    if (existsSync(p)) return p
    throw new Error(`DSH_CHROMIUM points to a non-existent file: ${p}`)
  }

  const matched = chromium.executablePath()
  if (existsSync(matched)) return matched

  const cached = findCachedChromium()
  if (cached) {
    console.warn(`[test/chromium] revision-matched Chromium not found at ${matched}; using cached ${cached}`)
    return cached
  }

  throw new Error(
    `Chromium not found at ${matched}, and no cached Chromium was detected.\n` +
    'Set DSH_CHROMIUM to your Chromium/Chrome executable, or run `npx playwright install chromium`.'
  )
}
