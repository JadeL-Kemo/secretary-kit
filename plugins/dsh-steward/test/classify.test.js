import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  classifyToolCall, extractPatchPaths, splitTopLevel, extractRedirections,
  isScratchPath, splitArgs,
} from '../lib/classify.js'

// A throwaway workspace outside the real project; never deleted by the test.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steward-classify-'))
const cwd = path.join(root, 'proj')
fs.mkdirSync(path.join(cwd, '._temp', 'work'), { recursive: true })
fs.mkdirSync(path.join(cwd, '._docs'), { recursive: true })
fs.mkdirSync(path.join(cwd, 'src'), { recursive: true })
fs.writeFileSync(path.join(cwd, 'AGENTS.md'), '# test\n')
fs.writeFileSync(path.join(cwd, '._temp', 'work', 'ok.mjs'), '// scratch\n')
fs.writeFileSync(path.join(cwd, '._temp', 'work', 'ok.py'), '# scratch\n')
fs.writeFileSync(path.join(cwd, '._temp', 'work', 'ok.ps1'), '# scratch\n')
fs.writeFileSync(path.join(cwd, 'src', 'app.js'), '// prod\n')
let junctionOk = false
try {
  fs.symlinkSync(path.join(cwd, 'src'), path.join(cwd, '._temp', 'link-out'), 'junction')
  junctionOk = true
} catch { /* optional */ }

const C = (name, args) => classifyToolCall(name, args, { cwd })

test('scratch resolution and traversal', () => {
  assert.equal(isScratchPath('._docs/report.md', cwd), true)
  assert.equal(isScratchPath(path.join(cwd, '._temp', 'a', 'b.txt'), cwd), true)
  assert.equal(isScratchPath('src/app.js', cwd), false)
  assert.equal(isScratchPath('._temp/../src/app.js', cwd), false)
  assert.equal(isScratchPath('._docs2/x.md', cwd), false)
  assert.equal(isScratchPath('', cwd), false)
  if (junctionOk) {
    assert.equal(isScratchPath('._temp/link-out/app.js', cwd), false)
    assert.equal(isScratchPath('._temp/link-out/newfile.js', cwd), false)
  }
})

test('read-only tools pass, unknown tools fail closed', () => {
  for (const name of ['read', 'grep', 'glob', 'web_search', 'web_fetch', 'skill', 'ask_user_question', 'todo_write', 'subagent', 'send_message', 'job_output', 'present', 'compress', 'session_search']) {
    assert.equal(C(name, {}).kind, 'allow', name)
  }
  assert.equal(C('mcp__ghost__post_message', {}).kind, 'ask')
  assert.equal(C('cua_run_code', {}).kind, 'ask')
  assert.equal(C('decompress', { toFile: 'src/x.txt' }).kind, 'ask')
  assert.equal(C('decompress', { toFile: '._temp/x.txt' }).kind, 'allow')
})

test('write/edit allowed only into scratch', () => {
  assert.equal(C('write', { file_path: '._docs/report.md' }).kind, 'allow')
  assert.equal(C('edit', { file_path: '._temp/work/notes.md' }).kind, 'allow')
  assert.equal(C('write', { file_path: 'src/app.js' }).kind, 'ask')
  assert.equal(C('write', { file_path: 'README.md' }).kind, 'ask')
  assert.equal(C('edit', { file_path: 'C:/Windows/System32/drivers/etc/hosts' }).kind, 'ask')
  assert.equal(C('write', {}).kind, 'ask')
  const res = C('write', { file_path: 'src/app.js' })
  assert.match(res.displayReason.zh, /总览者闸门/)
  assert.match(res.displayReason.en, /Steward gate/)
})

test('apply_patch: all scratch Add/Update ok; any prod or Delete asks', () => {
  const scratch = '*** Begin Patch\n*** Update File: ._docs/report.md\n@@\n-a\n+b\n*** End Patch'
  assert.equal(C('apply_patch', { input: scratch }).kind, 'allow')
  const prod = '*** Begin Patch\n*** Update File: src/app.js\n@@\n-a\n+b\n*** Add File: ._temp/new.md\n+x\n*** End Patch'
  assert.equal(C('apply_patch', { input: prod }).kind, 'ask')
  const del = '*** Begin Patch\n*** Delete File: ._temp/x.md\n*** End Patch'
  assert.equal(C('apply_patch', { input: del }).kind, 'ask')
  const move = '*** Begin Patch\n*** Update File: ._temp/a.md\n*** Move to: src/a.md\n*** End Patch'
  assert.equal(C('apply_patch', { input: move }).kind, 'ask')
  assert.equal(C('apply_patch', { input: 'not a patch' }).kind, 'ask')
  assert.equal(extractPatchPaths(scratch).length, 1)
})

