// Steward gate: classify tool calls made by a steward (root) session.
//
// The gate fails closed: anything it does not positively recognise as a
// read-only or scratch-only action is returned as `ask`.
//
// "Scratch" means the session's own `._docs/` and `._temp/` directories.
// Writes there are drafts/reports, never production state.

import fs from 'node:fs'
import path from 'node:path'

export const SCRATCH_DIRS = ['._docs', '._temp']

export const SAFE_TOOLS = new Set([
  'read', 'read_image', 'grep', 'glob', 'web_search', 'web_fetch', 'skill',
  'render_ui', 'validate_dsh_ui', 'present', 'ask_user_question', 'todo_write',
  'list_agents', 'list_subagent_models', 'wait_agent', 'send_message',
  'team_task_list', 'team_task_get', 'team_task_create', 'team_task_update',
  'get_goal', 'create_goal', 'update_goal',
  'job_list', 'job_output', 'job_kill',
  'schedule_list', 'schedule_view',
  'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
  'user_terminal_list', 'user_terminal_read',
  'acp_cache', 'acp_status', 'acp_read_original_image', 'search_context', 'compress',
  'decompress',
  'see_now', 'list_workspace_dependencies',
  'subagent', 'local_agent', 'subagent_fork', 'workflow', 'ralph',
  'terminal_list', 'job_list',
])

// Tools that change state but have a path the steward may write to freely.
const SCRATCH_WRITE_TOOLS = new Set(['write', 'edit'])

const NULL_TARGETS = new Set(['$null', 'nul', '/dev/null', 'null', '&1', '&2', '1', '2', '&', '1&2'])

function normCase(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p
}

function stripTrailingSep(p) {
  const root = path.parse(p).root
  while (p.length > root.length && (p.endsWith(path.sep) || p.endsWith('/'))) p = p.slice(0, -1)
  return p
}

export function realResolve(target) {
  const abs = path.resolve(target)
  try {
    return fs.realpathSync.native(abs)
  } catch {
    // Walk up to the nearest existing ancestor and resolve that.
  }
  let cur = abs
  const tail = []
  while (true) {
    const parent = path.dirname(cur)
    if (parent === cur) return path.join(abs, ...tail.slice().reverse())
    tail.push(path.basename(cur))
    try {
      const realParent = fs.realpathSync.native(parent)
      return path.join(realParent, ...tail.slice().reverse())
    } catch {
      cur = parent
    }
  }
}

export function isWithin(root, target) {
  const r = normCase(stripTrailingSep(path.resolve(root)))
  const t = normCase(stripTrailingSep(path.resolve(target)))
  if (t === r) return true
  return t.startsWith(r.endsWith(path.sep) ? r : r + path.sep)
}

export function scratchRoots(cwd) {
  return SCRATCH_DIRS.map(d => path.resolve(cwd, d))
}

/**
 * True when `p` (resolved against `cwd`) lands inside `._docs/` or `._temp/`
 * after resolving symlinks and junctions.
 */
export function isScratchPath(p, cwd, roots) {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) return false
  const abs = path.resolve(cwd, p.trim())
  const real = realResolve(abs)
  const list = roots ?? scratchRoots(cwd)
  return list.some(root => isWithin(realResolve(root), real))
}

export function extractPatchPaths(patch) {
  const out = []
  if (typeof patch !== 'string') return out
  for (const raw of patch.split(/\r?\n/)) {
    const line = raw.trimEnd()
    let m = line.match(/^\*\*\* (Add|Update|Delete) File:\s*(.+?)\s*$/)
    if (m) {
      out.push({ op: m[1], path: stripQuotes(m[2]), line })
      continue
    }
    m = line.match(/^\*\*\* Move to:\s*(.+?)\s*$/)
    if (m) out.push({ op: 'Move', path: stripQuotes(m[1]), line })
  }
  return out
}

function stripQuotes(s) {
  s = s.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1)
  if (s.startsWith('`') && s.endsWith('`') && s.length > 1) return s.slice(1, -1)
  return s
}

