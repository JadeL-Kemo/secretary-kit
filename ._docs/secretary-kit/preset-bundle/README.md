# dsh-secretary-suite：DSH 角色预设包

这是一个声明式 DSH bundle（没有构建步骤、没有运行时代码），把 secretary-kit 的 6 个角色变成可选预设，并让新会话默认以「负责人兼秘书」开场。

> 依赖 DeepSeek Harness 的 `@deepseek-ai/dsh-agent-preset`、`@deepseek-ai/dsh-tool-subagent` 与 `@deepseek-ai/dsh-agent-preset-registry`。本包在 DSH 桌面版（Windows，2026-12-23）上开发；其他版本请先核对内置预设字段是否兼容。

## 包含什么

| 预设 id | 名称 | 派工默认值 | 说明 |
| --- | --- | --- | --- |
| `secretary` | 负责人兼秘书 | 派 `project-manager` | 面向用户的唯一前台；可派 PM、主程、程序员、验证员、设备执行。不亲自写生产代码或改设备。 |
| `project-manager` | 项目经理 | 派 `tech-lead` | 把意图拆成计划、任务卡、验收矩阵；不直接派程序员。 |
| `tech-lead` | 主程 | 派 `programmer` | 技术方案、模块拆分、写入边界、评审集成；可派 1–3 个程序员。 |
| `programmer` | 程序员 | 不派工 | 在任务卡声明的写入范围内实现与自测；不派子代理。 |
| `verifier` | 验证员 | 不派工 | 非作者独立复核；**关闭了文件写入/编辑/补丁工具**，仍保留只读 Shell/PowerShell 用于取证，身份规则要求只读。 |
| `device-operator` | 设备/生产环境执行 | 不派工 | 只在用户明确授权、任务卡附授权范围时执行设备或生产变更；当前没有授权就不启动。 |

角色人格写在 `cordis.patch.yml` 的 `persona.prefix` 里；每个角色只读项目根 `AGENTS.md`、自己的角色卡与状态卡，不读其他角色全文。派工与人数纪律见 [`../dispatch-guide.md`](../dispatch-guide.md)。

## 安装

### 1. 生成安装目录

在仓库根运行：

```powershell
node scripts/install-presets.mjs --skills-dir "<DSH 安装目录>\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-agent-preset\skills"
```

- 不传 `--skills-dir` 时脚本会尝试常见安装位置；找不到会列出尝试过的路径并退出。
- 普通 Node 无法读取 `.asar` 内部，脚本因此只校验 `app.asar` 归档是否存在（DSH 运行时由 Electron 读取归档内的技能目录）；如果你的安装目录不是标准位置，请显式传 `--skills-dir`。
- 不传 `--dest` 时写入 `~/.dsh/plugins/dsh-secretary-suite`（Windows 为 `C:\Users\<你>\.dsh\plugins\dsh-secretary-suite`）。
- 目标目录已存在且非空时，脚本会中止；确认要覆盖同名文件时再加 `--force`（不会删除其他文件）。
- 脚本把 `cordis.patch.yml` 里 7 处 `__DSH_SKILLS_DIR__` 换成该技能目录（为什么需要：预设里的 `skill-filesystem` 需要绝对路径才能读到 DSH 自带技能）。
- 脚本不修改 profile，也不安装任何东西；它只生成一个可安装的目录。

### 2. 安装 bundle

在 DSH 中调用 `plugin_manager`：

```json
{ "action": "install_bundle", "target": "<上一步生成的绝对目录>" }
```

`target` 必须是绝对路径。安装会把这个 bundle 以 `link:` 方式加入 profile 的 `package.json` 依赖并记入 `cordis.patch.yml`；若你所在环境的 `plugin_manager` 需要审批，按提示确认。

> 安装前请确认你了解插件会执行代码。本包本身是纯声明 YAML，但 DSH 的安装机制是通用插件安装器。

### 3. 把默认新会话切到秘书

找到当前 profile 的 patch 文件（桌面版通常在 `~/.dsh/profiles/desktop/cordis.patch.yml`），先备份，再定位 `agent-preset-registry` 一段，把 `default` 与 `selectedDefault` 都改成 `secretary`：

