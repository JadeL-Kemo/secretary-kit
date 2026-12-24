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
}

export function apply(ctx, config = {}) {
  const options = { ...DEFAULTS, ...config }
  const seen = new WeakSet()
  const log = (level, msg) => {
    try { ctx.logger?.[level]?.(`[dsh-steward] ${msg}`) } catch { /* logging must never break the gate */ }
  }

  function attach(agent) {
    if (!agent || seen.has(agent)) return
    if (!isRootAgent(agent)) return
    seen.add(agent)
    try {
      const section = {
        name: 'steward:charter',
        order: 450,
        interpolate: false,
        text: () => buildPrompt(ctx, agent, options),
      }
      if (typeof agent.ctx?.systemPrompt?.section === 'function') {
        agent.ctx.systemPrompt.section(section)
      } else if (typeof ctx.systemPrompt?.section === 'function') {
        ctx.systemPrompt.section(section)
      }
    } catch (e) {
      log('warn', `charter section failed: ${e?.message ?? e}`)
    }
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
  // here cannot be turned into an automatic allow by auto-review.
  ctx.on('tools/pre-execute', (exec, next) => {
    const agent = exec?.agent
    if (!isRootAgent(agent)) return next()
    let decision
    try {
      decision = classifyToolCall(exec.name, exec.arguments, { cwd: agent.session?.header?.cwd ?? process.cwd() })
    } catch (e) {
      log('warn', `classifier error: ${e?.message ?? e}`)
      decision = {
        kind: 'ask',
        reason: `总览者闸门分类器出错：${e?.message ?? e}`,
        displayReason: {
          en: 'Steward gate: classifier failed; action was not auto-approved.',
          zh: '总览者闸门：分类器出错，未自动放行。',
        },
      }
    }
    if (decision.kind === 'ask') {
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
