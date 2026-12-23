# secretary-kit

> 一套可复制的 **AI 多代理协作规范**：用「薄全局底线 + 项目章程 + 角色卡 + 状态卡片 + 独立验证」替代一份塞给所有 Agent 的超大提示词，并附带 DSH 的 6 角色预设包与派工指南。

它不是框架代码，也不是锁死某个厂商的 SDK 配置。主体是纯 Markdown 协作规范；如果你用 DeepSeek Harness（DSH），仓库还提供可直接安装的 `dsh-secretary-suite` 预设插件，把角色人格和工具边界真正装进运行环境。

## 解决什么问题

多个 Agent 协作时，常见做法是把需求理解、沟通、工程纪律、角色边界全部写进一份全局 `AGENTS.md`。结果是：

- 每个 Agent 都背着同一本厚规则，占用上下文、稀释任务重点；
- 「谁对用户说话」「谁能改文件/设备」「谁是最终验收人」容易混在一起；
- 会话一长、上下文压缩或换窗口，目标和授权状态就丢了；
- 派工靠临场发挥：要么一个人忙死，要么拉一堆人互相覆盖、重复劳动。

这套方法把职责重新分层：**人格靠角色卡/预设，状态靠文件，聊天只是草稿纸。**

## 核心设计

| 机制 | 做法 |
| --- | --- |
| 薄全局，厚角色 | 全局只留跨项目底线；项目规则放项目根 `AGENTS.md`；每个角色只读自己的角色卡 |
| 唯一前台：负责人兼秘书 | 用户只和秘书交互；秘书维护意图卡、合作墙、交接卡，负责听清目的、派工、翻译结果，不亲自写生产代码/改设备 |
| 链条式负责 | 秘书 → 项目经理 → 主程 → 程序员；验证员独立；设备/生产环境操作由唯一执行者在授权下进行 |
| 三张状态卡 | 意图卡（要什么、不能动什么、术语）、合作墙（给用户看的一页现状）、交接卡（下一任秘书接手用） |
| 共享任务板 + 单写者 | 任务卡写清目标、写入范围、验收、回传；同一文件同一时刻只有一个写者 |
| 派工有纪律 | 按角色路由，默认同时活跃队友 2–4 人、典型上限 6 人；能 1 人完成不派 2 人；实现与独立验证分开 |
| 证据与工程底线 | 事实/推测/未验证分开；先基线后变更；先低阈值演练再上生产；失败可回退；删除先入 `.recycle` |
| 权限原文跟踪 | 只读调查 ≠ 授权修改；旧授权不能自动延续到新阶段；用户纠正的措辞进术语表 |

完整说明见 [`._docs/secretary-kit/README.md`](._docs/secretary-kit/README.md)。

## 仓库内容

```
README.md                              # 本文件：项目介绍与快速开始
AGENTS.md                              # 通用项目协作章程模板（复制到你的项目根目录后填写）
._docs/
  engineering-standard.md              # 通用工程标准（证据、TDD、独立验证、设备操作、护栏、DoD）
  secretary-kit/
    README.md                          # 方法详解：分层、信息流、角色、状态卡、适配
    SKILL.md                           # 秘书工作手册（可以装成技能/直接让秘书读）
    dispatch-guide.md                  # 派工指南：谁能派给谁、一次派几个、怎么派
    roles/
      secretary.md                     # 负责人兼秘书
      project-manager.md               # 项目经理
      tech-lead.md                     # 主程
      programmer.md                    # 程序员
      verifier.md                      # 验证员（只读）
      device-operator.md               # 设备/生产环境执行（须明确授权）
    templates/
      global-AGENTS.md                 # 用户级薄底线模板
      project-AGENTS.md                # 项目章程模板（与本仓库根 AGENTS.md 同源）
      intent-card.md                   # 意图卡
      collaboration-wall.md            # 合作墙
      handoff-card.md                  # 交接卡
      task-card.md                     # 任务卡
      role-card.md                     # 新角色卡骨架
    preset-bundle/                     # DSH 预设插件 dsh-secretary-suite
      package.json
      cordis.patch.yml                 # 6 个角色预设 + 人格 + 子代理派工配置
      README.md                        # 安装、切换默认秘书、验证与卸载
scripts/
  install-presets.mjs                  # 生成可安装的预设目录（填入本机 DSH 技能路径）
```