function ask(category, summary, reason) {
  return {
    kind: 'ask',
    category,
    reason,
    displayReason: {
      en: `Steward gate: ${summary}. Not covered by an active authorization in ._docs/authorization-ledger.md, so this action was not auto-approved. Approving allows this one action; denying keeps the session read-only.`,
      zh: `总览者闸门：${summary}。该动作不在生效授权账本（._docs/authorization-ledger.md）内，未自动放行。批准 = 仅本次执行；拒绝 = 保持只读。`,
    },
  }
}

function allow() {
  return { kind: 'allow' }
}

// ---------------------------------------------------------------------------
// apply_patch / write / edit
// ---------------------------------------------------------------------------

function classifyWrite(name, args, ctx) {
  const cwd = ctx.cwd
  const roots = scratchRoots(cwd)
  const filePath = args?.file_path ?? args?.path
  if (typeof filePath !== 'string' || !filePath.trim()) {
    return ask('write', `调用 ${name} 但无法识别目标路径`, `${name} without a readable file_path`)
  }
  if (isScratchPath(filePath, cwd, roots)) return allow()
  const shown = path.resolve(cwd, filePath)
  return ask('write', `写入工作区文件 ${shown}`, `write outside ._docs/._temp: ${shown}`)
}

function classifyPatch(args, ctx) {
  const cwd = ctx.cwd
  const roots = scratchRoots(cwd)
  const input = args?.input ?? args?.patch
  const paths = extractPatchPaths(input)
  if (paths.length === 0) return ask('write', '应用补丁（未识别到目标文件）', 'apply_patch without recognizable file headers')
  const deletes = paths.filter(p => p.op === 'Delete')
  if (deletes.length > 0) {
    return ask('delete', `删除文件 ${deletes.map(p => p.path).join(', ')}`, `apply_patch deletes: ${deletes.map(p => p.path).join(', ')}`)
  }
  const outside = paths.filter(p => !isScratchPath(p.path, cwd, roots))
  if (outside.length > 0) {
    return ask('write', `改写工作区文件 ${outside.map(p => p.path).join(', ')}`, `apply_patch outside ._docs/._temp: ${outside.map(p => p.path).join(', ')}`)
  }
  return allow()
}

// ---------------------------------------------------------------------------
// Shell parsing
// ---------------------------------------------------------------------------

/**
 * Split a command string at top-level statement/list/pipeline separators.
 * Quoted regions are kept intact. `>&1` style redirections do not split.
 */
export function splitTopLevel(command) {
  const parts = []
  let cur = ''
  let quote = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      cur += ch
      if (ch === quote) {
        if (quote === "'" && command[i + 1] === "'") {
          cur += command[++i]
          continue
        }
        if (i > 0 && (command[i - 1] === '`' || (quote === '"' && command[i - 1] === '\\'))) continue
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      cur += ch
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      cur += ch + command[++i]
      continue
    }
    if (ch === '`' && i + 1 < command.length) {
      cur += ch + command[++i]
      continue
    }
    if (ch === '\n' || ch === '\r' || ch === ';') {
      parts.push(cur); cur = ''
      continue
    }
    if (ch === '|') {
      parts.push(cur); cur = ''
      if (command[i + 1] === '|') i++
      continue
    }
    if (ch === '&') {
      if (command[i + 1] === '&') {
        parts.push(cur); cur = ''
        i++
        continue
      }
      // part of a redirection such as 2>&1
      let j = cur.length - 1
      while (j >= 0 && (cur[j] === ' ' || cur[j] === '\t')) j--
      if (j >= 0 && cur[j] === '>') {
        cur += ch
        continue
      }
      parts.push(cur); cur = ''
      continue
    }
    cur += ch
  }
  parts.push(cur)
  return parts.map(s => s.trim()).filter(Boolean)
}

/** Tokenize one segment, stripping quotes. */
export function splitArgs(segment) {
  const tokens = []
  let cur = ''
  let quote = null
  let has = false
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (quote) {
      if (ch === quote) {
        if (quote === "'" && segment[i + 1] === "'") { cur += "'"; i++; continue }
        if (i > 0 && (segment[i - 1] === '`' || (quote === '"' && segment[i - 1] === '\\'))) { cur += ch; continue }
        quote = null
        continue
      }
      cur += ch
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; has = true; continue }
    if (ch === '`' && i + 1 < segment.length) { cur += segment[++i]; has = true; continue }
    if (/\s/.test(ch)) {
      if (has || cur) { tokens.push(cur); cur = ''; has = false }
      continue
    }
    cur += ch
    has = true
  }
  if (has || cur) tokens.push(cur)
  return tokens
}

