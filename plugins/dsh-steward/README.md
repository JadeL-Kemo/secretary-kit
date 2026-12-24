# dsh-steward

把「根会话是总览者、不是无人看守的执行器」装进 DeepSeek Harness 的插件：**总览者独占系统提示 + 每轮注入授权账本快照 + 根会话工具最小化 + 越界写入直接拒绝 + 根会话强制走审批**。

## 它解决什么

长对话里，模型会从「理解目标、统筹全局」滑向「埋头执行」；即使守则挂在系统提示里，DSH 自带的工具说明、其他插件的系统段和一大排动手工具仍在同一通道里把根会话往执行者方向推。dsh-steward 在运行层做四件事：

1. **系统提示独占**：给每个根会话（非子代理）注册 `steward:charter` 段并标记 `complete: true`。DSH 的 system-prompt 装配仍会运行其他插件的协作段，但最后只保留这一个段——模型看到的是总览者守则（含报告标准摘要）、当前会话身份与授权账本快照，不再叠加 harness 机件说明、工具指南、技能目录或其他插件系统段。`complete` 段只注册在根会话的 `agent.ctx` 上；绝不注册到全局作用域，避免波及子代理。
2. **每轮重读授权账本**：把项目 `._docs/authorization-ledger.md` 的快照拼进守则；文件改了下一轮即生效，不存在旧快照污染。
3. **根会话工具最小化**：用 `agent.ctx.tools.restrict({ allow })` 把根会话继承的工具压到只读检索、上下文整理、派工/任务板与报告写入（见下）。被隐藏的工具会从根会话的工具声明中消失；子代理不受限制，仍是执行的手。
4. **写入锁定 + 只读闸门**：`write` / `edit` / `apply_patch` 只允许落在 `._docs/`（报告、账本、草稿）或 `._temp/`（中间产物），越界直接返回 `deny`（不再转审批）；`decompress({toFile})` 写出到这两个目录之外同样拒绝。其他非写入类工具的 `ask` 仍交给用户审批，且由 `forceAsk` 保证根会话审批策略不为 `never`。

## 配置

```yaml
- insert:
    - id: steward
      name: dsh-steward
      config:
        ledgerFile: ._docs/authorization-ledger.md   # 相对会话 cwd
        maxLedgerChars: 6000                          # 快照超长截断并附完整文件指针
        enforcement: true                             # false 只做守则与快照，不装 pre-execute 闸门
        forceAsk: true                                # 根会话审批策略抬到 ask
        completePrompt: true                          # 根会话系统提示独占（complete section）
        restrictTools: true                           # 根会话工具最小化
        logAllowed: false                             # 调试时 true：记录放行决策
```

## 根会话保留的工具

- **只读调查**：`read`、`read_image`、`glob`、`grep`、`web_search`、`web_fetch`。
- **上下文整理**：`compress`、`decompress`、`search_context`，以及 `acp_*`（缓存/状态查询与原图恢复）。
- **会话检索**：`session_*`。
- **派工与任务板**：`subagent`、`subagent_fork`、`local_agent`、`send_message`、`wait_agent`、`list_agents`、`list_subagent_models`、`team_task_*`。
- **报告与草稿**：`write`、`edit`、`apply_patch`（仅 `._docs/`、`._temp/`）、`present`、`todo_write`、`ask_user_question`。

被隐藏的执行类工具包括（随 DSH 版本可能变化）：`pwsh`、`cua_run_code`、`see_now`、`plugin_manager`、`cordis_inspect`、`terminal_*`、`job_*`、`workflow`、`ralph`、`schedule_*`、`render_ui`、`validate_dsh_ui`、`enter_worktree` / `exit_worktree`、`load_workspace_dependencies`、`get_goal` / `create_goal` / `update_goal` 等。`skill` 也被隐藏——根会话的报告标准摘要内置在守则里，不必也不应再加载 Aegis / 工程类技能。**DSH 仍可能把技能目录作为一条 user 消息注入**（它不是 system section，`complete` 管不到）；这是已知残留，属于 profile / 技能目录治理的问题，不是本插件能单独关掉的。

`allow` 名单在插件挂载/热重载时从 `ctx.tools.getAll()` 的实际注册表生成；若 `allow` 被 DSH 拒绝（例如名单里的名字对该作用域不是可继承工具），退化为 `deny` 该 agent 可见的所有非白名单工具；仍失败只记警告，不阻断会话。`allow` 里过滤掉保留的 `run_code`（PTC 根的程序入口，`restrict` 不允许命名它）；在 PTC 根下，程序可调用的工具同样受这份限制约束。

## 放行与拦截口径