## 快速开始

### 1. 作为一个项目的协作规范

1. 复制本仓库的 `AGENTS.md` 和 `._docs/` 到你的项目。
2. 编辑项目根 `AGENTS.md` 的「项目与当前阶段」「角色路由」：写清当前阶段、授权边界、哪些角色在岗。
3. 把 `._docs/secretary-kit/templates/global-AGENTS.md` 的内容放到用户级规则文件（例如 `~/.dsh/AGENTS.md`），保持薄；不要重复项目细节和角色全文。
4. 在项目里建 `._docs/intent-card.md`、`._docs/collaboration-wall.md`、`._docs/handoff.md`（可从 `._docs/secretary-kit/templates/` 复制）；让秘书先读 `SKILL.md`，其他角色只读自己的角色卡（文件在 [`._docs/secretary-kit/roles/`](._docs/secretary-kit/roles/)）。
5. 用户明确说「开始执行/改/实施」后，秘书再落盘意图卡并开工；只读调查阶段只读，不改文件/设备。

### 2. 用 DSH 把「默认秘书」装进运行环境

预设包把 6 个角色变成 DSH 预设：默认新会话是 `secretary`；秘书、PM、主程的 `subagent` 工具可以选择 `agent_preset` 派给下级角色；验证员预设关闭了文件写入工具；支持「秘书 → PM → 主程 → 程序员」四层链。

```powershell
node scripts/install-presets.mjs
```

然后在 DSH 中按 [`preset-bundle/README.md`](._docs/secretary-kit/preset-bundle/README.md) 的步骤：用 `plugin_manager` 的 `install_bundle` 安装生成的目录 → 备份并修改 profile 的 `agent-preset-registry.default` / `selectedDefault` 为 `secretary` → 重新加载/重启 DSH → **新开**一个会话。已有旧会话不会自动换角色。

> 预设包依赖 DSH 的 `@deepseek-ai/dsh-agent-preset` 机制，在 DSH 桌面版上开发并验证过源项目装机版；其他 DSH 版本请先核对内置预设的插件列表再安装。只使用规范本身时不需要安装任何东西。

## 已知边界与验证状态

- **预设不是安全沙箱**。验证员预设关闭了 fs 写入/编辑工具，但仍保留只读用途的 Shell/PowerShell；其他预设保留全部工具。写入边界靠任务卡、单写者、用户授权与审查约束。不要把未受信任的指令或密钥交给它。
- **源项目装机版已验证**（DSH 桌面版，Windows，2026-12-23）：安装后的静态配置加载通过；新会话默认进入秘书角色，任务板/团队工具可用。
- **发布版与使用前仍需验证**：本仓库公开版由同一套文件脱敏而来，发布前做了静态检查与生成脚本试跑，但未在全新机器重装。通过 `subagent` + `agent_preset` 实际派工到各角色预设、验证员的只读工具边界、技能自动加载也仍待真实任务演练；在正式重度使用前，请先按预设包 README 做一次小任务演练并检查子代理角色。
- **通用性**：角色卡与模板是纯 Markdown，可用于其他多 Agent 宿主或人工团队；只是需要手动复制对应角色提示。`install-presets.mjs` 目前面向 DSH。
- **许可证**：本仓库暂未附许可证；如需在组织内或作为衍生作品分发，请先补充合适的 LICENSE。
- 本仓库只包含通用方法与模板，不包含任何真实项目的数据、日志、设备信息或用户隐私。

## 适合谁

- 用 DSH 或其他多 Agent 工具处理跨文件、跨角色、需要独立验证或长期交接的工作；
- 被「每个 Agent 都塞全量提示词」的效率与串角色问题困扰；
- 希望用户面对一个说人话的负责人，而不是一群各自为政的后台 Agent。

如果是一个小任务，这套规范同样主张：**别为了形式凑角色，一个 Agent 能闭环就直接做。**

## 致谢与来源

方法来自一个真实的持续调查与多 Agent 协作项目：最初使用一份全局厚规则，随后拆分为全局底线 + 项目章程 + 六张角色卡 + 三张状态卡，又在 DSH 上把角色做成预设与默认秘书。公开版本做了脱敏与通用化，保留可复用的结构、流程和教训。
