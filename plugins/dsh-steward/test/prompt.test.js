import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildPrompt, readSnapshot, isRootAgent, START_MARK, END_MARK } from '../lib/prompt.js'

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-prompt-'))
fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })

test('isRootAgent distinguishes root from subagent/delegation', () => {
  assert.equal(isRootAgent({ session: { header: {} } }), true)
  assert.equal(isRootAgent({ session: { header: { origin: 'side' } } }), true)
  assert.equal(isRootAgent({ session: { header: { origin: 'subagent' } } }), false)
  assert.equal(isRootAgent({ session: { header: { delegationDepth: 1 } } }), false)
  assert.equal(isRootAgent({ session: { header: { origin: 'subagent', delegationDepth: 0 } } }), false)
  assert.equal(isRootAgent(undefined), true) // handled defensively; attach() checks falsy agent first
})

test('missing ledger fails closed with explicit notice', () => {
  const snap = readSnapshot(cwd, '._docs/authorization-ledger.md')
  assert.equal(snap.found, false)
  assert.match(snap.text, /未找到授权账本/)
  const p = buildPrompt({}, { session: { header: { cwd } } }, {})
  assert.match(p, /总览者守则/)
  assert.match(p, /未找到授权账本/)
  assert.match(p, /闸门是护栏不是沙箱/)
  assert.match(p, /steward-report/)
})

test('snapshot is read between markers and refreshed each call', () => {
  const file = path.join(cwd, '._docs', 'authorization-ledger.md')
  fs.writeFileSync(file, [
    '# 授权账本', '历史：旧授权已失效', START_MARK,
    '- [A1] 生效：实现插件（m04200）',
    END_MARK, '历史区不应注入',
  ].join('\n'))
  const a = buildPrompt({}, { session: { header: { cwd } } }, {})
  assert.match(a, /\[A1\] 生效/)
  assert.doesNotMatch(a, /历史区不应注入/)
  assert.doesNotMatch(a, /旧授权已失效/)
  // Update on disk: next assembly sees the new snapshot without reload.
  fs.writeFileSync(file, [START_MARK, '- 当前无任何生效授权', END_MARK].join('\n'))
  const b = buildPrompt({}, { session: { header: { cwd } } }, {})
  assert.match(b, /当前无任何生效授权/)
  assert.doesNotMatch(b, /\[A1\]/)
})

test('oversized snapshot is truncated with a pointer to the file', () => {
  const file = path.join(cwd, '._docs', 'authorization-ledger.md')
  fs.writeFileSync(file, [START_MARK, 'x'.repeat(200), END_MARK].join('\n'))
  const snap = readSnapshot(cwd, '._docs/authorization-ledger.md', 50)
  assert.ok(snap.text.length < 150)
  assert.match(snap.text, /快照已截断/)
})

test('empty snapshot falls back to deny-by-default text', () => {
  const file = path.join(cwd, '._docs', 'authorization-ledger.md')
  fs.writeFileSync(file, [START_MARK, '  ', END_MARK].join('\n'))
  const snap = readSnapshot(cwd, '._docs/authorization-ledger.md')
  assert.match(snap.text, /账本为空/)
})
