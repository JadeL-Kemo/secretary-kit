# dsh-steward

把「根会话是总览者、不是无人看守的执行器」装进 DeepSeek Harness 的插件：**每轮注入总览者守则与授权账本快照 + 只读闸门 + 根会话强制走审批**。

## 它解决什么

长对话里，模型会从「理解目标、统筹全局」滑向「埋头执行」。已有授权账本和角色卡靠自觉读取，不可靠。dsh-steward 在运行层做三件事：

1. **常驻守则**：给每个根会话（非子代理）注入 `steward:charter` 系统提示段（order 450，位于角色人格之后、计划/团队策略之前），说明总览者站位与授权规则。
2. **每轮重读授权账本**：把项目 `._docs/authorization-ledger.md` 的快照拼进守则；文件改了下一轮即生效，不存在旧快照污染。
3. **只读闸门**：根会话调用 `tools/pre-execute` 时先分类；非只读动作返回 `ask`，交给用户审批；分类器出错或遇到未知工具一律 `ask`（失败关闭）。只读调查与 `._docs/`、`._temp/` 内草稿不受阻。

同时 `apply()` 时若有 `approval` 服务且配置 `forceAsk: true`（默认），会把根会话的审批策略抬到 `ask`，避免 `never` / Full access 让闸门的 `ask` 无法弹给用户。`auto-review` 的自动放行发生在 `next()` 之后，遇到下游 `ask` 会原样返回，不会绕过。

## 配置

```yaml
- insert:
    - id: steward
      name: dsh-steward
      config:
        ledgerFile: ._docs/authorization-ledger.md   # 相对会话 cwd
        maxLedgerChars: 6000                          # 快照超长截断并附完整文件指针
        enforcement: true                             # false 只注入守则与快照，不拦工具
        forceAsk: true                                # 根会话审批策略抬到 ask
        logAllowed: false                             # 调试时 true：记录放行决策
```

## 放行与拦截口径

- **直接放行**：`read` / `grep` / `glob` / `web_search` / `web_fetch` / `skill` / `present` / `todo_write` / 任务板 / 消息 / 子代理 / 计划任务 / `compress` 等只读或编排类 DSH 工具。
- **仅 `._docs/`、`._temp/` 内**：`write`、`edit`、`apply_patch`（所有路径须在草稿目录且不含 Delete）；`decompress({toFile})` 同上。
- **`pwsh` / `bash` 严格只读白名单**：PowerShell 只读 cmdlet/别名、`git` 只读子命令、`gh` 只读查询、`npm/pnpm/pip` 只读、`curl/Invoke-RestMethod/Invoke-WebRequest` 仅 GET/HEAD 且禁止写文件/上传/改方法、`python/py/node/pwsh` 只允许运行 `._docs/`、`._temp/` 内的脚本文件（禁止 `-c/-e/-m/--eval/-Command` 内联代码）。
- **改为询问**：白名单外的命令、未知工具、MCP、浏览器/桌面控制、任何删除/改名/移动、脚本内联、管道/重定向到非草稿目标、URL 拼接等带 `$(`/反引号/花括号的模糊构造。
- **子代理**：本插件只拦根会话的直接工具调用；派出去的代理按各自预设/审批运行（例如 `verifier` 无写工具），闸门不替它们兜底。

## 明确不是安全沙箱

- 只覆盖 DSH 工具层的直接调用；绕过 DSH 工具的外部进程、子代理、MCP 服务不在覆盖范围。
- 放行列表里的脚本文件（`._docs/`、`._temp/`）按约定是草稿，脚本内部行为无法静态判定——不要把不受信任的脚本放进草稿目录。
- 白名单保守优先：正常但复杂的只读命令可能被要求确认，这是有意为之。

## 安装

仓库根目录运行：

```powershell
node scripts/install-steward.mjs --dry-run   # 先看会改什么
node scripts/install-steward.mjs             # 复制插件/技能、备份并改 desktop profile
```

脚本会：复制插件到 `<DSH_HOME>/plugins/dsh-steward`、技能到 `<DSH_HOME>/skills/steward-report`；备份 profile 的 `package.json`/`pnpm-lock.yaml` 到 `<DSH_HOME>/backups/steward-install-<时间>`；从 dependencies 与 bundles 移除 `dsh-default-auto-approval`，加入 `dsh-steward`；把旧 `node_modules` 链接移入备份并新建 `dsh-steward` 链接。

**生效方式**：DSH 会热重载插件与技能。源项目实测：安装后未重启，当前根会话下一轮的系统提示就出现了「总览者守则」与账本快照，技能目录也新增了 `steward-report`。若下一轮未出现，再重启 DSH 并新开会话。脚本本身不重启 DSH。

回退：把备份目录里的 `package.json`、`pnpm-lock.yaml`、旧链接拷回 profile；删除（或移走）`plugins/dsh-steward` 与 `skills/steward-report`；重启 DSH。

## 测试

```powershell
node --test test/
```

19 个用例覆盖：只读工具放行、草稿目录越界/路径穿越/符号链接、`apply_patch` 多文件路径、40+ 只读命令与 50+ 变更/绕过命令分类、守则与账本快照刷新/截断/缺失、插件挂载、`forceAsk` 与 `auto-review` 组合行为、子代理不拦、分类器异常失败关闭。