- **直接放行**：上列只读与编排类工具。
- **仅 `._docs/`、`._temp/` 内**：`write`、`edit`、`apply_patch`（所有路径须在草稿目录且不含 Delete）；`decompress({toFile})` 同上。其他位置一律 `deny`，错误文案含「总览者闸门」。
- **非写入类工具**：分类器放行则 `next()`；分类器拿不准（shell/未知工具等）返回 `ask` 交用户；分类器自身抛异常时，写工具按 `deny` 关闭，其他工具按 `ask` 关闭，绝不自动放行。
- **子代理**：本插件只对根会话做系统提示、工具限制与 pre-execute 闸门；子代理按各自预设/审批运行（例如 `verifier` 无写工具），闸门不替它们兜底。
- **`forceAsk`**：`apply()` / `agent/created` 时若根会话的审批策略不是 `ask`，调用 `approval.setPolicy(agent, 'ask')`；即使会话本身是 `never` / Full access，闸门的 `ask` 也能弹给用户。`auto-review` 的自动放行发生在 `next()` 之后，遇到下游 `ask` 会原样返回，不会绕过。

## 闸门是护栏，不是安全沙箱

- 根会话不再直接持有 shell、桌面、插件管理或仓库写入工具，但它**可以派子代理**——子代理是否执行、能做什么，取决于你给的任务卡、子代理预设和各自的审批；这是有意的设计（总览者负责判断与派工，执行者负责动手）。
- 路径判断基于 `path.resolve` 的目录前缀；符号链接、硬链接、挂载点无法完全防御。`present` 只声明已有文件，不做内容修改。
- `deny` 只覆盖已知写工具；`complete` 只覆盖 system prompt section，不删除 DSH 以 user 消息注入的技能目录、billion-context 提醒等，也不裁剪历史对话与工具结果。
- 与其他插件的关系：`complete` 独占的是 system prompt；其他插件通过 `developer/message`、user 消息或 inbox 注入的内容仍可能出现在请求里。要彻底减负，还需精简 profile 与技能目录（B、C 范围，不在本插件内）。

## 安装

仓库根目录运行：

```powershell
node scripts/install-steward.mjs --dry-run   # 先看会改什么
node scripts/install-steward.mjs             # 复制插件/技能、备份并改 desktop profile
```

脚本会：复制插件到 `<DSH_HOME>/plugins/dsh-steward`、技能到 `<DSH_HOME>/skills/steward-report`；备份 profile 的 `package.json`/`pnpm-lock.yaml` 到 `<DSH_HOME>/backups/steward-install-<时间>`；从 dependencies 与 bundles 移除 `dsh-default-auto-approval`，加入 `dsh-steward`；把旧 `node_modules` 链接移入备份并新建 `dsh-steward` 链接。

**生效方式**：DSH 会热重载插件与技能。源项目实测：安装后未重启，当前根会话下一轮的系统提示就出现了「总览者守则」与账本快照，技能目录也新增了 `steward-report`。若下一轮未出现，再重启 DSH 并新开会话。脚本本身不重启 DSH。

**故障排查**：插件 `inject` 必须声明 `agents`、`approval`、`tools`、`systemPrompt`——少任何一个，Cordis 会把整个 fiber 标为 `failed`（诊断如 `cannot get property "tools" without inject`），守则与闸门一起静默失效；单测的假上下文发现不了这个问题，靠 `plugin contract` 用例守门。改动插件代码后要触发 profile 重载或重启 DSH，仅覆盖文件不会重新导入模块。怀疑未生效时，先查插件列表里 `dsh-steward` 的 fiber 状态与 DSH 日志；再用会话审计里的 `request/header` 查看 tools 是否只剩白名单，以及 `system/message` 是否只剩 `steward:charter`。

**生效证据（A1，源项目实测）**：在只读闸门版本中，根会话执行草稿目录内的简单写命令 `Set-Content -Path ._temp\steward-probe-evidence\probe-simple.txt -Value probe-simple -Encoding utf8`，会话审计记录 `approval/asked`，reason 为「非只读白名单命令：Set-Content（分段：…）」，随后 `approval/decided: allowed-once` 才写入文件——即使 shell 自动检查本会放行，闸门也会转审批。

**生效证据（A2，源项目实测另见项目报告）**：`complete` 独占与工具限制是在源项目装机后通过热重载验证的；本 README 只描述机制，具体观测（tools 数量、system 段、越界写入是否被拒、子代理是否仍完整）记录在源项目交付报告与授权账本里。

回退：把备份目录里的 `package.json`、`pnpm-lock.yaml`、旧链接拷回 profile；删除（或移走）`plugins/dsh-steward` 与 `skills/steward-report`；重启 DSH。若只需临时恢复全量工具而不卸载，可在 profile 的配置里设 `restrictTools: false`、`completePrompt: false` 后触发 profile 重载。

## 测试

```powershell
node --test test/
```

24 个用例覆盖：工具分类、路径越界/符号链接、`apply_patch` 多路径、守则/账本快照刷新、根会话 `complete` 段与作用域保护、工具白名单与 deny 回退、越界写入 `deny`、子代理直通、`forceAsk` 与 `auto-review` 组合、分类器异常失败关闭，外加 `inject` 契约（`apply` 用到的服务与拦截点都必须在 `inject` 中声明，防止插件静默失效）。
