#!/usr/bin/env node
/**
 * Release automation for dsh-tinychat.
 *
 * Common use:
 *   node scripts/release.mjs prepare minor --title "..." --summary "..."
 *   node scripts/release.mjs publish
 *
 * The publish command deliberately uses the GitHub Actions Trusted Publishing
 * workflow instead of writing npm credentials to this machine.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..')
const PACKAGE_NAME = 'dsh-tinychat'
const REPO = 'kincorn/dsh-tinychat'
const REGISTRY = 'https://registry.npmjs.org'
const GITHUB_API = 'https://api.github.com'
const WORKFLOW = 'publish.yml'
const NPM_PAGE = `https://www.npmjs.com/package/${PACKAGE_NAME}`
const RELEASES_PAGE = `https://github.com/${REPO}/releases`
const RUN_JSON = 'databaseId,headSha,headBranch,status,conclusion,url,createdAt,displayTitle'

const isWindows = process.platform === 'win32'
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))
const log = message => process.stdout.write(`[release] ${message}\n`)

function fail(message) {
  throw new Error(message)
}

function sanitize(text) {
  return String(text ?? '')
    .replace(/token=[A-Za-z0-9_.~-]+/gi, 'token=***')
    .replace(/npm_[A-Za-z0-9]{16,}/g, 'npm_***')
}

function tail(text, lines = 70) {
  const clean = sanitize(text).trimEnd()
  if (clean === '') return ''
  return clean.split(/\r?\n/).slice(-lines).join('\n')
}

function shouldUseShell(command) {
  return isWindows && ['npm', 'npx', 'pnpm', 'dsh'].includes(command)
}

function commandSpec(command, args) {
  if (!shouldUseShell(command)) return { executable: command, args }
  return {
    executable: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', command, ...args],
  }
}

function runRaw(command, args, options = {}) {
  const spec = commandSpec(command, args)
  const result = spawnSync(spec.executable, spec.args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    encoding: 'utf8',
    timeout: options.timeout ?? 120000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  if (result.error) {
    const error = new Error(`${command}: ${result.error.message}`)
    error.stdout = result.stdout
    error.stderr = result.stderr
    throw error
  }
  if (result.status !== 0) {
    const error = new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
    error.stdout = result.stdout
    error.stderr = result.stderr
    error.status = result.status
    throw error
  }
  return result
}

function failureDetail(error) {
  const raw = [error?.stdout, error?.stderr].filter(Boolean).join('\n')
  return tail(raw)
}

function runStep(label, command, args, options = {}) {
  log(`${label}...`)
  try {
    const result = runRaw(command, args, options)
    log(`${label} OK`)
    return result
  } catch (error) {
    log(`${label} FAILED`)
    const detail = failureDetail(error)
    throw new Error(`${label} failed: ${error.message}${detail === '' ? '' : `\n${detail}`}`)
  }
}

function readText(relativePath) {
  return readFileSync(join(ROOT, relativePath), 'utf8')
}

function writeText(relativePath, text) {
  const fullPath = join(ROOT, relativePath)
  mkdirSync(dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, text)
}

function parseVersion(version) {
  const text = String(version).replace(/^v/, '')
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (!match) fail(`Invalid version "${version}". Use x.y.z or patch|minor|major.`)
  return { text, parts: match.slice(1).map(Number) }
}

function compareParts(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

export function nextVersion(current, bump) {
  const from = parseVersion(current)
  const spec = String(bump).toLowerCase()
  if (spec === 'patch') return `${from.parts[0]}.${from.parts[1]}.${from.parts[2] + 1}`
  if (spec === 'minor') return `${from.parts[0]}.${from.parts[1] + 1}.0`
  if (spec === 'major') return `${from.parts[0] + 1}.0.0`
  const explicit = parseVersion(spec)
  if (compareParts(explicit.parts, from.parts) <= 0) {
    fail(`New version ${explicit.text} must be greater than current version ${from.text}.`)
  }
  return explicit.text
}

function parseArgs(argv) {
  const options = { _: [] }
  const booleans = new Set(['dry-run', 'resume', 'quick', 'skip-install', 'help'])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) {
      options._.push(arg)
      continue
    }
    const body = arg.slice(2)
    const equals = body.indexOf('=')
    if (equals !== -1) {
      options[body.slice(0, equals)] = body.slice(equals + 1)
      continue
    }
    if (booleans.has(body)) {
      options[body] = true
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) fail(`Missing value for --${body}`)
    options[body] = value
    index += 1
  }
  return options
}

function today() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).replaceAll('-', '.')
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function safeTitle(value) {
  const title = oneLine(value).replace(/[\\/:*?"<>|`]/g, ' ').replace(/\s+/g, ' ').trim()
  if (title === '') fail('--title must contain a non-empty summary title')
  return title.slice(0, 96).trim()
}

function tagExists(tag) {
  return runRaw('git', ['tag', '--list', tag]).stdout.trim() !== ''
}

function commitOf(tag) {
  return runRaw('git', ['rev-parse', `${tag}^{commit}`]).stdout.trim()
}

function gitStatus() {
  return runRaw('git', ['status', '--porcelain']).stdout.trim()
}

function ensureGitAndGh() {
  const branch = runRaw('git', ['branch', '--show-current']).stdout.trim()
  if (branch !== 'main') fail(`Release must run on main (current branch: ${branch || 'detached'}).`)
  const remote = runRaw('git', ['remote', 'get-url', 'origin']).stdout.trim()
  if (!remote.includes(REPO)) fail(`origin must point at ${REPO} (found ${remote}).`)
  runRaw('gh', ['auth', 'status'], { timeout: 30000 })
}

function updateMatched(relativePath, pattern, replacement, description) {
  const source = readText(relativePath)
  if (!pattern.test(source)) fail(`Could not find ${description} in ${relativePath}.`)
  return source.replace(pattern, replacement)
}

function cmdPrepare(args) {
  const options = parseArgs(args)
  const bump = options._[0]
  if (!bump) fail('Usage: node scripts/release.mjs prepare <patch|minor|major|x.y.z> --title "..." [--summary "..."] [--dry-run]')
  if (!options.title) fail('prepare requires --title "本版一句话概要"')
  const title = safeTitle(options.title)
  const summary = oneLine(options.summary || title)
  const dryRun = options['dry-run'] === true

  const pkgPath = join(ROOT, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const current = parseVersion(pkg.version).text
  const next = nextVersion(current, bump)
  const tag = `v${next}`
  if (tagExists(tag)) fail(`Tag ${tag} already exists. Pick a newer version.`)

  const historyName = `v${next} ${title}.md`
  const historyPath = `doc/history/${historyName}`
  if (existsSync(join(ROOT, historyPath))) fail(`History document already exists: ${historyPath}`)

  const date = today()
  const client = updateMatched(
    'lib/client.js',
    /const PLUGIN_VERSION = '[^']+'/,
    `const PLUGIN_VERSION = '${next}'`,
    'PLUGIN_VERSION',
  )
  const headless = updateMatched(
    'test/headless-personas-test.mjs',
    /check\('package version is [^']+', PKG_VERSION, '[^']+'\)/,
    `check('package version is ${next}', PKG_VERSION, '${next}')`,
    'package version assertion',
  )
  const design = updateMatched(
    'doc/设计方案.md',
    /^\*\*版本\*\*：[^\r\n]+$/m,
    `**版本**：${next}`,
    'current version line',
  )
  const devLog = readText('doc/开发日志.md')
  if (!devLog.startsWith('# 开发日志')) fail('Unexpected doc/开发日志.md header')
  if (devLog.includes(`## v${next} `)) fail(`doc/开发日志.md already has an entry for v${next}.`)

  const historyText = [
    `# ${date} 开发总结（v${next} ${title}）`,
    '',
    `> 插件：\`${PACKAGE_NAME}\` ${next}`,
    `> 摘要：${summary}`,
    '',
    '## 发布内容',
    '',
    summary,
    '',
    '## 发布方式',
    '',
    '- 自动化入口：`node scripts/release.mjs publish`',
    '- 发布流程：包与宿主/无头测试 → 提交并打 tag → npm Trusted Publishing 工作流（含带 tgz 附件的 GitHub Release）→ registry 与一次性 profile 实装验证。',
    '',
  ].join('\n')
  const logEntry = [
    `## v${next} ${title}`,
    '',
    summary,
    '',
    `* 日期：${date}`,
    '',
    `* 详情： \`${historyName}\``,
    '',
    '',
  ].join('\n')
  const devLogNext = devLog.replace(/^# 开发日志\r?\n\r?\n/, header => `${header}${logEntry}`)
  if (devLogNext === devLog) fail('Could not find the insertion point in doc/开发日志.md')

  const updatedPkg = `${JSON.stringify({ ...pkg, version: next }, null, 2)}\n`
  const changed = [
    'package.json',
    'lib/client.js',
    'test/headless-personas-test.mjs',
    'doc/设计方案.md',
    'doc/开发日志.md',
    historyPath,
  ]

  if (!dryRun) {
    writeFileSync(pkgPath, updatedPkg)
    writeText('lib/client.js', client)
    writeText('test/headless-personas-test.mjs', headless)
    writeText('doc/设计方案.md', design)
    writeText('doc/开发日志.md', devLogNext)
    writeText(historyPath, historyText)
  }

  log(`version ${current} -> ${next}${dryRun ? ' (dry-run)' : ''}`)
  for (const file of changed) log(`${dryRun ? 'would update' : 'updated'} ${file}`)
  log(dryRun ? 'dry-run: no files changed' : `next: node scripts/release.mjs publish`)
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(20000),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`)
  return response.json()
}

const fetchVersion = version => getJson(`${REGISTRY}/${PACKAGE_NAME}/${version}`)
const fetchDistTags = () => getJson(`${REGISTRY}/-/package/${PACKAGE_NAME}/dist-tags`)

async function verifyTarball(meta, version) {
  const url = meta?.dist?.tarball
  if (!url) fail(`Registry metadata for ${version} has no tarball URL.`)
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) })
  if (!response.ok) fail(`Tarball download failed: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const sha1 = createHash('sha1').update(bytes).digest('hex')
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
  if (meta.dist.shasum && meta.dist.shasum !== sha1) {
    fail(`Tarball SHA-1 mismatch: registry ${meta.dist.shasum}, downloaded ${sha1}`)
  }
  if (meta.dist.integrity && meta.dist.integrity !== integrity) {
    fail('Tarball integrity mismatch against registry metadata.')
  }
  log(`tarball verified: ${bytes.length} bytes, sha1 ${sha1}`)
}

async function waitForRegistry(version, waitMinutes) {
  const deadline = Date.now() + waitMinutes * 60_000
  let lastState = ''
  while (Date.now() < deadline) {
    let meta = null
    let tags = null
    try {
      ;[meta, tags] = await Promise.all([fetchVersion(version), fetchDistTags()])
    } catch (error) {
      const state = `registry query error: ${error.message}`
      if (state !== lastState) log(state)
      lastState = state
      await sleep(10000)
      continue
    }
    if (meta && tags?.latest === version) {
      log(`npm ${version} is live as latest`)
      return meta
    }
    const state = meta
      ? `npm ${version} exists, waiting for latest (currently ${tags?.latest ?? 'unknown'})`
      : `waiting for npm ${version} to pass automated review`
    if (state !== lastState) log(state)
    lastState = state
    await sleep(10000)
  }
  fail(`npm ${version} was not live as latest within ${waitMinutes} minutes. Use --resume to wait/check again.`)
}

async function verifyGithubRelease(version) {
  const tag = `v${version}`
  const release = await getJson(`${GITHUB_API}/repos/${REPO}/releases/tags/${tag}`)
  if (!release) fail(`GitHub Release ${tag} is missing. Check ${RELEASES_PAGE}`)
  const assetName = `${PACKAGE_NAME}-${version}.tgz`
  const asset = (release.assets ?? []).find(item => item.name === assetName)
  if (!asset || !asset.size) fail(`GitHub Release ${tag} is missing package asset ${assetName}. Check ${release.html_url}`)
  log(`GitHub Release verified: ${release.html_url} (${assetName}, ${asset.size} bytes)`)
  return release.html_url
}

async function verifyRegistryReadme(waitMinutes = 5) {
  const normalize = text => String(text ?? '').replace(/\r\n/g, '\n').trim()
  const expected = normalize(readText('README.md'))
  const deadline = Date.now() + waitMinutes * 60_000
  while (Date.now() < deadline) {
    const packument = await getJson(`https://registry.npmjs.org/${PACKAGE_NAME}`)
    const actual = normalize(packument?.readme)
    if (actual === expected) {
      log('registry README matches README.md')
      return
    }
    await sleep(5000)
  }
  const packument = await getJson(`https://registry.npmjs.org/${PACKAGE_NAME}`)
  const actual = normalize(packument?.readme)
  fail(`npm registry README does not match README.md (registry ${actual.length} chars, expected ${expected.length}).`)
}

function ghRuns() {
  const result = runRaw('gh', ['run', 'list', '-R', REPO, '--workflow', WORKFLOW, '--limit', '20', '--json', RUN_JSON], { timeout: 30000 })
  const parsed = JSON.parse(result.stdout)
  return Array.isArray(parsed) ? parsed : []
}

async function findOrTriggerRun(sha, tag) {
  let runs = ghRuns()
  const mine = runs.filter(run => run.headSha === sha || run.headBranch === tag)
  const current = mine.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0]
  if (current && (current.status === 'queued' || current.status === 'in_progress' ||
      (current.status === 'completed' && current.conclusion === 'success'))) {
    log(`reuse workflow run ${current.databaseId} (${current.status}${current.conclusion ? `/${current.conclusion}` : ''})`)
    return current
  }

  const known = new Set(runs.map(run => run.databaseId))
  log(`triggering ${WORKFLOW} at ${tag}...`)
  runRaw('gh', ['workflow', 'run', WORKFLOW, '-R', REPO, '--ref', tag], { timeout: 60000 })
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    runs = ghRuns()
    const created = runs.find(run => !known.has(run.databaseId) && (run.headSha === sha || run.headBranch === tag))
    if (created) {
      log(`workflow run ${created.databaseId} created`)
      return created
    }
    await sleep(3000)
  }
  fail(`Workflow did not create a run for ${tag} within 90 seconds. Check: gh run list -R ${REPO} --workflow ${WORKFLOW}`)
}

async function waitForWorkflow(run) {
  const deadline = Date.now() + 20 * 60_000
  let lastState = ''
  while (Date.now() < deadline) {
    const result = runRaw('gh', [
      'run', 'view', String(run.databaseId), '-R', REPO,
      '--json', 'status,conclusion,jobs,url',
    ], { timeout: 30000 })
    const info = JSON.parse(result.stdout)
    const activeStep = (info.jobs ?? [])
      .flatMap(job => job.steps ?? [])
      .find(step => step.status === 'in_progress')?.name
    const state = `${info.status}${info.conclusion ? `/${info.conclusion}` : ''}${activeStep ? ` · ${activeStep}` : ''}`
    if (state !== lastState) log(`workflow: ${state}`)
    lastState = state
    if (info.status === 'completed') {
      if (info.conclusion !== 'success') {
        let detail = ''
        try {
          detail = runRaw('gh', ['run', 'view', String(run.databaseId), '-R', REPO, '--log-failed'], { timeout: 60000 }).stdout
        } catch {
          // The run URL is enough when failed logs cannot be read.
        }
        fail(`Workflow ${info.conclusion}: ${info.url}${detail ? `\n${tail(detail)}` : ''}`)
      }
      log(`workflow PASS: ${info.url}`)
      return info
    }
    await sleep(8000)
  }
  fail(`Workflow run ${run.databaseId} did not finish within 20 minutes.`)
}

async function publishViaWorkflow(version, waitMinutes) {
  const tag = `v${version}`
  const existing = await fetchVersion(version).catch(() => null)
  const tags = await fetchDistTags().catch(() => null)
  if (existing && tags?.latest === version) {
    log(`npm ${version} already live; skipping workflow`)
    await verifyTarball(existing, version)
    await verifyRegistryReadme()
    return { workflowUrl: null, releaseUrl: await verifyGithubRelease(version) }
  }

  const sha = commitOf(tag)
  const run = await findOrTriggerRun(sha, tag)
  const completed = await waitForWorkflow(run)
  const meta = await waitForRegistry(version, waitMinutes)
  await verifyTarball(meta, version)
  await verifyRegistryReadme()
  return { workflowUrl: completed.url, releaseUrl: await verifyGithubRelease(version) }
}

function dshHome() {
  return resolve(process.env.DSH_HOME || join(homedir(), '.dsh'))
}

async function startDshWeb(profile) {
  const spec = commandSpec('dsh', ['--profile', profile, '--no-open', '--port', '0'])
  const child = spawn(spec.executable, spec.args, {
    cwd: ROOT,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let stdout = ''
  let stderr = ''
  let settled = false
  return await new Promise((resolveServer, rejectServer) => {
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      stopTree(child)
      rejectServer(new Error(`DSH web did not print its URL in time.\n${tail(stderr || stdout)}`))
    }, 60000)
    const inspectOutput = () => {
      if (settled) return
      const match = /dsh web: (http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+))/.exec(stdout)
      if (!match) return
      settled = true
      clearTimeout(timer)
      resolveServer({
        child,
        base: `http://127.0.0.1:${match[2]}`,
        token: match[3],
        origin: match[1],
      })
    }
    child.stdout.on('data', chunk => { stdout += chunk.toString(); inspectOutput() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', error => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectServer(new Error(`Could not start dsh web: ${error.message}`))
    })
    child.on('exit', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectServer(new Error(`DSH web exited with ${code} before printing its URL.\n${tail(stderr || stdout)}`))
    })
  })
}

function stopTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  if (isWindows) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  } else {
    child.kill('SIGTERM')
  }
}

async function stopDshWeb(child) {
  if (!child) return
  stopTree(child)
  await sleep(600)
}

async function runUiTests(profile, { full = true } = {}) {
  const label = full ? 'headless UI tests (web profile)' : 'clean-install toolbar test'
  log(`${label}...`)
  let server
  try {
    server = await startDshWeb(profile)
    const env = {
      ...process.env,
      DSH_WEB_TEST_BASE: server.base,
      DSH_WEB_TEST_TOKEN: server.token,
    }
    const args = full ? ['run', 'test:ui'] : ['test/headless-toolbar-test.mjs']
    const command = full ? 'npm' : process.execPath
    runRaw(command, args, { env, timeout: 12 * 60_000 })
    log(`${label} OK`)
  } catch (error) {
    log(`${label} FAILED`)
    const detail = failureDetail(error)
    throw new Error(`${label} failed: ${error.message}${detail === '' ? '' : `\n${detail}`}`)
  } finally {
    await stopDshWeb(server?.child)
  }
}

function runTests(quick) {
  runStep('package tests', 'npm', ['test'], { timeout: 180000 })
  if (quick) {
    log('quick mode: host and UI tests skipped')
    return
  }
  if (isWindows) {
    runStep('host smoke tests', 'cmd.exe', ['/d', '/s', '/c', 'test\\run-host-tests.cmd'], { timeout: 180000 })
    runStep('host AGENTS.md tests', 'cmd.exe', ['/d', '/s', '/c', 'test\\run-agents-tests.cmd'], { timeout: 180000 })
  } else {
    log('host .cmd tests skipped on non-Windows')
  }
  return runUiTests('web', { full: true })
}

async function cleanupProfile(profileDir, profile, home) {
  const profilesRoot = resolve(home, 'profiles')
  const target = resolve(profileDir)
  if (!target.startsWith(profilesRoot + sep) || basename(target) !== profile ||
      !profile.startsWith('tinychat-release-')) {
    fail(`Refusing to delete unexpected profile path: ${target}`)
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(target, { recursive: true, force: true })
      log('temporary profile removed')
      return
    } catch (error) {
      if (attempt === 4) throw new Error(`Could not remove temporary profile ${target}: ${error.message}`)
      await sleep(1000)
    }
  }
}

async function verifyCleanInstall(version) {
  const profile = `tinychat-release-${Date.now().toString(36)}`
  const home = dshHome()
  const profileDir = join(home, 'profiles', profile)
  let server
  log(`verifying npm install in temporary profile ${profile}...`)
  try {
    runRaw('dsh', ['--profile', profile, '--from-default-profile', 'web', '--dump-config'], { timeout: 180000 })
    runRaw('dsh', ['plugin', '--profile', profile, 'add', `${PACKAGE_NAME}@${version}`], { timeout: 300000 })
    const dump = runRaw('dsh', ['--profile', profile, '--dump-config'], { timeout: 180000 }).stdout
    const profilePkg = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
    const presetSource = readFileSync(join(profileDir, 'node_modules', PACKAGE_NAME, 'lib', 'preset.js'), 'utf8')
    if (!dump.includes('name: dsh-tinychat') ||
        !(profilePkg.dsh?.profile?.bundles ?? []).includes(PACKAGE_NAME) ||
        !presetSource.includes('dsh-tinychat/tool-registry')) {
      fail('Installed package did not compose the expected tinychat bundle, host row, and tool-registry row.')
    }
    log('clean profile composition OK')
    server = await startDshWeb(profile)
    const env = {
      ...process.env,
      DSH_WEB_TEST_BASE: server.base,
      DSH_WEB_TEST_TOKEN: server.token,
    }
    runRaw(process.execPath, ['test/headless-toolbar-test.mjs'], { env, timeout: 180000 })
    log('clean-install toolbar test OK')
  } finally {
    await stopDshWeb(server?.child)
    await cleanupProfile(profileDir, profile, home)
  }
}

async function cmdPublish(args) {
  const options = parseArgs(args)
  const dryRun = options['dry-run'] === true
  const resume = options.resume === true
  const quick = options.quick === true
  const skipInstall = options['skip-install'] === true
  const waitMinutes = Number(options['wait-minutes'] ?? 20)
  if (!Number.isFinite(waitMinutes) || waitMinutes <= 0) fail('--wait-minutes must be a positive number')

  const pkg = JSON.parse(readText('package.json'))
  const version = parseVersion(pkg.version).text
  const tag = `v${version}`
  ensureGitAndGh()

  if (dryRun) {
    if (!resume && tagExists(tag)) fail(`Tag ${tag} already exists. Bump the version with prepare before publishing.`)
    log(`version: ${PACKAGE_NAME}@${version}; tag: ${tag}`)
    log(`working tree: ${gitStatus() === '' ? 'clean' : 'has changes (would be committed)'}`)
    log(`would run: package tests${quick ? '' : ' + host tests + UI tests'}`)
    log(`would ${tagExists(tag) ? 'reuse' : 'create and push'} tag, run ${WORKFLOW}, wait for npm, ${skipInstall ? 'skip' : 'run'} clean-install check`)
    log(`would verify GitHub Release ${tag} with asset ${PACKAGE_NAME}-${version}.tgz`)
    return
  }

  if (resume) {
    if (gitStatus() !== '') fail('--resume requires a clean working tree.')
    if (!tagExists(tag)) fail(`--resume requires the local tag ${tag} to exist.`)
    if (commitOf(tag) !== runRaw('git', ['rev-parse', 'HEAD']).stdout.trim()) {
      fail(`--resume requires HEAD to be the commit tagged ${tag}.`)
    }
    if (runRaw('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).stdout.trim() === '') {
      runStep('push tag', 'git', ['push', 'origin', tag], { timeout: 120000 })
    }
    log(`resuming release ${tag}`)
  } else {
    if (tagExists(tag)) fail(`Tag ${tag} already exists. Bump the version with prepare before publishing.`)
    const already = await fetchVersion(version).catch(() => null)
    if (already) fail(`${PACKAGE_NAME}@${version} already exists on npm. Bump the version before publishing.`)

    await runTests(quick)

    runRaw('git', ['add', '-A'])
    const staged = runRaw('git', ['diff', '--cached', '--name-only']).stdout
      .trim().split(/\r?\n/).filter(Boolean)
    if (staged.length > 0) {
      runStep(`commit ${staged.length} files`, 'git', ['commit', '-m', `release: ${tag}`], { timeout: 120000 })
    } else {
      log('no working tree changes; existing HEAD will be tagged')
    }
    runStep(`create tag ${tag}`, 'git', ['tag', '-a', tag, '-m', `${PACKAGE_NAME} ${tag}`], { timeout: 30000 })
    runStep('push main', 'git', ['push', 'origin', 'main'], { timeout: 180000 })
    runStep('push tag', 'git', ['push', 'origin', tag], { timeout: 180000 })
  }

  const published = await publishViaWorkflow(version, waitMinutes)
  if (!skipInstall) await verifyCleanInstall(version)

  log(`RELEASE_OK ${PACKAGE_NAME}@${version}`)
  log(`npm: ${NPM_PAGE}/v/${version}`)
  log(`tag: ${tag}`)
  log(`release: ${published.releaseUrl}`)
  if (published.workflowUrl) log(`workflow: ${published.workflowUrl}`)
  if (skipInstall) log('clean-install check skipped')
}

async function cmdVerifyInstall(args) {
  const requested = args[0]
  const version = requested
    ? parseVersion(requested).text
    : parseVersion(JSON.parse(readText('package.json')).version).text
  await verifyCleanInstall(version)
  log(`VERIFY_INSTALL_OK ${PACKAGE_NAME}@${version}`)
}

async function cmdTest(args) {
  const options = parseArgs(args)
  await runTests(options.quick === true)
  log('TESTS_OK')
}

function usage() {
  return [
    'Usage:',
    '  node scripts/release.mjs prepare <patch|minor|major|x.y.z> --title "..." [--summary "..."] [--dry-run]',
    '  node scripts/release.mjs publish [--resume] [--quick] [--skip-install] [--dry-run] [--wait-minutes 20]',
    '  node scripts/release.mjs test [--quick]',
    '  node scripts/release.mjs verify-install [x.y.z]',
    '',
    'prepare updates version references, creates the history document, and prepends the dev log entry.',
    'publish runs tests, commits, tags, pushes, triggers publish.yml (npm + GitHub Release tarball), waits for npm, and verifies a clean install.',
    'test runs the same package/host/UI test suite without changing git or npm.',
    'verify-install runs only the temporary-profile npm install/browser check for a version.',
  ].join('\n')
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(`${usage()}\n`)
    return
  }
  if (command === 'prepare') return cmdPrepare(args)
  if (command === 'publish') return cmdPublish(args)
  if (command === 'test') return cmdTest(args)
  if (command === 'verify-install') return cmdVerifyInstall(args)
  fail(`Unknown command "${command}".\n${usage()}`)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    process.stderr.write(`[release] ERROR: ${sanitize(error?.message ?? String(error))}\n`)
    process.exitCode = 1
  })
}