/** Remove quoted text (outside-of-quotes "skeleton") for syntax checks. */
function skeletonOf(command) {
  let out = ''
  let quote = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
      if (quote) {
      if (ch === quote) {
        if (quote === "'" && command[i + 1] === "'") { i++; continue }
        if (i > 0 && (command[i - 1] === '`' || (quote === '"' && command[i - 1] === '\\'))) continue
        quote = null
      }
      out += ' '
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ' '; continue }
    out += ch
  }
  return out
}

/** Scan unquoted/double-quoted regions for executable subexpressions. */
function hasExecutableSubexpression(command) {
  let quote = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      // PowerShell and bash both expand $(...) and backticks inside double quotes.
      if (quote === '"' && (ch === '`' || (ch === '$' && command[i + 1] === '(') || (ch === '@' && command[i + 1] === '('))) return true
      if (ch === quote) {
        if (quote === "'" && command[i + 1] === "'") { i++; continue }
        if (i > 0 && (command[i - 1] === '`' || (quote === '"' && command[i - 1] === '\\'))) continue
        quote = null
      }
      continue
    }
    if (ch === "'") { quote = "'"; continue }
    if (ch === '"') { quote = '"'; continue }
    if (ch === '`') return true
    if (ch === '$' && command[i + 1] === '(') return true
    if (ch === '@' && command[i + 1] === '(') return true
  }
  return false
}

/**
 * Pull output redirections out of a segment. Returns { text, targets } where
 * text has the redirection clauses removed.
 */
export function extractRedirections(segment) {
  let text = ''
  const targets = []
  let quote = null
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (quote) {
      text += ch
      if (ch === quote) {
        if (quote === "'" && segment[i + 1] === "'") { text += segment[++i]; continue }
        if (i > 0 && (segment[i - 1] === '`' || (quote === '"' && segment[i - 1] === '\\'))) continue
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; text += ch; continue }
    if (ch === '>') {
      // Strip a preceding fd digit (2>, *>) from the command text.
      const m = text.match(/(\d+|\*)\s*$/)
      if (m) text = text.slice(0, m.index)
      let j = i + 1
      if (segment[j] === '>') j++
      while (j < segment.length && (segment[j] === ' ' || segment[j] === '\t')) j++
      let target = ''
      if (segment[j] === '&') {
        target = '&'
        j++
        while (j < segment.length && /[0-9]/.test(segment[j])) target += segment[j++]
      } else if (segment[j] === '"' || segment[j] === "'") {
        const q = segment[j++]
        while (j < segment.length && segment[j] !== q) target += segment[j++]
        j++
      } else {
        while (j < segment.length && !/[\s;|&<>]/.test(segment[j])) target += segment[j++]
      }
      targets.push(target)
      i = j - 1
      text = text.replace(/\s+$/, '') + ' '
      continue
    }
    if (ch === '<') {
      // Input redirection / here-string: harmless on its own, strip the operator.
      let j = i + 1
      if (segment[j] === '<') j++
      while (j < segment.length && (segment[j] === ' ' || segment[j] === '\t')) j++
      if (segment[j] === '"' || segment[j] === "'") {
        const q = segment[j++]
        while (j < segment.length && segment[j] !== q) j++
        j++
      } else {
        while (j < segment.length && !/[\s;|&<>]/.test(segment[j])) j++
      }
      i = j - 1
      continue
    }
    text += ch
  }
  return { text: text.trim(), targets }
}

// ---------------------------------------------------------------------------
// Command validators
// ---------------------------------------------------------------------------

