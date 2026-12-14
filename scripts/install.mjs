#!/usr/bin/env node
/**
 * 一键把 @saxonzeng/dsh-nav-tree 装进 / 移出本机 DSH profile。
 *
 *   node scripts/install.mjs                # 默认优先 profile "desktop"，否则取唯一的那个
 *   node scripts/install.mjs --profile x    # 指定 profile
 *   node scripts/install.mjs --all          # 装进全部 profile
 *   node scripts/install.mjs --copy         # 复制进 node_modules（而不是建链接）
 *   node scripts/install.mjs --dry-run      # 只打印计划，不落盘
 *   node scripts/install.mjs --uninstall    # 卸载（还原两处配置并删除链接）
 *   node scripts/install.mjs --dsh-home D:\\x\\.dsh
 *
 * 做法与本机既有手工安装一致（幂等）：
 *   1) profile/package.json 的 dependencies 写 "link:<仓库>/plugin"（--copy 时写 "file:"）
 *   2) 同文件 dsh.profile.bundles 追加包名
 *   3) profile/node_modules/@saxonzeng/dsh-nav-tree 建目录 junction/symlink 指向 plugin/
 *
 * 只增删本插件那两行，其余内容零改动；改写前留 package.json.nav-tree.bak 备份。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..')
const PLUGIN_DIR = path.join(REPO_ROOT, 'plugin')
const PKG_NAME = '@saxonzeng/dsh-nav-tree'
const PKG_SCOPE = '@saxonzeng'
const PKG_DIR_NAME = 'dsh-nav-tree'

const opts = {
  profile: undefined,
  dshHome: undefined,
  all: false,
  copy: false,
  dryRun: false,
  uninstall: false,
  help: false,
}

const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]
  if (arg === '--profile' || arg === '-p') { opts.profile = argv[++i] }
  else if (arg === '--dsh-home') { opts.dshHome = argv[++i] }
  else if (arg === '--all') { opts.all = true }
  else if (arg === '--copy') { opts.copy = true }
  else if (arg === '--dry-run') { opts.dryRun = true }
  else if (arg === '--uninstall') { opts.uninstall = true }
  else if (arg === '--help' || arg === '-h') { opts.help = true }
  else { console.error('未知参数：' + arg); opts.help = true }
}

function usage(code) {
  const lines = [
    '用法：node scripts/install.mjs [选项]',
    '',
    '  --profile <name>  装进指定 profile（默认优先 desktop，否则取唯一的那个）',
    '  --all             装进全部 profile',
    '  --copy            复制文件进 node_modules（默认建链接）',
    '  --dry-run         只打印计划，不落盘',
    '  --uninstall       卸载',
    '  --dsh-home <dir>  DSH 主目录（默认 ~/.dsh，或环境变量 DSH_HOME）',
  ]
  console.log(lines.join('\n'))
  process.exit(code)
}

if (opts.help) usage(0)

const toPosix = (p) => p.replace(/\\/g, '/')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')

function fail(message) {
  console.error('✗ ' + message)
  process.exit(1)
}

function resolveDshHome() {
  if (opts.dshHome) return path.resolve(opts.dshHome)
  if (process.env.DSH_HOME) return path.resolve(process.env.DSH_HOME)
  return path.join(os.homedir(), '.dsh')
}

/** 一个合格的 DSH profile = package.json 里有 dsh.profile.bundles 数组。 */
function discoverProfiles() {
  const root = path.join(resolveDshHome(), 'profiles')
  if (!fs.existsSync(root)) return { root, list: [] }
  const list = []
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name)
    const file = path.join(dir, 'package.json')
    if (!fs.existsSync(file)) continue
    let pkg
    try { pkg = readJson(file) } catch { continue }
    const bundles = pkg?.dsh?.profile?.bundles
    if (!Array.isArray(bundles)) continue
    list.push({ name, dir, file, pkg })
  }
  return { root, list }
}

function selectTargets(root, list) {
  if (opts.all) {
    if (list.length === 0) fail('在 ' + root + ' 下没有找到任何 DSH profile')
    return list
  }
  if (opts.profile) {
    const hit = list.find((p) => p.name === opts.profile)
    if (!hit) fail('profile 不存在：' + opts.profile + '（可用：' + list.map((p) => p.name).join(', ') + '）')
    return [hit]
  }
  const desktop = list.find((p) => p.name === 'desktop')
  if (desktop) return [desktop]
  if (list.length === 1) return list
  if (list.length === 0) {
    fail('在 ' + root + ' 下没有找到任何 DSH profile；用 --dsh-home 指定 DSH 主目录')
  }
  fail('有多个 profile（' + list.map((p) => p.name).join(', ') + '），请用 --profile <name> 或 --all 明确指定')
}

