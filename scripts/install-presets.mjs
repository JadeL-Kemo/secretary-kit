#!/usr/bin/env node
// 生成一个可直接安装的 dsh-secretary-suite 插件目录。
// 用法：
//   node scripts/install-presets.mjs
//   node scripts/install-presets.mjs --skills-dir "<DSH 技能目录绝对路径>" --dest "<目标目录>" --force
// 只写入目标目录，不修改 DSH profile；把默认会话切到秘书的步骤见 preset-bundle/README.md。

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundleSrc = path.join(repoRoot, '._docs', 'secretary-kit', 'preset-bundle');
const PLACEHOLDER = '__DSH_SKILLS_DIR__';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--skills-dir') out.skillsDir = argv[++i];
    else if (a === '--dest') out.dest = argv[++i];
    else if (a === '--force') out.force = true;
    else throw new Error(`未知参数：${a}`);
  }
  return out;
}

function candidateSkillDirs() {
  const candidates = [];
  if (process.env.DSH_SKILLS_DIR) candidates.push(process.env.DSH_SKILLS_DIR);
  // 运行时若设置了 DSH_INSTALL_DIR，它通常指向 .../resources/app.asar/dsh/node_modules/@deepseek-ai/dsh
  if (process.env.DSH_INSTALL_DIR) {
    candidates.push(path.resolve(process.env.DSH_INSTALL_DIR, '..', 'dsh-agent-preset', 'skills'));
  }
  const tail = path.join('resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills');
  const roots = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.LOCALAPPDATA,
  ].filter(Boolean);
  for (const root of roots) candidates.push(path.join(root, 'DeepSeek Harness', tail));
  candidates.push(
    `/Applications/DeepSeek Harness.app/Contents/${tail}`,
    path.join(homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', tail),
    `/opt/DeepSeek Harness/${tail}`,
    `/opt/deepseek-harness/${tail}`,
    `/usr/lib/deepseek-harness/${tail}`,
    path.join(homedir(), '.local', 'share', 'DeepSeek Harness', tail),
  );
  return [...new Set(candidates.map((p) => path.resolve(p)))];
}

// 普通 Node 看不到 .asar 内部；DSH 运行时（Electron）能读。
// 因此对形如 <archive>.asar/.../dsh-agent-preset/skills 的路径，只要 asar 文件本体存在就接受。
function isValidSkillsDir(p) {
  if (existsSync(p) && statSync(p).isDirectory()) return true;
  const m = /^(.*?\.asar)([\\/].*)?$/i.exec(p);
  if (!m) return false;
  try {
    return existsSync(m[1]) && statSync(m[1]).isFile()
      && /[\\/]dsh-agent-preset[\\/]skills(?:[\\/]|$)/i.test(m[2] || '');
  } catch {
    return false;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node scripts/install-presets.mjs [--skills-dir <绝对路径>] [--dest <插件目录>] [--force]');
    console.log('不传 --dest 时默认写入 ~/.dsh/plugins/dsh-secretary-suite。');
    console.log('目标目录已存在且非空时需要 --force（只覆盖同名文件，不会删除目录中的其他文件）。');
    return;
  }

  const srcPatch = path.join(bundleSrc, 'cordis.patch.yml');
  if (!existsSync(srcPatch)) throw new Error(`找不到预设源文件：${srcPatch}`);

  let skillsDir = args.skillsDir;
  if (skillsDir) {
    skillsDir = path.resolve(skillsDir);
    if (!isValidSkillsDir(skillsDir)) {
      throw new Error(`--skills-dir 不是可用的 DSH 技能目录：${skillsDir}`);
    }
  } else {
    const found = candidateSkillDirs().find(isValidSkillsDir);
    if (!found) {
      console.error('没有自动找到 DSH 技能目录。请手动指定 --skills-dir（或设置环境变量 DSH_SKILLS_DIR）。');
      console.error('它通常是 DSH 安装目录下的：resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills');
      console.error('已尝试：');
      for (const c of candidateSkillDirs()) console.error('  - ' + c);
      process.exitCode = 1;
      return;
    }
    skillsDir = found;
  }

  const dest = path.resolve(args.dest || path.join(homedir(), '.dsh', 'plugins', 'dsh-secretary-suite'));
  if (existsSync(dest) && readdirSync(dest).length > 0 && !args.force) {
    console.error(`目标目录已存在且非空：${dest}`);
    console.error('为免覆盖你已有的文件，安装已中止。请换一个空目录，或确认后加 --force（只覆盖同名文件，不删除其他文件）。');
    process.exitCode = 1;
    return;
  }
  mkdirSync(dest, { recursive: true });

  cpSync(bundleSrc, dest, { recursive: true, force: true });
  const destPatch = path.join(dest, 'cordis.patch.yml');
  let yaml = readFileSync(destPatch, 'utf8');
  const count = yaml.split(PLACEHOLDER).length - 1;
  yaml = yaml.split(PLACEHOLDER).join(skillsDir.replaceAll('\\', '/'));
  if (yaml.includes(PLACEHOLDER)) throw new Error('仍有未替换的技能目录占位符，安装中止。');
  writeFileSync(destPatch, yaml, 'utf8');

  console.log(`已生成预设插件目录：${dest}`);
  console.log(`已把 ${count} 处技能目录占位符替换为：${skillsDir}`);
  console.log('');
  console.log('下一步（详见 ._docs/secretary-kit/preset-bundle/README.md）：');
  console.log('1. 在 DSH 中调用 plugin_manager 的 install_bundle，target 填上面这个绝对路径。');
  console.log('2. 备份 profile 的 cordis.patch.yml，把 agent-preset-registry 的 default 与 selectedDefault 改为 secretary。');
  console.log('3. 重新加载/重启 DSH，并新开一个会话确认身份是负责人兼秘书。');
}

try {
  main();
} catch (err) {
  console.error('安装准备失败：' + (err && err.message ? err.message : String(err)));
  process.exitCode = 1;
}
