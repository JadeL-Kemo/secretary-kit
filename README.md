# secretary-kit

> 一套可复制的 **AI 多代理协作规范**：用「薄全局底线 + 项目章程 + 角色卡 + 状态卡片 + 独立验证」替代一份塞给所有 Agent 的超大提示词，并附带 DSH 的 6 角色预设包与派工指南。

它不是框架代码，也不是锁死某个厂商的 SDK 配置。主体是纯 Markdown 协作规范；如果你用 DeepSeek Harness（DSH），仓库还提供可直接安装的 `dsh-secretary-suite` 预设插件（角色人格与派工）和 `dsh-steward` 插件（总览者独占系统提示 + 授权账本快照 + 根会话工具最小化 + 写入锁定与只读闸门），把角色与授权边界真正装进运行环境。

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
| 总览者护栏（DSH 插件 `dsh-steward`） | 根会话的系统提示由总览者守则独占（`complete` section），每轮嵌入 `._docs/authorization-ledger.md` 生效授权快照；根会话只保留只读检索、派工、任务板与报告/草稿写入工具，写工具越出 `._docs/`、`._temp/` 直接拒绝，其余非只读调用先询问、未知工具失败关闭；报告标准摘要内置守则 |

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
      authorization-ledger.md        # 授权账本模板（当前生效授权的唯一事实源）
    preset-bundle/                     # DSH 预设插件 dsh-secretary-suite
      package.json
      cordis.patch.yml                 # 6 个角色预设 + 人格 + 子代理派工配置
      README.md                        # 安装、切换默认秘书、验证与卸载
skills/
  steward-report/
    SKILL.md                           # 负责人/秘书的报告标准（结论先行、证据分级、四类模板、自检与反模式）
plugins/
  dsh-steward/                         # DSH 插件：系统提示独占 + 授权账本快照 + 根会话工具最小化 + 写入锁定/只读闸门
    package.json
    cordis.patch.yml
    index.js                           # 独占守则、每轮重读账本、根会话 tools.restrict 白名单、写入越界 deny、其余 ask、强制 ask
    lib/classify.js                    # 工具/命令只读分类器（._docs/._temp 草稿白名单）
    lib/prompt.js                      # 总览者守则、账本快照读取、根会话判定
    test/                              # node --test 用例（24 个）
scripts/
  install-presets.mjs                  # 生成可安装的预设目录（填入本机 DSH 技能路径）
  install-steward.mjs                  # 安装 dsh-steward 插件与 steward-report 技能，备份并改 desktop profile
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

### 3. 给 DSH 装总览者护栏：`dsh-steward` + `steward-report`

预设解决「你是谁」，`dsh-steward` 解决「长对话里别忘了授权边界、别从总览者滑成无人看守的执行器」，也解决「就算记得，系统提示与工具列表仍把根会话往执行者方向推」：

- **系统提示独占**：给**根会话**（非子代理）注册 `complete: true` 的 `steward:charter` 段，DSH 装配后只保留这一段——总览者守则（含报告标准摘要）、身份与授权账本快照；harness 机件说明、工具指南、技能目录与其他插件的 system 段不再叠加。`complete` 段只注册在根会话作用域，不影响子代理。
- **每轮重读授权账本**：从 `._docs/authorization-ledger.md` 读取当前生效授权快照；改了账本下一轮即刷新。
- **根会话工具最小化**：用 `tools.restrict({ allow })` 把根会话继承的工具限定为只读检索、上下文整理、会话检索、派工/任务板与报告写入；shell、桌面控制、插件管理、workflow、计划任务、`skill` 等执行类工具从根会话隐藏。子代理不限制，仍是执行的手。
- **写入锁定**：`write` / `edit` / `apply_patch` 只允许落在 `._docs/`、`._temp/`，越界直接 `deny`（不再转审批）；`decompress({toFile})` 同理。其余非只读工具走只读分类：只读调查放行，未知/非只读转询问用户（失败关闭）。
- **根会话审批策略抬到 `ask`**，避免 `never` / Full access 让闸门的询问弹不出来；`auto-review` 的自动放行遇下游询问会原样返回，不会绕过。
- 报告标准同时装成 `steward-report` 技能；根会话不再开放 `skill` 工具，其摘要已内置守则，完整模板仍可给人看或其他角色用。

```powershell
node scripts/install-steward.mjs --dry-run   # 先看计划
node scripts/install-steward.mjs             # 复制插件/技能、备份 profile、停用 dsh-default-auto-approval
```

脚本会备份 `package.json`、`pnpm-lock.yaml` 与旧 `node_modules` 链接到 `<DSH_HOME>/backups/steward-install-<时间>`，再从 profile 的 dependencies / bundles 移除旧自动放行插件 `dsh-default-auto-approval`、加入 `dsh-steward`。详细配置、放行/拦截口径与回退方式见 [`plugins/dsh-steward/README.md`](plugins/dsh-steward/README.md)。

## 已知边界与验证状态

- **预设不是安全沙箱**。验证员预设关闭了 fs 写入/编辑工具，但仍保留只读用途的 Shell/PowerShell；其他预设保留全部工具。写入边界靠任务卡、单写者、用户授权与审查约束。不要把未受信任的指令或密钥交给它。
- **`dsh-steward` 是护栏，不是安全沙箱**。根会话不再直接持有 shell、桌面、插件管理或仓库写入工具，但它可以派子代理——子代理按各自预设/审批运行，能做什么取决于任务卡、预设与审批；这是有意设计（总览者判断与派工，执行者动手）。路径判断基于 `path.resolve` 目录前缀，符号链接/硬链接/挂载点无法完全防御；`complete` 只覆盖 system prompt section，不删除以 user 消息注入的技能目录、上下文提醒，也不裁剪历史对话。`._docs/`、`._temp/` 内脚本或文本按草稿信任，不要放入不受信任的内容。
- **`dsh-steward` 验证状态**（源项目装机版，2026-12-24）：24 个单测全部通过（工具分类、路径越界/符号链接、`apply_patch` 多路径、守则/账本快照刷新、根会话 `complete` 段与作用域保护、工具白名单与 deny 回退、越界写入 `deny`、子代理直通、`forceAsk` 与 `auto-review` 组合、分类器异常失败关闭、`inject` 契约）。早期 A1 版本在本机实测过：**未重启 DSH**，根会话下一轮出现总览者守则与账本快照，技能目录出现 `steward-report`；`Set-Content` 写文件先触发 `approval/asked`，`allowed-once` 后才写入。A2 版本（`complete` 独占 + 工具最小化 + 写入锁定）的装机热重载观测记录在源项目交付报告与授权账本。未验证：其他 DSH 版本、非 Windows、多 profile 环境。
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