test('shell: read-only PS, git, rg, pipelines pass', () => {
  const ok = [
    'Get-Content AGENTS.md -TotalCount 20',
    'Get-ChildItem ._docs -Recurse | Select-Object -First 10',
    'Get-ChildItem -Path . -Filter *.md | Where-Object Name -like "*handoff*"',
    'Get-ChildItem 2>$null',
    'rg -n "ledger" ._docs',
    'Select-String -Path ._docs\\*.md -Pattern "授权"',
    'git status --short',
    'git -C . log --oneline -5',
    'git diff --stat',
    'git branch --show-current',
    'git branch -a',
    'git tag -l',
    'git config --get remote.origin.url',
    'git remote -v',
    'git stash list',
    'git ls-remote --heads origin',
    'gh pr view 3 --json title',
    'gh api repos/JadeL-Kemo/secretary-kit',
    'node --version',
    'npm ls --depth=0',
    'echo hello',
    'Get-Content ._docs\\x.md > ._temp\\copy.txt',
    'Get-Content ._docs\\x.md > $null',
    'Get-ChildItem ._temp 1> ._temp\\list.txt',
    'node ._temp/work/ok.mjs',
    'node --test ._temp/work/',
    'python ._temp/work/ok.py',
    'pwsh -NoProfile -File ._temp/work/ok.ps1',
    'curl -sS -I https://example.com',
    'curl https://api.github.com/repos/JadeL-Kemo/secretary-kit',
    'Invoke-RestMethod -Uri https://api.github.com/rate_limit',
    'grep -n "foo" src/app.js',
    'find . -name "*.md"',
    'tree ._docs',
  ]
  for (const command of ok) {
    const r = C('pwsh', { command })
    assert.equal(r.kind, 'allow', `${command} → ${r.kind} ${r.reason ?? ''}`)
  }
})

test('shell: mutating or ambiguous commands ask', () => {
  const bad = [
    'Remove-Item -Recurse ._temp\\work',
    'Set-Content -Path AGENTS.md -Value "x"',
    'New-Item -ItemType File ._temp\\x',
    'Copy-Item ._docs\\a.md src\\a.md',
    'Move-Item ._temp\\a.md ._docs\\a.md',
    'Get-Content ._docs\\a.md | Set-Content src\\a.md',
    'Get-Content ._docs\\a.md > src\\a.md',
    'Get-Content ._docs\\a.md >> AGENTS.md',
    'Get-ChildItem | Where-Object { $_.Length -gt 0 }',
    'Get-ChildItem | ForEach-Object { Remove-Item $_ }',
    'Write-Output "$(Remove-Item AGENTS.md)"',
    'Remove-Item AGENTS.md',
    'rm AGENTS.md',
    'mv AGENTS.md ._temp\\x',
    'cp AGENTS.md ._temp\\x',
    'git commit -m "x"',
    'git add .',
    'git push origin main',
    'git pull',
    'git reset --hard',
    'git checkout -- .',
    'git branch newbranch',
    'git branch -D old',
    'git tag v9',
    'git config user.name "x"',
    'git stash',
    'git stash pop',
    'git remote add x https://example.com/x.git',
    'git diff --output=._temp\\d.txt',
    'git -c core.pager=evil log',
    'gh pr merge 3',
    'gh api -X POST repos/a/b/issues -f title=x',
    'gh api repos/a/b/issues --method POST',
    'npm install left-pad',
    'npm run build',
    'pnpm add x',
    'pip install requests',
    'node -e "require(\'fs\').writeFileSync(\'AGENTS.md\',\'x\')"',
    'node --eval "process.exit(0)"',
    'node src/app.js',
    'python -c "open(\'AGENTS.md\',\'w\').write(\'x\')"',
    'python -m http.server',
    'python src/tool.py',
    'pwsh -Command "Remove-Item AGENTS.md"',
    'pwsh -File src\\deploy.ps1',
    'powershell -EncodedCommand SQBFAFgA',
    'curl -X POST https://example.com -d x=1',
    'curl -o src\\x.txt https://example.com',
    'curl --data-binary @AGENTS.md https://example.com',
    'Invoke-RestMethod -Method Post -Uri https://example.com',
    'Invoke-RestMethod -Uri https://example.com -OutFile src\\x',
    'rg --pre "evil" x .',
    'find . -delete',
    'find . -exec cat {} +',
    'cmd /c del AGENTS.md',
    'Get-Content AGENTS.md; Remove-Item AGENTS.md',
    'Set-Location src',
    'Get-Content AGENTS.md && Remove-Item AGENTS.md',
    '& "C:\\Windows\\System32\\cmd.exe" /c whoami',
    '. .\\._temp\\work\\ok.ps1',
    'Start-Process notepad',
    'Stop-Process -Name x',
    'Out-File src\\x.txt',
    'Add-Content src\\app.js "x"',
    'Tee-Object src\\x.txt',
    'date -s 2020-01-01',
    'hostname evil',
  ]
  for (const command of bad) {
    const r = C('pwsh', { command })
    assert.equal(r.kind, 'ask', `${command} → allow (${r.reason})`)
    assert.ok(r.displayReason?.zh, command)
  }
})

test('shell parsing primitives', () => {
  assert.deepEqual(splitTopLevel('a | b; c && d'), ['a', 'b', 'c', 'd'])
  assert.deepEqual(splitTopLevel('echo "a|b;c"'), ['echo "a|b;c"'])
  assert.deepEqual(splitArgs('git -C "C:\\a b" status'), ['git', '-C', 'C:\\a b', 'status'])
  assert.deepEqual(extractRedirections('Get-ChildItem 2>&1').targets, ['&1'])
  assert.equal(extractRedirections('Get-ChildItem 2>&1').text, 'Get-ChildItem')
  assert.deepEqual(extractRedirections('echo hi > "._temp\\a b.txt"').targets, ['._temp\\a b.txt'])
  assert.deepEqual(extractRedirections('echo hi >> ._temp\\a.txt').targets, ['._temp\\a.txt'])
})

test('empty or non-string shell input asks', () => {
  assert.equal(C('pwsh', { command: '' }).kind, 'ask')
  assert.equal(C('pwsh', {}).kind, 'ask')
  assert.equal(C('pwsh', { command: '   ' }).kind, 'ask')
})