const PS_READONLY_CMDLETS = new Set([
  'get-childitem', 'get-content', 'get-item', 'get-itemproperty', 'get-itempropertyvalue', 'get-location',
  'get-process', 'get-service', 'get-date', 'get-command', 'get-help', 'get-member', 'get-variable',
  'get-filehash', 'get-acl', 'get-ciminstance', 'get-wmiobject', 'get-computerinfo', 'get-psdrive',
  'get-module', 'get-executionpolicy', 'get-host', 'get-culture', 'get-uiculture', 'get-timezone',
  'get-netipaddress', 'get-netadapter', 'get-netroute', 'get-dnsclientserveraddress', 'get-nettcpconnection',
  'get-netfirewallprofile', 'get-volume', 'get-disk', 'get-partition', 'get-physicaldisk',
  'get-eventlog', 'get-winevent', 'get-hotfix', 'get-appxpackage', 'get-localuser', 'get-localgroupmember',
  'get-scheduledtask', 'get-scheduledtaskinfo', 'get-mppreference', 'get-alias', 'get-psprovider',
  'get-formatdata', 'get-uptime', 'get-random', 'get-unique', 'get-friendlyname',
  'test-path', 'resolve-path', 'split-path', 'join-path',
  'convertto-json', 'convertfrom-json', 'convertto-csv', 'convertfrom-csv', 'convertto-xml', 'convertto-html',
  'format-table', 'format-list', 'format-wide', 'format-custom',
  'out-string', 'out-host', 'out-default', 'out-null', 'out-gridview',
  'write-output', 'write-host', 'write-information', 'write-verbose', 'write-debug',
  'select-string',
  'select-object', 'where-object', 'sort-object', 'group-object', 'measure-object', 'compare-object',
  'start-sleep', 'get-error', 'get-errorvariable', 'get-history',
])

const PS_ALIASES = new Set([
  'ls', 'dir', 'cat', 'type', 'gc', 'gci', 'gi', 'gp', 'gps', 'gsv', 'gl', 'gm', 'gv', 'gcm', 'gci',
  'pwd', 'echo', 'write', 'sls', 'select', 'where', '?', 'sort', 'group', 'measure', 'compare', 'diff',
  'sleep', 'gdr', 'gci', 'man', 'help', 'history', 'ps', 'cd',
])
// `cd` / `ps` / `history` are aliases of Set-Location / Get-Process / Get-History.
const PS_LOCATION_ALIASES = new Set(['cd', 'chdir', 'sl', 'pushd', 'popd'])

const READONLY_EXTERNALS = new Set([
  'ls', 'dir', 'cat', 'type', 'head', 'tail', 'pwd', 'whoami', 'hostname', 'ipconfig', 'netstat',
  'systeminfo', 'ver', 'date', 'uname', 'wc', 'stat', 'file', 'which', 'where', 'grep', 'rg', 'find',
  'findstr', 'tree', 'sort', 'echo',
])

function basenameOf(token) {
  const b = token.split(/[\\/]/).pop() ?? token
  return b.toLowerCase().replace(/\.(exe|cmd|bat|com)$/i, '')
}

function checkScript(tokens, kind, ctx) {
  const cwd = ctx.cwd
  const roots = scratchRoots(cwd)
  const rest = tokens.slice(1)
  if (kind === 'python') {
    if (rest.length === 1 && (rest[0] === '--version' || rest[0] === '-V')) return true
    const allowedWithValue = new Set(['-X'])
    const allowedFlags = new Set(['-u', '-B', '-O', '-OO', '-s', '-E', '-I', '-q'])
    let i = 0
    while (i < rest.length && rest[i].startsWith('-')) {
      if (allowedFlags.has(rest[i])) { i++; continue }
      if (allowedWithValue.has(rest[i])) { i += 2; continue }
      return false
    }
    const script = rest[i]
    if (!script || !/\.pyw?$/i.test(script)) return false
    return isScratchPath(script, cwd, roots)
  }
  if (kind === 'node') {
    if (rest.length === 1 && (rest[0] === '--version' || rest[0] === '-v')) return true
    let testMode = false
    let i = 0
    while (i < rest.length && rest[i].startsWith('-')) {
      const f = rest[i]
      if (f === '--test') { testMode = true; i++; continue }
      if (f === '--no-warnings' || f === '--enable-source-maps' || f === '--test-reporter' || f === '--test-name-pattern') {
        i += f === '--no-warnings' || f === '--enable-source-maps' ? 1 : 2
        continue
      }
      return false
    }
    if (testMode) {
      const args = rest.slice(i)
      if (args.length === 0) return false
      return args.every(a => !a.startsWith('-') && isScratchPath(a, cwd, roots))
    }
    const script = rest[i]
    if (!script || !/\.(mjs|cjs|js)$/i.test(script)) return false
    return isScratchPath(script, cwd, roots)
  }
  if (kind === 'pwsh') {
    let i = 0
    let fileMode = false
    while (i < rest.length && rest[i].startsWith('-')) {
      const f = rest[i].toLowerCase()
      if (f === '-file') { fileMode = true; i++; break }
      if (f === '-noprofile' || f === '-noninteractive' || f === '-nologo') { i++; continue }
      if (f === '-executionpolicy') { i += 2; continue }
      return false
    }
    if (!fileMode) return false
    const script = rest[i]
    if (!script || !/\.ps1$/i.test(script)) return false
    return isScratchPath(script, cwd, roots)
  }
  return false
}