```yaml
- id: agent-preset-registry
  name: "@deepseek-ai/dsh-agent-preset-registry"
  config:
    default: secretary
    selectedDefault: secretary
```

这一步没有自动化脚本：不同 DSH 版本的 profile 结构可能不同，直接改配置文件前必须先备份。改完后重新加载窗口或重启 DSH。

### 4. 在新会话验证

**必须新开一个会话**（旧会话不会自动切换预设）。预期：

1. 秘书开场能说出自己是「负责人兼秘书」，并读项目根 `AGENTS.md`、自己的角色卡、三张状态卡。
2. 让秘书做一个小任务并派一个 `verifier` 或 `programmer`：检查子代理调用参数里出现 `agent_preset`，子代理身份与任务卡一致。
3. 检查 `verifier` 没有文件写入/Shell 工具，让它尝试读文件而不是改文件。
4. 如需彻底重开会话，确认默认已不再是 `standard`。

## 已验证与未验证

- **已验证（源项目装机版，DSH 桌面版，Windows，2026-12-23）**：静态配置加载通过；新开会话默认是 secretary；团队任务板工具可用。本仓库公开版的 6 个预设声明额外做了 YAML 结构解析检查。
- **未端到端验证**：真实通过 `subagent` + `agent_preset` 派工到每个角色预设、验证员只读边界是否在所有工具路径上生效、技能在子代理中的自动加载。正式使用前请按上面第 4 步先做小演练。
- 公开版由装机版脱敏而来，发布前仅做静态检查与生成脚本试跑；未在全新机器重装。若你的 DSH 版本里没有 `tool-subagent` / `agent-preset-registry` 行为差异，本包需要按该版本内置预设字段调整。

## 卸载 / 恢复

1. 把 `agent-preset-registry` 的 `default` 与 `selectedDefault` 改回 `standard`（或你原来的值），保存并重启 DSH。
2. 在 DSH 中调用 `plugin_manager` 的 `remove_bundle`，或在 profile 中移除 `dsh-secretary-suite` 依赖；也可以直接使用 profile 备份恢复 `package.json` 与 `cordis.patch.yml`。
3. 确认新会话回到默认预设后，再删除 `~/.dsh/plugins/dsh-secretary-suite` 与备份（由你自行决定）。

## 设计说明

- **不改 `standard`**：本包只 `insert` 六个新预设，不覆盖内置预设；默认值通过 `agent-preset-registry` 体现。
- **子代理怎么带角色**：`tool-subagent` 的 `allowedAgentPresets` / `agentPreset` 让秘书、PM、主程在调用 `subagent` 时显式选择 `agent_preset`；下级再按自己预设的允许列表派工。`start` 层（秘书）默认 `project-manager`，需要专家时可直接传具体角色。
- **层级**：每个预设里的 `tool-subagent` 已写 `maxDepth: 4`；宿主 profile 若另有 `subagent` / `agent-team` 的 `maxDepth`、`maxActiveSubagents` 配置，也请确认允许四层链与团队并发（源项目设为 `maxDepth: 4`、`maxActiveSubagents: 16`）。若新会话中发现子代理无法再派下级，先查这里。秘书的系统提示要求默认同时活跃队友 2–4 人、典型上限 6 人，超过要分阶段说明理由。
- **人格而非硬沙箱**：所有预设都有 Shell 能力；`verifier` 只是关掉了 fs 写工具。边界靠任务卡、单写者、用户授权与审查约束，不能把预设当权限沙箱。
- **为什么不用 YAML 锚点**：各预设完整重复插件列表，便于升级 DSH 时逐个替换，也避免自定义 anchor 带来的兼容问题。

## 文件

- `cordis.patch.yml`：6 个预设声明、persona、工具/团队配置；`__DSH_SKILLS_DIR__` 是待替换占位符（仓库源文件里就是这个占位符，不应直接安装未替换的源文件）。
- `package.json`：bundle 元信息与入口。
