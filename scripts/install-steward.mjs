#!/usr/bin/env node
// 安装 dsh-steward 插件与 steward-report 技能到本机 DSH：
//   - 复制 plugins/dsh-steward -> <DSH_HOME>/plugins/dsh-steward
//   - 复制 skills/steward-report -> <DSH_HOME>/skills/steward-report
//   - 备份并修改 <DSH_HOME>/profiles/<profile>/package.json、pnpm-lock.yaml、node_modules 链接
//   - 停用 dsh-default-auto-approval（从 dependencies / bundles / node_modules 移除；原文件移入备份）
// 不重启 DSH、不删除用户文件；DSH 会热重载插件与技能（源项目实测无需重启），若下一轮未生效再重启。
// 用法：node scripts/install-steward.mjs [--dry-run] [--home <DSH_HOME>] [--profile desktop] [--keep-auto-approval]

import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginSrc = path.join(repoRoot, 'plugins', 'dsh-steward');
const skillSrc = path.join(repoRoot, 'skills', 'steward-report');
const OLD_PLUGIN = 'dsh-default-auto-approval';
const NEW_PLUGIN = 'dsh-steward';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--home') out.home = argv[++i];
    else if (a === '--profile') out.profile = argv[++i];
    else if (a === '--keep-auto-approval') out.keepAutoApproval = true;
    else throw new Error(`未知参数：${a}`);
  }
  return out;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node scripts/install-steward.mjs [--dry-run] [--home <DSH_HOME>] [--profile desktop] [--keep-auto-approval]');
    console.log('DSH_HOME 默认 ~/.dsh；profile 默认 desktop。--dry-run 只打印计划，不改文件。');
    return;
  }

  const home = path.resolve(args.home || process.env.DSH_HOME || path.join(homedir(), '.dsh'));
  const profileName = args.profile || 'desktop';
  const profileDir = path.join(home, 'profiles', profileName);
  const pkgFile = path.join(profileDir, 'package.json');
  const lockFile = path.join(profileDir, 'pnpm-lock.yaml');
  const nodeModules = path.join(profileDir, 'node_modules');
  const pluginDest = path.join(home, 'plugins', NEW_PLUGIN);
  const skillDest = path.join(home, 'skills', 'steward-report');
  const backupDir = path.join(home, 'backups', `steward-install-${stamp()}`);

  // ---- 校验 ----
  if (!existsSync(path.join(pluginSrc, 'index.js'))) throw new Error(`找不到插件源：${pluginSrc}`);
  if (!existsSync(path.join(skillSrc, 'SKILL.md'))) throw new Error(`找不到技能源：${skillSrc}`);
  if (!existsSync(pkgFile)) throw new Error(`找不到 profile 清单：${pkgFile}（用 --home / --profile 指定正确位置）`);

  const pkgRaw = readFileSync(pkgFile, 'utf8');
  let pkg;
  try {
    pkg = JSON.parse(pkgRaw);
  } catch (e) {
    throw new Error(`profile package.json 解析失败：${e.message}`);
  }
  pkg.dependencies = pkg.dependencies || {};
  pkg.dsh = pkg.dsh || {};
  pkg.dsh.profile = pkg.dsh.profile || {};
  const bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
  const linkSpec = 'link:' + pluginDest.replaceAll('\\', '/');
  const oldLinkExists = existsSync(path.join(nodeModules, OLD_PLUGIN));
  const newLinkExists = existsSync(path.join(nodeModules, NEW_PLUGIN));
  const disableOld = !args.keepAutoApproval && (OLD_PLUGIN in pkg.dependencies || bundles.includes(OLD_PLUGIN));

  console.log('== dsh-steward 安装计划 ==');
  console.log(`DSH_HOME      : ${home}`);
  console.log(`profile       : ${profileDir}`);
  console.log(`备份目录      : ${backupDir}`);
  console.log(`插件          : ${pluginSrc} -> ${pluginDest}`);
  console.log(`技能          : ${skillSrc} -> ${skillDest}`);
  console.log(`dependencies  : ${OLD_PLUGIN in pkg.dependencies ? `移除 ${OLD_PLUGIN}；` : ''}加入 ${NEW_PLUGIN} = ${linkSpec}`);
  console.log(`bundles       : ${disableOld ? `移除 ${OLD_PLUGIN}；` : ''}${bundles.includes(NEW_PLUGIN) ? '已包含' : '加入'} ${NEW_PLUGIN}`);
  console.log(`node_modules  : ${newLinkExists ? '已有 ' + NEW_PLUGIN + '（移入备份后重建）' : '新建 ' + NEW_PLUGIN + ' 链接'}${oldLinkExists && disableOld ? `；旧 ${OLD_PLUGIN} 链接移入备份` : ''}`);
  if (args.dryRun) {
    console.log('\n[dry-run] 未写入任何文件。');
    return;
  }

  // ---- 备份 ----
  mkdirSync(backupDir, { recursive: true });
  writeFileSync(path.join(backupDir, 'package.json'), pkgRaw, 'utf8');
  if (existsSync(lockFile)) writeFileSync(path.join(backupDir, 'pnpm-lock.yaml'), readFileSync(lockFile, 'utf8'), 'utf8');
  if (existsSync(pluginDest)) cpSync(pluginDest, path.join(backupDir, 'old-plugin'), { recursive: true, force: true });
  if (existsSync(skillDest)) cpSync(skillDest, path.join(backupDir, 'old-skill'), { recursive: true, force: true });

  // ---- 复制插件与技能 ----
  cpSync(pluginSrc, pluginDest, {
    recursive: true,
    force: true,
    filter: (src) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(src),
  });
  cpSync(skillSrc, skillDest, { recursive: true, force: true });

  // ---- 修改 package.json ----
  if (disableOld) delete pkg.dependencies[OLD_PLUGIN];
  pkg.dependencies[NEW_PLUGIN] = linkSpec;
  let nextBundles = bundles.filter((b) => b !== NEW_PLUGIN);
  if (disableOld) {
    const oldIdx = bundles.indexOf(OLD_PLUGIN);
    nextBundles = nextBundles.filter((b) => b !== OLD_PLUGIN);
    if (oldIdx >= 0) nextBundles.splice(Math.min(oldIdx, nextBundles.length), 0, NEW_PLUGIN);
    else nextBundles.push(NEW_PLUGIN);
  } else {
    nextBundles.push(NEW_PLUGIN);
  }
  pkg.dsh.profile.bundles = nextBundles;
  writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  // ---- 修改 pnpm-lock.yaml（仅替换 importer 里的链接条目）----
  let lockNote = '无 pnpm-lock.yaml，跳过';
  if (existsSync(lockFile)) {
    const lockRaw = readFileSync(lockFile, 'utf8');
    const eol = lockRaw.includes('\r\n') ? '\r\n' : '\n';
    const oldBlock = new RegExp(`^      ${OLD_PLUGIN}:\\r?\\n        specifier: .*\\r?\\n        version: .*\\r?\\n`, 'm');
    const newBlock = `      ${NEW_PLUGIN}:${eol}        specifier: ${linkSpec}${eol}        version: link:../../plugins/${NEW_PLUGIN}${eol}`;
    if (oldBlock.test(lockRaw)) {
      let next = lockRaw.replace(oldBlock, newBlock);
      if (disableOld) lockNote = `已把 ${OLD_PLUGIN} 条目替换为 ${NEW_PLUGIN}`;
      else {
        // 不停止旧插件：保留旧条目，只在 importer 的 dependencies 末尾追加新条目
        next = lockRaw.replace(oldBlock, (m) => m + newBlock);
        lockNote = `保留 ${OLD_PLUGIN}，追加 ${NEW_PLUGIN}`;
      }
      writeFileSync(lockFile, next, 'utf8');
    } else if (lockRaw.includes(`${NEW_PLUGIN}:`)) {
      lockNote = `已包含 ${NEW_PLUGIN}，未改动`;
    } else {
      lockNote = '未在 pnpm-lock.yaml 找到旧插件条目，未改动（若 pnpm 报锁文件不同步，请运行 pnpm install --lockfile-only 或手工补条目）';
    }
  }

  // ---- node_modules 链接 ----
  mkdirSync(nodeModules, { recursive: true });
  if (newLinkExists) renameSync(path.join(nodeModules, NEW_PLUGIN), path.join(backupDir, 'node_modules-dsh-steward-old'));
  if (oldLinkExists && disableOld) renameSync(path.join(nodeModules, OLD_PLUGIN), path.join(backupDir, `node_modules-${OLD_PLUGIN}`));
  symlinkSync(pluginDest, path.join(nodeModules, NEW_PLUGIN), process.platform === 'win32' ? 'junction' : 'dir');

  // ---- 自检 ----
  const check = JSON.parse(readFileSync(pkgFile, 'utf8'));
  const ok = existsSync(path.join(pluginDest, 'index.js'))
    && existsSync(path.join(skillDest, 'SKILL.md'))
    && check.dependencies[NEW_PLUGIN] === linkSpec
    && check.dsh.profile.bundles.includes(NEW_PLUGIN)
    && (!disableOld || (!(OLD_PLUGIN in check.dependencies) && !check.dsh.profile.bundles.includes(OLD_PLUGIN)))
    && existsSync(path.join(nodeModules, NEW_PLUGIN, 'index.js'));
  console.log('\n== 安装完成 ==');
  console.log(`备份          : ${backupDir}`);
  console.log(`pnpm-lock.yaml: ${lockNote}`);
  console.log(`静态自检      : ${ok ? '通过' : '未通过（请检查上面的路径与清单）'}`);
  console.log('\n生效方式：DSH 会热重载插件与技能，通常无需重启——根会话下一轮系统提示应出现「总览者守则」与账本快照，技能目录出现 steward-report（源项目实测）。');
  console.log('若下一轮仍看不到守则，再重启 DSH 并新开会话。本安装脚本不重启 DSH、不删除用户文件。');
  if (!ok) process.exitCode = 1;
}

try {
  main();
} catch (err) {
  console.error('安装失败：' + (err && err.message ? err.message : String(err)));
  process.exitCode = 1;
}
