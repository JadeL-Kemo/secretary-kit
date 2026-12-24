import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, inject, isAllowedRootTool } from '../index.js'

const ALL_TOOLS = [
  { name: 'read' }, { name: 'glob' }, { name: 'grep' }, { name: 'web_search' },
  { name: 'write' }, { name: 'edit' }, { name: 'apply_patch' }, { name: 'present' },
  { name: 'subagent' }, { name: 'session_search' }, { name: 'team_task_list' },
  { name: 'compress' }, { name: 'decompress' }, { name: 'acp_status' },
  { name: 'pwsh' }, { name: 'cua_run_code' }, { name: 'plugin_manager' }, { name: 'skill' },
]

function makeCtx(agents, { allTools = ALL_TOOLS, visibleTools = ALL_TOOLS } = {}) {
  const listeners = new Map()
  const calls = { setPolicy: [], restrict: [] }
  const approval = {
    overrideOf: (session) => session._override,
    setPolicy: (agent, policy) => { calls.setPolicy.push({ agent, policy }); agent.session._override = policy },
  }
  const ctx = {
    agents: { list: () => agents },
    approval,
    tools: {
      getAll: (scope) => (scope ? visibleTools : allTools),
    },
    effect: (fn) => {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    logger: { info() {}, warn() {} },
    on(event, fn, opts) {
      const arr = listeners.get(event) ?? []
      arr.push({ fn, opts })
      listeners.set(event, arr)
      return () => {}
    },
  }
  return { ctx, listeners, calls }
}

function makeRoot(cwd, override, { withSystemPrompt = true, withTools = true } = {}) {
  const sections = []
  const restrictions = []
  const agent = {
    session: { header: { cwd }, _override: override },
    ctx: {},
  }
  if (withSystemPrompt) {
    agent.ctx.systemPrompt = { section: (s) => { sections.push(s); return () => {} } }
  }
  if (withTools) {
    agent.ctx.tools = { restrict: (filter) => { restrictions.push(filter); return () => {} } }
  }
  return { agent, sections, restrictions }
}

function tmpWorkspace() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
  fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })
  fs.mkdirSync(path.join(cwd, '._temp'), { recursive: true })
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '._docs', 'authorization-ledger.md'), '<!-- steward:snapshot:start -->\n- [A1] 生效\n<!-- steward:snapshot:end -->\n')
  return cwd
}

test('plugin contract: declares inject for every service and interception point used in apply', () => {
  // Cordis refuses property access on undeclared services ("cannot get property
  // ... without inject") and marks the whole plugin fiber failed, which silently
  // removes both the charter and the gate. Regression guard for the 2026-12-24
  // hot-reload failure caused by omitting tools/systemPrompt.
  for (const service of ['agents', 'approval', 'tools', 'systemPrompt']) {
    assert.ok(inject.includes(service), `inject must include ${service}`)
  }
})

test('root allowlist keeps read/delegate/report tools and drops shell, desktop, plugin and skill tools', () => {
  for (const name of ['read', 'grep', 'web_search', 'session_search', 'team_task_update', 'acp_status', 'subagent', 'write', 'edit', 'apply_patch', 'present']) {
    assert.equal(isAllowedRootTool(name), true, `${name} should be allowed`)
  }
  for (const name of ['pwsh', 'cua_run_code', 'plugin_manager', 'skill', 'terminal_open', 'job_kill', 'run_code', 'workflow', 'ralph', 'schedule_create', 'enter_worktree', '']) {
    assert.equal(isAllowedRootTool(name), false, `${name} should not be allowed`)
  }
})