function linkDirFor(target) {
  return path.join(target.dir, 'node_modules', PKG_SCOPE, PKG_DIR_NAME)
}

function depSpec() {
  return (opts.copy ? 'file:' : 'link:') + toPosix(PLUGIN_DIR)
}

function makeLink(target) {
  const link = linkDirFor(target)
  fs.rmSync(link, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(link), { recursive: true })
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  fs.symlinkSync(PLUGIN_DIR, link, type)
}

function copyFiles(target) {
  const dest = linkDirFor(target)
  fs.rmSync(dest, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.cpSync(PLUGIN_DIR, dest, {
    recursive: true,
    filter: (src) => !src.endsWith('.bak') && !src.split(path.sep).includes('.backup'),
  })
}

function placeFiles(target) {
  try {
    if (opts.copy) copyFiles(target)
    else makeLink(target)
  } catch (error) {
    if (opts.copy) throw error
    console.error('  ! 建链接失败（' + error.code + '），改用 --copy 重跑即可：node scripts/install.mjs --copy')
    throw error
  }
}

function install(target) {
  const pkg = target.pkg
  const spec = depSpec()
  const before = JSON.stringify(pkg)

  pkg.dependencies ??= {}
  pkg.dependencies[PKG_NAME] = spec
  const bundles = pkg.dsh.profile.bundles
  if (!bundles.includes(PKG_NAME)) bundles.push(PKG_NAME)

  const changed = JSON.stringify(pkg) !== before
  console.log('profile ' + target.name + '  →  ' + target.file)
  if (changed) {
    console.log('  + dependencies.' + PKG_NAME + ' = ' + spec)
    console.log('  + dsh.profile.bundles += ' + PKG_NAME)
  } else {
    console.log('  = 两处配置已是目标值（幂等）')
  }

  if (opts.dryRun) {
    console.log('  (dry-run：未写 package.json、未动 node_modules)')
    return
  }

  if (changed) {
    const backup = target.file + '.nav-tree.bak'
    if (!fs.existsSync(backup)) fs.copyFileSync(target.file, backup)
    writeJson(target.file, pkg)
    console.log('  ~ 已写 package.json（备份：' + path.basename(backup) + '）')
  }
  placeFiles(target)
  console.log('  ~ node_modules/' + PKG_SCOPE + '/' + PKG_DIR_NAME + ' ' + (opts.copy ? '已复制' : '已链接') + ' → ' + PLUGIN_DIR)
}

function uninstall(target) {
  const pkg = target.pkg
  const before = JSON.stringify(pkg)
  let removedDep = false
  let removedBundle = false

  if (pkg.dependencies && PKG_NAME in pkg.dependencies) {
    delete pkg.dependencies[PKG_NAME]
    removedDep = true
  }
  const bundles = pkg.dsh.profile.bundles
  const index = bundles.indexOf(PKG_NAME)
  if (index >= 0) { bundles.splice(index, 1); removedBundle = true }

  console.log('profile ' + target.name + '  →  ' + target.file)
  if (removedDep) console.log('  - dependencies.' + PKG_NAME)
  if (removedBundle) console.log('  - dsh.profile.bundles 中的 ' + PKG_NAME)
  if (!removedDep && !removedBundle) console.log('  = 两处配置里本来就没有本插件')

  if (opts.dryRun) {
    console.log('  (dry-run：未写 package.json、未动 node_modules)')
    return
  }
  if (JSON.stringify(pkg) !== before) writeJson(target.file, pkg)
  fs.rmSync(linkDirFor(target), { recursive: true, force: true })
  console.log('  ~ 已删除 node_modules/' + PKG_SCOPE + '/' + PKG_DIR_NAME)
}

const pluginManifest = path.join(PLUGIN_DIR, 'package.json')
if (!fs.existsSync(pluginManifest)) fail('找不到插件包：' + pluginManifest)
if (readJson(pluginManifest).name !== PKG_NAME) fail(pluginManifest + ' 的 name 不是 ' + PKG_NAME)

const { root, list } = discoverProfiles()
const targets = selectTargets(root, list)
console.log((opts.uninstall ? '卸载 ' : '安装 ') + PKG_NAME + (opts.dryRun ? '（dry-run）' : ''))
console.log('DSH 主目录：' + resolveDshHome())

for (const target of targets) {
  if (opts.uninstall) uninstall(target)
  else install(target)
}

console.log('')
if (opts.uninstall) {
  console.log('下一步：完全退出并重新启动 DSH Desktop（刷新页面不够），原生左栏即恢复。')
} else {
  console.log('下一步：完全退出并重新启动 DSH Desktop —— 只按 Ctrl+R 刷新页面不够。')
  console.log('（装好之后改 plugin/client.js 不用重启，HMR 会即时生效；改 plugin/index.js 必须完全重启。）')
}