function checkReadOnlyExternal(name, args) {
  if (name === 'rg' || name === 'ripgrep') {
    return !args.some(a => a === '--pre' || a.startsWith('--pre=') || a === '--pre-glob' || a.startsWith('--pre-glob=') || a === '--hostname-bin')
  }
  if (name === 'find') {
    return !args.some(a => ['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls'].includes(a))
  }
  if (name === 'tree') {
    return !args.some(a => a === '-o' || a.startsWith('--output') || (process.platform !== 'win32' && a === '/o'))
  }
  if (name === 'sort') {
    return !args.some(a => a === '-o' || a.startsWith('--output') || (a.startsWith('-o') && a.length > 2))
  }
  if (name === 'hostname') {
    return args.every(a => ['-I', '-i', '-s', '-f', '-d', '--fqdn', '--ip-address', '--short', '--long', '--domain', '--all-ip-addresses'].includes(a))
  }
  if (name === 'date') {
    return !args.some(a => a === '-s' || a.startsWith('--set') || (a.startsWith('-s') && a.length > 2))
  }
  return true
}

function checkNetwork(tokens, name) {
  const args = tokens.slice(1)
  const isCurl = name === 'curl'
  if (isCurl) {
    const bad = ['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '-F', '--form', '--form-string',
      '-T', '--upload-file', '-o', '--output', '-O', '--remote-name', '-K', '--config', '--json', '--url-query', '--ftp-create-dirs',
      '-D', '--dump-header', '-c', '--cookie-jar', '--trace', '--trace-ascii', '--stderr', '--libcurl', '--output-dir', '--etag-save', '--hsts']
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-X' || a === '--request') {
        const v = (args[i + 1] ?? '').toUpperCase()
        if (v !== 'GET' && v !== 'HEAD') return false
        i++
        continue
      }
      if (a.startsWith('-X') && a.length > 2) {
        const v = a.slice(2).toUpperCase()
        if (v !== 'GET' && v !== 'HEAD') return false
        continue
      }
      if (a.startsWith('-X') && a.length > 2) {
        const v = a.slice(2).toUpperCase()
        if (v !== 'GET' && v !== 'HEAD') return false
        continue
      }
      if (bad.some(b => a === b || (b.length > 2 && a.startsWith(b + '=')) || (b === '--data' && a.startsWith('--data')))) return false
    }
    return true
  }
  // Invoke-RestMethod / Invoke-WebRequest
  for (let i = 0; i < args.length; i++) {
    const a = args[i].toLowerCase()
    if (a === '-method' || a === '-custommethod') {
      const v = (args[i + 1] ?? '').toLowerCase()
      if (v !== 'get' && v !== 'head') return false
      i++
      continue
    }
    if (a.startsWith('-method')) {
      const v = a.slice('-method'.length).replace(/^[:=]/, '')
      if (v !== 'get' && v !== 'head') return false
      continue
    }
    if (['-body', '-infile', '-outfile', '-form', '-uploadfile', '-sessionvariable', '-websession', '-certificate', '-sslcertificate'].includes(a)) return false
  }
  return true
}

