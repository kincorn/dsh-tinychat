/**
 * Release checks for the npm package. These tests need no running DSH host or
 * browser: they validate the manifest, the runtime wiring, and the real file
 * list produced by `npm pack`.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const REQUIRED_PACKAGE_FILES = [
  'package.json',
  'LICENSE',
  'README.md',
  'cordis.patch.yml',
  'icon.svg',
  'locale/en.json',
  'locale/zh.json',
  'docs/DETAIL.en.md',
  'docs/DETAIL.md',
  'docs/screenshots/toolbar-dark.png',
  'docs/screenshots/toolbar-light.png',
  'lib/client.js',
  'lib/config.js',
  'lib/dsh-runtime.js',
  'lib/i18n.js',
  'lib/index.js',
  'lib/instructions.js',
  'lib/preset.js',
  'lib/prompt.js',
  'lib/state-store.js',
  'lib/tool-registry.js',
  'presets/personas.json',
  'screenshots.json',
]

function runNpm(args) {
  const npmCli = process.env.npm_execpath
  if (npmCli !== undefined && npmCli.endsWith('npm-cli.js')) {
    return execFileSync(process.execPath, [npmCli, ...args], { cwd: ROOT, encoding: 'utf8' })
  }
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  return execFileSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
}

function packedFileList() {
  const output = runNpm(['pack', '--dry-run', '--json', '--ignore-scripts'])
  const parsed = JSON.parse(output)
  assert.ok(Array.isArray(parsed) && parsed.length === 1, 'npm pack must describe one package')
  return parsed[0].files.map(entry => entry.path).sort()
}

test('manifest is ready for a public npm release', () => {
  assert.equal(pkg.name, 'dsh-tinychat')
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
  assert.notEqual(pkg.private, true)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.publishConfig?.registry, 'https://registry.npmjs.org/')
  assert.equal(pkg.publishConfig?.access, 'public')
  assert.equal(pkg.repository?.type, 'git')
  assert.equal(pkg.repository?.url, 'git+https://github.com/kincorn/dsh-tinychat.git')
  assert.equal(pkg.bugs?.url, 'https://github.com/kincorn/dsh-tinychat/issues')
  assert.equal(pkg.homepage, 'https://github.com/kincorn/dsh-tinychat#readme')
  assert.deepEqual(pkg.engines, { dsh: '>=0.3.0-rc.4 <0.5.0-0' })
  assert.equal(pkg.dependencies, undefined, 'runtime dependencies are not needed by the plugin')
  assert.equal(pkg.devDependencies?.['playwright-core'], '1.56.0')
  assert.match(pkg.scripts?.prepublishOnly ?? '', /npm test/)
})

test('exports and DSH bundle entry points exist', () => {
  for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
    if (subpath.includes('*')) continue
    assert.equal(typeof target, 'string', `export ${subpath} must be a string`)
    assert.ok(existsSync(resolve(ROOT, target)), `export ${subpath} points to a missing file: ${target}`)
  }

  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.ok(pkg.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(pkg.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.ok(pkg.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-settings'))
})

test('bundle patch and browser module use the published package name', () => {
  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /- id: tinychat\s+name: 'dsh-tinychat'/)
  assert.doesNotMatch(patch, /id: preset-tinychat/, 'the Host registers the preset so its card text follows the locale')
  assert.doesNotMatch(patch, /@local\//)
  const presetSource = readFileSync(join(ROOT, 'lib', 'preset.js'), 'utf8')
  assert.match(presetSource, /name: 'dsh-tinychat\/tool-registry'/)
  assert.doesNotMatch(presetSource, /@local\//)

  const client = readFileSync(join(ROOT, 'lib/client.js'), 'utf8')
  const version = client.match(/const PLUGIN_VERSION = '([^']+)'/)?.[1]
  assert.equal(version, pkg.version, 'client fallback version must match package.json')
  assert.match(client, /window\.__ModuleLoader__\.load\(\{\s+id: 'dsh-tinychat'/)
  assert.doesNotMatch(client, /@local\/dsh-tinychat/)
})

test('runtime modules only import built-ins or files shipped in the package', () => {
  const runtimeFiles = REQUIRED_PACKAGE_FILES.filter(file => file.startsWith('lib/'))
  for (const file of runtimeFiles) {
    const source = readFileSync(join(ROOT, file), 'utf8')
    for (const match of source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      const specifier = match[1]
      if (specifier.startsWith('node:')) continue
      assert.ok(specifier.startsWith('./'), `${file}: unexpected external runtime import ${specifier}`)
      const target = resolve(ROOT, dirname(file), specifier)
      assert.ok(existsSync(target), `${file}: relative import does not exist: ${specifier}`)
      assert.ok(
        REQUIRED_PACKAGE_FILES.includes(target.slice(ROOT.length + 1).replaceAll('\\', '/')),
        `${file}: imported module is not packed: ${specifier}`,
      )
    }
  }
})

test('localized display resources and detail documents are valid', () => {
  for (const locale of ['en', 'zh']) {
    const meta = JSON.parse(readFileSync(join(ROOT, 'locale', `${locale}.json`), 'utf8')).meta
    assert.equal(typeof meta?.title, 'string')
    assert.ok(meta.title.length > 0)
    assert.equal(typeof meta?.description, 'string')
    assert.ok(meta.description.length > 0)
    assert.ok(existsSync(join(ROOT, meta.detail)), `locale ${locale} detail document is missing`)
  }

  const icon = readFileSync(join(ROOT, 'icon.svg'), 'utf8')
  assert.match(icon, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.match(icon, /<\/svg>\s*$/)

  const shots = JSON.parse(readFileSync(join(ROOT, 'screenshots.json'), 'utf8'))
  assert.ok(Array.isArray(shots) && shots.length >= 1 && shots.length <= 8)
  for (const shot of shots) {
    assert.ok(existsSync(join(ROOT, shot)), `marketplace screenshot is missing: ${shot}`)
    assert.match(shot, /\.(?:png|jpe?g|webp)$/i)
  }
})

test('README links resolve and installation instructions are present', () => {
  for (const file of ['README.md', 'docs/README.zh.md']) {
    const source = readFileSync(join(ROOT, file), 'utf8')
    assert.match(source, /dsh-tinychat/, `${file} must name the npm package`)
    assert.match(source, /## Install(?:ation)?\b|## 安装/, `${file} must document installation`)
    for (const match of source.matchAll(/\]\(([^)]+)\)/g)) {
      const href = match[1].split('#')[0]
      if (href === '' || /^[a-z]+:/i.test(href)) continue
      assert.ok(existsSync(resolve(dirname(join(ROOT, file)), href)), `${file}: broken relative link ${href}`)
    }
  }
})

test('npm pack contains the published runtime, docs, and no development files', () => {
  const files = packedFileList()
  for (const required of REQUIRED_PACKAGE_FILES) {
    assert.ok(files.includes(required), `npm package is missing ${required}`)
  }
  const readmes = files.filter(file => /^README(?:\..+)?$/i.test(file))
  assert.deepEqual(readmes, ['README.md'], 'npm tarball must ship only canonical README.md for registry readme extraction')
  for (const file of files) {
    assert.ok(!file.startsWith('test/'), `test file leaked into package: ${file}`)
    assert.ok(!file.startsWith('doc/'), `development history leaked into package: ${file}`)
    assert.ok(!file.startsWith('node_modules/'), `node_modules leaked into package: ${file}`)
    assert.notEqual(file, 'AGENTS.md')
    assert.notEqual(file, 'pnpm-lock.yaml')
  }
})