test('attach: root gets a complete scoped charter and a tool restriction; subagent gets neither; never is raised to ask', () => {
  const cwd = tmpWorkspace()
  const root = makeRoot(cwd, 'never')
  const childRestrictions = []
  const child = {
    session: { header: { cwd, origin: 'subagent' }, _override: 'never' },
    ctx: {
      systemPrompt: { section() { throw new Error('should not attach') } },
      tools: { restrict(f) { childRestrictions.push(f) } },
    },
  }
  const { ctx, calls } = makeCtx([root.agent, child])
  apply(ctx, {})
  assert.equal(root.sections.length, 1)
  assert.equal(root.sections[0].name, 'steward:charter')
  assert.equal(root.sections[0].order, 450)
  assert.equal(root.sections[0].interpolate, false)
  assert.equal(root.sections[0].complete, true)
  const text = root.sections[0].text()
  assert.match(text, /总览者守则/)
  assert.match(text, /你不再直接执行/)
  assert.match(text, /结论先行/)
  assert.match(text, /\[A1\] 生效/)
  assert.equal(root.restrictions.length, 1)
  const allowed = root.restrictions[0].allow
  assert.ok(Array.isArray(allowed))
  assert.ok(allowed.includes('read') && allowed.includes('write') && allowed.includes('subagent'))
  assert.ok(!allowed.includes('pwsh') && !allowed.includes('skill') && !allowed.includes('plugin_manager'))
  assert.equal(childRestrictions.length, 0)
  assert.equal(calls.setPolicy.length, 1)
  assert.equal(calls.setPolicy[0].policy, 'ask')
  assert.equal(root.agent.session._override, 'ask')
})

test('complete charter never falls back to an unscoped section; completePrompt:false keeps the legacy behaviour', () => {
  const cwd = tmpWorkspace()
  const unscoped = []
  // Root without a scoped systemPrompt: complete must be skipped, not registered globally.
  const scopedMissing = makeRoot(cwd, 'ask', { withSystemPrompt: false })
  const a = makeCtx([scopedMissing.agent])
  a.ctx.systemPrompt = { section: (s) => { unscoped.push(s); return () => {} } }
  apply(a.ctx, {})
  assert.equal(unscoped.length, 0)
  assert.equal(scopedMissing.restrictions.length, 1, 'tool restriction still applies when charter registration is skipped')

  // Legacy mode: non-complete section, scoped first, unrestricted prompt assembly untouched.
  const legacy = makeRoot(cwd, 'ask')
  const b = makeCtx([legacy.agent])
  b.ctx.systemPrompt = { section: (s) => { unscoped.push(s); return () => {} } }
  apply(b.ctx, { completePrompt: false })
  assert.equal(legacy.sections.length, 1)
  assert.equal(legacy.sections[0].complete, undefined)
  assert.equal(unscoped.length, 0)
})

test('restrictTools:false leaves root tools untouched', () => {
  const cwd = tmpWorkspace()
  const root = makeRoot(cwd, 'ask')
  const { ctx } = makeCtx([root.agent])
  apply(ctx, { restrictTools: false })
  assert.equal(root.restrictions.length, 0)
})

test('deny fallback: when the allow restriction is rejected, visible non-allowlisted tools are denied by name', async () => {
  const cwd = tmpWorkspace()
  const root = makeRoot(cwd, 'ask')
  root.agent.ctx.tools.restrict = (filter) => {
    if (filter.allow) throw new Error('allow name not inherited')
    root.restrictions.push(filter)
    return () => {}
  }
  const { ctx, listeners } = makeCtx([root.agent])
  apply(ctx, {})
  assert.equal(root.restrictions.length, 1)
  assert.ok(Array.isArray(root.restrictions[0].deny))
  assert.ok(root.restrictions[0].deny.includes('pwsh'))
  assert.ok(root.restrictions[0].deny.includes('cua_run_code'))
  assert.ok(!root.restrictions[0].deny.includes('read'))
  // Pre-execute still asks for non-writing tools.
  const call = listeners.get('tools/pre-execute')[0].fn
  const res = await call({ name: 'pwsh', arguments: { command: 'Remove-Item AGENTS.md' }, agent: root.agent }, async () => ({ kind: 'allow' }))
  assert.equal(res.kind, 'ask')
})