function checkGit(tokens) {
  const args = tokens.slice(1)
  if (args.some(a => a === '--output' || a.startsWith('--output='))) return false
  let i = 0
  while (i < args.length) {
    const a = args[i]
    if (a === '-C' || a === '--git-dir' || a === '--work-tree') { i += 2; continue }
    if (['--no-pager', '-P', '--bare', '--no-replace-objects', '--literal-pathspecs', '--no-optional-locks'].includes(a)) { i++; continue }
    if (a.startsWith('-')) return false
    break
  }
  if (i >= args.length) return false
  const sub = args[i].toLowerCase()
  const rest = args.slice(i + 1)
  if (args.some(a => a === '-c' || a.startsWith('--exec-path') || a.startsWith('--config-env') || a.startsWith('--upload-pack') || a.startsWith('--receive-pack'))) return false
  switch (sub) {
    case 'status': case 'log': case 'diff': case 'show': case 'rev-parse': case 'ls-files': case 'ls-remote':
    case 'blame': case 'shortlog': case 'describe': case 'cat-file': case 'show-ref': case 'for-each-ref':
    case 'grep': case 'rev-list': case 'merge-base': case 'name-rev': case 'whatchanged': case 'count-objects':
    case 'check-ignore': case 'check-attr': case 'version': case 'help':
      return true
    case 'fsck':
      return !rest.includes('--lost-found')
    case 'branch': {
      const listish = rest.some(a => a === '--list' || a === '-l')
      const allowedPrefixes = ['-a', '-r', '-v', '-vv', '--list', '--show-current', '--all', '--remotes', '--verbose',
        '--sort', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--format', '--column', '--no-column',
        '--color', '--no-color', '--abbrev', '--ignore-case', '-i', '--omit-empty']
      const mutating = ['-d', '-D', '-m', '-M', '-c', '-C', '--delete', '--move', '--copy', '--edit-description', '--set-upstream-to', '--unset-upstream', '--track', '--no-track', '-u', '-f', '--force']
      for (const a of rest) {
        if (mutating.some(m => a === m || a.startsWith(m + '='))) return false
        if (a.startsWith('-')) {
          if (!allowedPrefixes.some(p => a === p || a.startsWith(p + '='))) return false
        }
      }
      if (!listish && rest.some(a => !a.startsWith('-'))) return false
      return true
    }
    case 'tag': {
      const listish = rest.some(a => a === '--list' || a === '-l')
      const allowed = ['-l', '--list', '-n', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format', '--column', '--no-column', '--color', '--no-color', '--ignore-case', '-i']
      for (const a of rest) {
        if (a.startsWith('-')) {
          if (!allowed.some(p => a === p || a.startsWith(p + '='))) return false
        }
      }
      if (!listish && rest.some(a => !a.startsWith('-'))) return false
      return true
    }
    case 'config': {
      const flags = rest.filter(a => a.startsWith('-'))
      const positionals = []
      for (let k = 0; k < rest.length; k++) {
        const a = rest[k]
        if (a === '-f' || a === '--file' || a === '--blob') { k++; continue }
        if (!a.startsWith('-')) positionals.push(a)
      }
      const readFlag = flags.some(a => ['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l', '--show-origin', '--show-scope'].includes(a) || a.startsWith('--get-regexp'))
      const writeFlag = flags.some(a => ['--unset', '--unset-all', '--add', '--replace-all', '--edit', '-e', '--rename-section', '--remove-section', '--fixed-value'].includes(a) || a.startsWith('--unset'))
      if (!readFlag || writeFlag) return false
      const getKeys = flags.filter(a => ['--get', '--get-all', '--get-regexp', '--get-urlmatch'].includes(a))
      if (getKeys.length > 0 && positionals.length !== 1) return false
      return true
    }
    case 'stash':
      return rest.length >= 1 && ['list', 'show'].includes(rest[0])
    case 'remote': {
      if (rest.length === 0) return true
      if (rest.every(a => a === '-v' || a === '--verbose')) return true
      return ['show', 'get-url'].includes(rest[0])
    }
    case 'reflog':
      return rest.length === 0 || rest[0] === 'show'
    case 'worktree':
      return rest[0] === 'list'
    case 'submodule':
      return rest[0] === 'status' || rest[0] === 'summary'
    default:
      return false
  }
}

function checkGh(tokens) {
  const args = tokens.slice(1)
  if (args.length === 0) return false
  if (args[0] === '--version' || args[0] === '-v') return true
  const sub = args[0].toLowerCase()
  const rest = args.slice(1)
  if (sub === 'auth') return rest[0] === 'status'
  if (sub === 'search') return rest.length > 0
  if (sub === 'api') {
    let hasEndpoint = false
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]
      if (a === '-X' || a === '--method') {
        const v = (rest[i + 1] ?? '').toUpperCase()
        if (v !== 'GET' && v !== 'HEAD') return false
        i++
        continue
      }
      if (a.startsWith('-X') && a.length > 2) {
        const v = a.slice(2).toUpperCase()
        if (v !== 'GET' && v !== 'HEAD') return false
        continue
      }
      if (a.startsWith('--method=')) {
        const v = a.slice('--method='.length).toUpperCase()
        if (v !== 'GET' && v !== 'HEAD') return false
        continue
      }
      if (['-f', '--raw-field', '-F', '--field', '--input', '--form'].includes(a) || a.startsWith('-f') || a.startsWith('-F') || a.startsWith('--field=') || a.startsWith('--raw-field=') || a.startsWith('--input=') || a.startsWith('--form=')) return false
      if (a === '--jq' || a === '-q' || a === '-H' || a === '--header' || a === '--cache' || a === '-p' || a === '--preview') { i++; continue }
      if (a.startsWith('-')) continue
      hasEndpoint = true
    }
    return hasEndpoint
  }
  const readOnly = {
    repo: ['view', 'list'],
    pr: ['view', 'list', 'status', 'diff', 'checks'],
    issue: ['view', 'list', 'status'],
    run: ['view', 'list'],
    release: ['view', 'list'],
    workflow: ['view', 'list'],
    label: ['list', 'view'],
    milestone: ['list', 'view'],
  }
  return (readOnly[sub] ?? []).includes(rest[0])
}

