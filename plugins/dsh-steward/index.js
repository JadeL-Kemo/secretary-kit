import { classifyToolCall } from './lib/classify.js'
import { buildPrompt, isRootAgent } from './lib/prompt.js'

export const name = 'steward'
export const inject = ['agents', 'approval', 'tools', 'systemPrompt']

const DEFAULTS = {
  ledgerFile: '._docs/authorization-ledger.md',
  maxLedgerChars: 6000,
  enforcement: true,
  forceAsk: true,
  logAllowed: false,
  // Own the root session's system prompt (complete section) so the machinery
  // prompt and other plugins' sections never sit on top of the charter.
  completePrompt: true,
  // Mask the root session's inherited tools down to read-only research,
  // delegation, task board and report/draft writing.
  restrictTools: true,
}

// Tools the steward (root session) keeps. Everything else is masked out.
// Subagents are never restricted: they are the execution hands.
export const ROOT_TOOL_ALLOWLIST = new Set([
  // read-only research
  'read', 'read_image', 'glob', 'grep', 'web_search', 'web_fetch',
  // context maintenance
  'compress', 'decompress', 'search_context',
  // delegation and team coordination
  'subagent', 'subagent_fork', 'local_agent', 'send_message', 'wait_agent',
  'list_agents', 'list_subagent_models',
  // reporting / deliverables; write/edit/apply_patch are limited to
  // ._docs/ and ._temp/ by the pre-execute gate below
  'write', 'edit', 'apply_patch', 'present', 'todo_write', 'ask_user_question',
])

const ROOT_TOOL_PREFIXES = ['acp_', 'session_', 'team_task_']

// Tools that write; a non-allow classification on these is denied outright
// instead of being escalated to an approval prompt the steward is not
// supposed to need.
const ROOT_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch'])

export function isAllowedRootTool(name) {
  if (typeof name !== 'string' || !name || name === 'run_code') return false
  if (ROOT_TOOL_ALLOWLIST.has(name)) return true
  return ROOT_TOOL_PREFIXES.some(prefix => name.startsWith(prefix))
}

