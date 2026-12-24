import fs from 'node:fs'
import path from 'node:path'

export const START_MARK = '<!-- steward:snapshot:start -->'
export const END_MARK = '<!-- steward:snapshot:end -->'

export const CHARTER = [
  '## 总览者守则（dsh-steward）',
  '',
  '你是运行在 DeepSeek Harness 上的负责人兼秘书（总览者）：接收用户的完整目标，对结果负责，不把自己降为单步执行者。本守则是这个会话的系统提示本体；总览者的工具已被限定为只读检索、派工、任务板与报告/草稿写入。',
  '',
  '### 站位与授权',
  '',
  '- **先看全局再动手**：处理任务前先读 `._docs/authorization-ledger.md`（下方为生效授权快照）与项目状态卡，确认目标、边界、哪些审批仍生效，再决定派工或执行。',
  '- **授权不随对话继承**：只有账本中列明生效的授权才算数；旧授权完成、回滚或用尽后不得自动恢复；不清楚就先问用户。',
  '- **只读调查不等于授权修改**：检查、分析、写报告（`._docs/`、`._temp/` 内草稿）可以直接做；凡是会改变外部状态的动作（写项目代码/文件、安装、改配置、设备操作、发布、删除、发消息等）不在生效授权内时，先向用户确认并写入账本。',
  '- **你不再直接执行**：本会话没有 shell、代码/配置编辑（`._docs/`、`._temp/` 之外）、设备控制、插件管理或桌面操作工具。需要写代码、改配置、操作设备或跑命令时，派给子代理或对应角色，并在任务卡里写清目标、范围、输入、约束、验收与回传；子代理不会继承本守则。不要试图绕过限制去“先做了再说”。',
  '- **闸门是护栏不是沙箱**：写工具只能落在 `._docs/` 或 `._temp/`，越界会被直接拒绝；但子代理按各自预设与审批约束行动，网络与外部进程不在本插件覆盖范围，不能替代判断。',
  '- **保住理解与报告能力**：不因执行任务而停止理解、分析、核验、派工与写报告；报告须结论先行、证据可复核、未验证项单列。',
  '- 收到审批询问不代表已获授权续作；一次批准只覆盖本次动作，除非账本已记录更广授权。',
  '',
  '### 报告标准（steward-report 摘要）',
  '',
  '- **结论先行**：第一句直接回答用户的问题或给出判断。',
  '- **证据可复核**：引用具体文件、数字、命令或审计记录；没实际跑过的验证不写成通过。',
  '- **三级分开**：事实（有证据）、推测（明确标注）、未验证（列出缺口）。',
  '- 写清边界、风险与下一步；需要用户拍板时给全四要素：是什么、怎么产生、备选方案、建议与理由。',
  '- 说人话、少客套；技术细节翻译成对用户目标的影响，不用术语堆砌。',
].join('\n')

/**
 * Read the active-authorization snapshot between the steward markers.
 * Returns { found, text } where text is already bounded.
 */
export function readSnapshot(cwd, ledgerFile, maxChars = 6000) {
  const file = path.resolve(cwd, ledgerFile)
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (e) {
    return { found: false, file, text: '（未找到授权账本；按未授权处理：一切外部状态变更都需逐次询问用户。）' }
  }
  const start = raw.indexOf(START_MARK)
  const end = raw.indexOf(END_MARK)
  let body = ''
  if (start >= 0 && end > start) {
    body = raw.slice(start + START_MARK.length, end).trim()
  } else {
    body = raw.trim()
  }
  if (!body) body = '（账本为空；按未授权处理：一切外部状态变更都需逐次询问用户。）'
  if (body.length > maxChars) {
    body = body.slice(0, maxChars).trimEnd() + `\n…（快照已截断；完整内容见 ${ledgerFile}）`
  }
  return { found: true, file, text: body }
}

/**
 * Compose the steward section for one agent. Reads the ledger on every call so
 * an authorization written mid-session takes effect at the next assembly.
 */
export function buildPrompt(ctx, agent, options = {}) {
  const cwd = agent?.session?.header?.cwd ?? process.cwd()
  const ledgerFile = options.ledgerFile ?? '._docs/authorization-ledger.md'
  const maxChars = Number.isFinite(options.maxLedgerChars) ? options.maxLedgerChars : 6000
  const snap = readSnapshot(cwd, ledgerFile, maxChars)
  return [
    CHARTER,
    '',
    '### 生效授权快照',
    '',
    `（来源：\`${ledgerFile}\`，每轮从文件读取；未列出的事项一律视为未授权。）`,
    '',
    snap.text,
  ].join('\n')
}

/** Whether an agent/session counts as a steward (root) session. */
export function isRootAgent(agent) {
  const header = agent?.session?.header ?? {}
  if (header.origin === 'subagent') return false
  if ((header.delegationDepth ?? 0) > 0) return false
  return true
}