function checkPackageManager(name, args) {
  if (name === 'pip' || name === 'pip3') {
    if (args.length === 0) return false
    if (['--version', '-V'].includes(args[0])) return true
    return ['list', 'show', 'freeze', 'check', 'inspect'].includes(args[0])
  }
  if (args.length === 0) return false
  const a0 = args[0]
  if (['--version', '-v', '--help', '-h'].includes(a0)) return true
  if (['ls', 'list', 'view', 'info', 'show', 'outdated', 'why', 'explain', 'root', 'prefix', 'bin', 'doctor', 'audit', 'search'].includes(a0)) return true
  if (a0 === 'config') return ['get', 'list', 'ls'].includes(args[1])
  return false
}

function validateSegment(segment, ctx) {
  const { text, targets } = extractRedirections(segment)
  // Output redirections: only null devices or scratch paths.
  for (const t of targets) {
    const raw = (t ?? '').trim()
    if (!raw) return { ok: false, why: '无法解析重定向目标' }
    if (NULL_TARGETS.has(raw.toLowerCase())) continue
    if (isScratchPath(stripQuotes(raw), ctx.cwd)) continue
    return { ok: false, why: `输出重定向到工作区文件 ${raw}` }
  }
  if (!text) return { ok: true, readOnly: true }
  const skel = skeletonOf(text)
  if (/[{}()]/.test(skel)) return { ok: false, why: '包含脚本块、子表达式或括号内嵌套命令' }
  const tokens = splitArgs(text)
  if (tokens.length === 0) return { ok: true, readOnly: true }
  const rawName = tokens[0]
  const name = basenameOf(rawName)
  const args = tokens.slice(1)

  const isBash = ctx.shell === 'bash'
  if (!isBash && PS_LOCATION_ALIASES.has(name)) return { ok: false, why: `切换目录或改变会话位置的命令 ${rawName}` }
  if (!isBash && (PS_READONLY_CMDLETS.has(name) || PS_ALIASES.has(name))) {
    if ((name === 'get-content' || name === 'gc' || name === 'cat' || name === 'type') && args.some(a => a === '-Wait' || a === '-wait')) {
      return { ok: false, why: '持续等待的命令（-Wait）' }
    }
    return { ok: true, readOnly: true }
  }
  if (name === 'git') {
    return checkGit(tokens) ? { ok: true, readOnly: true } : { ok: false, why: `git 写操作或未知子命令：${text.slice(0, 80)}` }
  }
  if (name === 'gh') {
    return checkGh(tokens) ? { ok: true, readOnly: true } : { ok: false, why: `gh 写操作或未知子命令：${text.slice(0, 80)}` }
  }
  if (name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'pip' || name === 'pip3') {
    return checkPackageManager(name, args) ? { ok: true, readOnly: true } : { ok: false, why: `包管理器可能修改环境或执行脚本：${text.slice(0, 80)}` }
  }
  if (name === 'python' || name === 'python3' || name === 'py') {
    return checkScript(tokens, 'python', ctx) ? { ok: true, readOnly: true } : { ok: false, why: 'Python 只允许运行 ._docs/._temp 内的脚本文件，禁止内联 -c/-m' }
  }
  if (name === 'node' || name === 'nodejs') {
    return checkScript(tokens, 'node', ctx) ? { ok: true, readOnly: true } : { ok: false, why: 'Node 只允许运行 ._docs/._temp 内的脚本文件，禁止 -e/--eval/--import' }
  }
  if (name === 'pwsh' || name === 'powershell') {
    return checkScript(tokens, 'pwsh', ctx) ? { ok: true, readOnly: true } : { ok: false, why: 'PowerShell 只允许 -File 运行 ._temp 内的 .ps1 脚本' }
  }
  if (name === 'curl' || name === 'invoke-restmethod' || name === 'irm' || name === 'invoke-webrequest' || name === 'iwr') {
    return checkNetwork(tokens, name) ? { ok: true, readOnly: true } : { ok: false, why: '网络请求仅允许只读 GET/HEAD，禁止上传或写出文件' }
  }
  if (READONLY_EXTERNALS.has(name)) {
    return checkReadOnlyExternal(name, args) ? { ok: true, readOnly: true } : { ok: false, why: `命令参数可能写入文件或修改系统：${text.slice(0, 80)}` }
  }
  return { ok: false, why: `非只读白名单命令：${rawName}` }
}