export function apply(ctx, config = {}) {
  const options = { ...DEFAULTS, ...config }
  const seen = new WeakSet()
  const restricted = new WeakSet()
  const log = (level, msg) => {
    try { ctx.logger?.[level]?.(`[dsh-steward] ${msg}`) } catch { /* logging must never break the gate */ }
  }

  // Register a restriction owned by this plugin's lifetime, so a hot reload
  // lifts the old mask before applying the new one instead of stacking
  // restrictions forever on the live agent's scope.
  function applyRootRestriction(agent, filter) {
    const run = () => agent.ctx.tools.restrict(filter)
    if (typeof ctx.effect === 'function') {
      return ctx.effect(() => {
        const dispose = run()
        return typeof dispose === 'function' ? dispose : undefined
      }, 'steward.rootTools()')
    }
    return run()
  }

  // Same ownership rule for the section: a hot reload removes the old
  // registration before adding the new one, so the charter is never doubled.
  function registerSection(agent, section) {
    let target = null
    if (typeof agent.ctx?.systemPrompt?.section === 'function') target = agent.ctx.systemPrompt
    else if (!section.complete && typeof ctx.systemPrompt?.section === 'function') target = ctx.systemPrompt
    if (!target) return false
    const run = () => target.section(section)
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => {
        const dispose = run()
        return typeof dispose === 'function' ? dispose : undefined
      }, 'steward.charter()')
    } else {
      run()
    }
    return true
  }

  function restrictRootTools(agent) {
    if (options.restrictTools === false) return true
    if (restricted.has(agent)) return true
    const tools = agent?.ctx?.tools
    if (typeof tools?.restrict !== 'function') {
      log('warn', 'root tool restriction skipped: agent.ctx.tools.restrict unavailable')
      return false
    }
    const attempts = []
    let allowedNames = null
    try {
      if (typeof ctx.tools?.getAll === 'function') {
        const all = ctx.tools.getAll()
        if (Array.isArray(all) && all.length > 0) {
          allowedNames = [...new Set(all.map(t => t?.name).filter(isAllowedRootTool))]
        }
      }
    } catch (e) {
      attempts.push(`unscoped listing: ${e?.message ?? e}`)
    }
    if (allowedNames !== null) {
      try {
        applyRootRestriction(agent, { allow: allowedNames })
        restricted.add(agent)
        log('info', `root tools restricted: allow=[${allowedNames.join(', ')}]`)
        return true
      } catch (e) {
        attempts.push(`allow: ${e?.message ?? e}`)
      }
    }
    // Fallback: deny every visible tool that is not on the allowlist. This
    // also covers tools that only appear in this agent's scope.
    try {
      if (typeof ctx.tools?.getAll === 'function') {
        const visible = ctx.tools.getAll(agent)
        const deny = [...new Set((Array.isArray(visible) ? visible : []).map(t => t?.name).filter(n => typeof n === 'string' && !isAllowedRootTool(n)))]
        if (deny.length > 0) {
          applyRootRestriction(agent, { deny })
          restricted.add(agent)
          log('warn', `root tools restricted by deny fallback: deny=[${deny.join(', ')}]; ${attempts.join('; ')}`)
          return true
        }
      }
    } catch (e) {
      attempts.push(`deny fallback: ${e?.message ?? e}`)
    }
    log('warn', `root tool restriction FAILED: ${attempts.join('; ') || 'no tool listing available'}`)
    return false
  }

  function attach(agent) {
    if (!agent || seen.has(agent)) return
    if (!isRootAgent(agent)) return
    seen.add(agent)

    const complete = options.completePrompt !== false
    let registered = false
    const section = {
      name: 'steward:charter',
      order: 450,
      interpolate: false,
      text: () => buildPrompt(ctx, agent, options),
      ...(complete ? { complete: true } : {}),
    }
    try {
      registered = registerSection(agent, section)
      if (!registered && complete && typeof ctx.systemPrompt?.section === 'function') {
        // Never register a complete section unscoped: that would replace the
        // prompt of every agent on the host, subagents included.
        log('warn', 'complete charter needs agent-scoped systemPrompt; skipped unscoped fallback')
      }
    } catch (e) {
      log('warn', `charter section failed: ${e?.message ?? e}`)
    }

    try { restrictRootTools(agent) } catch (e) { log('warn', `root tool restriction threw: ${e?.message ?? e}`) }

    if (options.forceAsk) {
      try {
        // `setPolicy` itself no-ops when the effective policy is already ask.
        // It writes an explicit override only when this steward session would
        // otherwise resolve to `never` (e.g. Full access or a persisted
        // unattended session), so gate asks can reach the user.
        if (ctx.approval?.overrideOf?.(agent.session) !== 'ask' && typeof ctx.approval?.setPolicy === 'function') {
          ctx.approval.setPolicy(agent, 'ask')
        }
      } catch (e) {
        log('warn', `approval policy elevation failed: ${e?.message ?? e}`)
      }
    }
  }

  ctx.on('agent/created', ({ agent }) => attach(agent))

  try {
    for (const agent of ctx.agents.list?.() ?? []) attach(agent)
  } catch (e) {
    log('warn', `agent enumeration failed: ${e?.message ?? e}`)
  }

  if (options.enforcement === false) return

  // A guard rather than a rewrite: whatever downstream decides, an `ask` from
  // here cannot be turned into an automatic allow by auto-review. Writing
  // tools get an even tighter rule: outside ._docs/ and ._temp/ the answer is
  // a flat deny, so the steward never needs an approval prompt for code.
  ctx.on('tools/pre-execute', (exec, next) => {
    const agent = exec?.agent
    if (!isRootAgent(agent)) return next()
    if (!restricted.has(agent)) {
      try { restrictRootTools(agent) } catch { /* logged inside */ }
    }
    let decision
    try {
      decision = classifyToolCall(exec.name, exec.arguments, { cwd: agent.session?.header?.cwd ?? process.cwd() })
    } catch (e) {
      log('warn', `classifier error: ${e?.message ?? e}`)
      decision = {
        kind: 'ask',
        category: 'error',
        reason: `总览者闸门分类器出错：${e?.message ?? e}`,
        displayReason: {
          en: 'Steward gate: classifier failed; action was not auto-approved.',
          zh: '总览者闸门：分类器出错，未自动放行。',
        },
      }
    }
    if (decision.kind === 'ask') {
      const writes = ROOT_WRITE_TOOLS.has(exec.name) || (exec.name === 'decompress' && decision.category === 'write')
      if (writes) {
        const reason = `总览者闸门：根会话只能写入 ._docs/（报告/账本）或 ._temp/（草稿）；${decision.reason}`
        log('info', `deny: ${exec.name} — ${reason}`)
        return { kind: 'deny', reason }
      }
      log('info', `ask: ${exec.name} (${decision.category}) — ${decision.reason}`)
      return {
        kind: 'ask',
        reason: decision.reason,
        displayReason: decision.displayReason,
      }
    }
    if (options.logAllowed) log('info', `allow: ${exec.name}`)
    return next()
  }, { prepend: true })
}
