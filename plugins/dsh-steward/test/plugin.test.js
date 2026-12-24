import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, inject } from '../index.js'

function makeCtx(agents) {
  const listeners = new Map()
  const calls = { setPolicy: [] }
  const approval = {
    overrideOf: (session) => session._override,
    setPolicy: (agent, policy) => { calls.setPolicy.push({ agent, policy }); agent.session._override = policy },
  }
  const ctx = {
    agents: { list: () => agents },
    approval,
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

function makeRoot(cwd, override) {
  const sections = []
  const agent = {
    session: { header: { cwd }, _override: override },
    ctx: { systemPrompt: { section: (s) => { sections.push(s); return () => {} } } },
  }
  return { agent, sections }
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

test('attach: root gets charter section; subagent does not; never is raised to ask', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
  fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '._docs', 'authorization-ledger.md'), '<!-- steward:snapshot:start -->\n- [A1] 生效\n<!-- steward:snapshot:end -->\n')
  const root = makeRoot(cwd, 'never')
  const child = { session: { header: { cwd, origin: 'subagent' }, _override: 'never' }, ctx: { systemPrompt: { section() { throw new Error('should not attach') } } } }
  const { ctx, calls } = makeCtx([root.agent, child])
  apply(ctx, {})
  assert.equal(root.sections.length, 1)
  assert.equal(root.sections[0].name, 'steward:charter')
  assert.equal(root.sections[0].order, 450)
  assert.equal(root.sections[0].interpolate, false)
  const text = root.sections[0].text()
  assert.match(text, /总览者守则/)
  assert.match(text, /\[A1\] 生效/)
  assert.deepEqual(calls.setPolicy.map(c => [c.agent.session.header.cwd, c.policy]), [[cwd, 'ask']])
  assert.equal(root.agent.session._override, 'ask')
})

test('pre-execute listener: root outside write asks with bilingual reason; scratch write passes to next', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
  fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true })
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
  assert.equal(bad.kind, 'ask')
  assert.match(bad.displayReason.zh, /总览者闸门/)
  assert.match(bad.reason, /src/)
  assert.equal(nextCalled, 0)

  const good = await call({ name: 'write', arguments: { file_path: '._docs/report.md' }, agent: root.agent }, downstream)
  assert.equal(good.kind, 'allow')
  assert.equal(nextCalled, 1)
})

test('pre-execute listener: child agents pass straight through', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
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
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
  fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })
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
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
  fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })
  const preset = makeRoot(cwd, 'ask')
  const { ctx, listeners } = makeCtx([preset.agent])
  apply(ctx, {})
  assert.equal(preset.sections.length, 1)
  const created = makeRoot(cwd, 'ask')
  const handler = listeners.get('agent/created')[0].fn
  const ret = handler({ agent: created.agent, source: 'startup' })
  assert.equal(ret, undefined)
  assert.equal(created.sections.length, 1)
  handler({ agent: created.agent, source: 'startup' })
  assert.equal(created.sections.length, 1)
})

test('classifier exceptions fail closed as ask', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-plugin-'))
  const root = makeRoot(cwd, 'ask')
  const { ctx, listeners } = makeCtx([root.agent])
  apply(ctx, {})
  const call = listeners.get('tools/pre-execute')[0].fn
  // A getter that throws while reading arguments.
  const args = {}
  Object.defineProperty(args, 'file_path', { get() { throw new Error('boom') }, enumerable: true })
  let called = 0
  const res = await call({ name: 'write', arguments: args, agent: root.agent }, async () => { called++; return { kind: 'allow' } })
  assert.equal(res.kind, 'ask')
  assert.equal(called, 0)
  assert.match(res.displayReason.zh, /分类器出错/)
})