/**
 * Classify a shell command. Allowed only when every pipeline/statement segment
 * is positively recognised as read-only or scratch-scoped.
 */
export function classifyShell(toolName, command, ctx) {
  if (typeof command !== 'string' || !command.trim()) {
    return ask('shell', `${toolName} 命令为空或无法读取`, `${toolName} without readable command`)
  }
  const summary = `执行 shell 命令：${oneLine(command)}`
  if (hasExecutableSubexpression(command)) {
    return ask('shell', summary, 'shell command contains executable subexpression or backtick')
  }
  const skel = skeletonOf(command)
  if (/[{}()]/.test(skel)) {
    return ask('shell', summary, 'shell command contains script block, parentheses or nested expression')
  }
  const segments = splitTopLevel(command)
  if (segments.length === 0) return ask('shell', summary, 'empty shell command')
  for (const seg of segments) {
    const res = validateSegment(seg, { cwd: ctx.cwd, shell: toolName })
    if (!res.ok) {
      return ask('shell', summary, `${res.why}（分段：${oneLine(seg)}）`)
    }
  }
  return allow()
}

function oneLine(s, max = 100) {
  const t = String(s).replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * @param {string} name tool name
 * @param {unknown} args tool arguments
 * @param {{cwd: string}} ctx session context (cwd = session working directory)
 */
export function classifyToolCall(name, args, ctx) {
  const cwd = ctx?.cwd ?? process.cwd()
  const a = (args && typeof args === 'object') ? args : {}
  if (typeof name !== 'string' || !name) {
    return ask('unknown', '未知工具调用', 'missing tool name')
  }
  if (SAFE_TOOLS.has(name)) {
    if (name === 'decompress' && a.toFile) {
      return isScratchPath(String(a.toFile), cwd) ? allow() : ask('write', `解压写出到 ${path.resolve(cwd, String(a.toFile))}`, 'decompress toFile outside ._docs/._temp')
    }
    return allow()
  }
  if (SCRATCH_WRITE_TOOLS.has(name)) return classifyWrite(name, a, { cwd })
  if (name === 'apply_patch') return classifyPatch(a, { cwd })
  if (name === 'pwsh' || name === 'bash') return classifyShell(name, a.command, { cwd })
  return ask('unknown', `调用未在总览者白名单中的工具 ${name}`, `tool not recognised as read-only/scratch: ${name}`)
}