test('pre-execute: root writes outside ._docs/._temp are denied outright; scratch writes pass to next', async () => {
  const cwd = tmpWorkspace()
  const root = makeRoot(cwd, 'ask')
  const { ctx, listeners } = makeCtx([root.agent])
  apply(ctx, {})
  const pre = listeners.get('tools/pre-execute')
  assert.equal(pre.length, 1)
  assert.deepEqual(pre[0].opts, { prepend: true })
  const call = pre[0].fn

  let nextCalled = 0
  const downstream = async () => { nextCalled++; return { kind: 'allow' } }

  const bad = await call({ name: 'write', arguments: { file_path: 'src/app.js' }, agent: root.agent }, downstream)
  assert.equal(bad.kind, 'deny')
  assert.match(bad.reason, /总览者闸门/)
  assert.match(bad.reason, /只能写入/)
  assert.match(bad.reason, /src/)
  assert.equal(nextCalled, 0)

  const badEdit = await call({ name: 'edit', arguments: { file_path: 'AGENTS.md' }, agent: root.agent }, downstream)
  assert.equal(badEdit.kind, 'deny')

  const badPatch = await call({ name: 'apply_patch', arguments: { input: '*** Begin Patch\n*** Update File: index.js\n@@\n-a\n+b\n*** End Patch' }, agent: root.agent }, downstream)
  assert.equal(badPatch.kind, 'deny')

  const badDecompress = await call({ name: 'decompress', arguments: { blockId: 'b1', toFile: 'src/out.txt' }, agent: root.agent }, downstream)
  assert.equal(badDecompress.kind, 'deny')

  for (const file_path of ['._docs/report.md', '._temp/notes/draft.md']) {
    const good = await call({ name: 'write', arguments: { file_path }, agent: root.agent }, downstream)
    assert.equal(good.kind, 'allow')
  }
  const goodPatch = await call({ name: 'apply_patch', arguments: { input: '*** Begin Patch\n*** Update File: ._docs/report.md\n@@\n-a\n+b\n*** End Patch' }, agent: root.agent }, downstream)
  assert.equal(goodPatch.kind, 'allow')
  assert.equal(nextCalled, 3)
})

test('pre-execute listener: child agents pass straight through', async () => {
  const cwd = tmpWorkspace()
  const child = { session: { header: { cwd, origin: 'subagent' } } }
  const { ctx, listeners } = makeCtx([])
  apply(ctx, {})
  const call = listeners.get('tools/pre-execute')[0].fn
  let called = 0
  const res = await call({ name: 'pwsh', arguments: { command: 'Remove-Item x' }, agent: child }, async () => { called++; return { kind: 'allow' } })
  assert.equal(called, 1)
  assert.equal(res.kind, 'allow')
})

test('auto-review composition: an ask returned downstream stays an ask', async () => {
  const cwd = tmpWorkspace()
  const root = makeRoot(cwd, 'ask')
  const { ctx, listeners } = makeCtx([root.agent])
  apply(ctx, {})
  const call = listeners.get('tools/pre-execute')[0].fn
  // Mirrors dsh-experimental-auto-review: decision allow -> return downstream;
  // decision allow with downstream ask -> return downstream (never auto-allow).
  const autoReviewAllow = async () => {
    const downstream = await call({ name: 'pwsh', arguments: { command: 'Remove-Item AGENTS.md' }, agent: root.agent }, async () => ({ kind: 'allow' }))
    return downstream
  }
  const res = await autoReviewAllow()
  assert.equal(res.kind, 'ask')
})

test('existing agents are attached at apply time; created agents via event; no double attach', () => {
  const cwd = tmpWorkspace()
  const preset = makeRoot(cwd, 'ask')
  const { ctx, listeners } = makeCtx([preset.agent])
  apply(ctx, {})
  assert.equal(preset.sections.length, 1)
  assert.equal(preset.restrictions.length, 1)
  const created = makeRoot(cwd, 'ask')
  const handler = listeners.get('agent/created')[0].fn
  const ret = handler({ agent: created.agent, source: 'startup' })
  assert.equal(ret, undefined)
  assert.equal(created.sections.length, 1)
  assert.equal(created.restrictions.length, 1)
  handler({ agent: created.agent, source: 'startup' })
  assert.equal(created.sections.length, 1)
  assert.equal(created.restrictions.length, 1)
})

test('classifier exceptions fail closed: write-capable tools are denied as ask, not auto-allowed', async () => {
  const cwd = tmpWorkspace()
  const root = makeRoot(cwd, 'ask')
  const { ctx, listeners } = makeCtx([root.agent])
  apply(ctx, {})
  const call = listeners.get('tools/pre-execute')[0].fn
  // A getter that throws while reading arguments.
  const args = {}
  Object.defineProperty(args, 'file_path', { get() { throw new Error('boom') }, enumerable: true })
  let called = 0
  const res = await call({ name: 'write', arguments: args, agent: root.agent }, async () => { called++; return { kind: 'allow' } })
  assert.equal(res.kind, 'deny')
  assert.equal(called, 0)
  assert.match(res.reason, /分类器出错/)
})
