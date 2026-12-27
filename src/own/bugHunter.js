'use strict';
/**
 * Bug Hunter tools (Marina own, MIT, zero deps): clean-room adversarial bug/security
 * scanning with recon, verification hints, diff-scoped scanning and reporting.
 * Static heuristics produce candidates for an agent/human to verify; no code is auto-edited.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { text, errResult, insideAnyRoot } = require('./filesystem');
const { safeWriteText } = require('./safeFs');
const { getHome } = require('../config');

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', '.vscode', 'coverage',
  '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.serena', '.marina', 'target', 'bin', 'obj', '.terraform', '.gradle', '.tox',
]);
const TEXT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '.java', '.kt', '.kts',
  '.go', '.cs', '.rb', '.php', '.rs', '.swift', '.scala', '.lua', '.c', '.h', '.cc', '.cpp',
  '.hpp', '.vue', '.svelte', '.html', '.htm', '.json', '.jsonc', '.md', '.mdx', '.txt', '.rst',
  '.yml', '.yaml', '.toml', '.sh', '.bash', '.ps1', '.sql', '.graphql', '.gql', '.xml',
]);
const SEVERITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
const MAX_FILE_BYTES = 500000;
const MAX_FILES = 6000;

function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function rootsOf(cfg, ctx) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()];
  return raw.map((r) => path.resolve(String(r)));
}
function inside(p, roots) { return insideAnyRoot(p, roots); }
function normRel(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''); }
function isTextFile(name) {
  if (TEXT_EXTS.has(path.extname(name).toLowerCase())) return true;
  return ['dockerfile', 'makefile'].includes(name.toLowerCase());
}
function lineOfIndex(content, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < content.length; i++) if (content[i] === '\n') line++;
  return line;
}
function findingId(rule, rel, line) {
  return 'bh_' + crypto.createHash('sha1').update(rule + '|' + rel + '|' + line).digest('hex').slice(0, 10);
}
function maskSecretLine(line) {
  return String(line).replace(/(['"`])([^'"`]{4,})\1/g, '$1[redacted]$1')
    .replace(/\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{16,})\b/g, '[redacted]');
}
function isCommentLine(line) { return /^\s*(?:\/\/|#|\/\*|\*)/.test(line); }

const SECRET_ASSIGN_RE = /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|private[_-]?key|client[_-]?secret)\b\s*[:=]\s*(['"`])([^'"`\n]{6,})\2/i;
const SECRET_TOKEN_RE = /\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{16,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;
const SAFE_SECRET_RE = /(?:process\.env|import\.meta\.env|\$\{|example|sample|placeholder|changeme|change[_-]?me|your[_-]|redacted|dummy|fake[_-]|test[_-]?only|^<.*>$)/i;

function scanContent(rel, content) {
  const findings = [];
  const seen = new Set();
  function add(rule, category, severity, line, message, fixHint, snippet, confidence) {
    const key = rule + '|' + line;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      id: findingId(rule, rel, line), rule, category, severity,
      path: rel, line, message, fixHint,
      snippet: String(snippet == null ? '' : snippet).trim().slice(0, 320),
      confidence: confidence || 'medium',
    });
  }
  const lines = String(content == null ? '' : content).split(/\r?\n/);
  const isDoc = /\.(?:md|mdx|txt|rst)$/i.test(rel || '');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 4000) continue;
    const ln = i + 1;
    const comment = isCommentLine(line);

    // Secrets are checked even in comments/markdown because leaked credentials can hide there.
    const sm = SECRET_ASSIGN_RE.exec(line);
    if (sm && !SAFE_SECRET_RE.test(sm[3]) && !/process\.env|import\.meta\.env/.test(line)) {
      add('hardcoded-secret', 'secret', 'high', ln,
        'Possible hardcoded secret assigned to "' + sm[1] + '"',
        'Move the value to an environment variable or secret file, rotate it if committed, and never hardcode credentials.',
        maskSecretLine(line), 'high');
    }
    if (SECRET_TOKEN_RE.test(line)) {
      add('hardcoded-token', 'secret', 'critical', ln,
        'Possible hardcoded access token / private key material',
        'Remove and rotate the token/key; load it from a secret source.',
        maskSecretLine(line), 'high');
    }
    const tm = /\b(TODO|FIXME|HACK|XXX)\b/.exec(line);
    if (tm) add('todo-marker', 'maintainability', 'info', ln, 'Unresolved ' + tm[1] + ' marker', 'Track or resolve the marker.', line, 'high');

    if (comment || isDoc) continue;

    if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line)) {
      add('dynamic-code-execution', 'injection', 'critical', ln,
        'Dynamic code execution via eval/new Function',
        'Avoid eval/new Function; parse data or use an allowlisted dispatch table.', line, 'high');
    }
    if (/\bexec(?:Sync)?\s*\(/.test(line) && (/[+`]|\$\{|req\.|request\.|params\.|query\.|body\./.test(line))) {
      add('command-injection', 'injection', 'high', ln,
        'Shell command execution with dynamic input',
        'Use execFile/spawn with an argument array, validate inputs with an allowlist, and avoid shell interpolation.', line, 'medium');
    }
    if (/\b(?:query|execute|raw)\s*\(\s*(?:['"`][^'"`]*(?:select|insert|update|delete|where|from)[^'"`]*['"`]\s*\+|`[^`]*(?:select|insert|update|delete|where|from)[^`]*\$\{)/i.test(line)) {
      add('sql-injection', 'injection', 'critical', ln,
        'SQL query built with string concatenation/interpolation',
        'Use parameterized queries / placeholders instead of concatenating values into SQL.', line, 'high');
    }
    if (/\b(?:readFile|readFileSync|createReadStream|sendFile|writeFile|writeFileSync)\s*\([^)]*(?:\+|`|\$\{|req\.|request\.|params\.|query\.|body\.)/.test(line)) {
      add('path-injection', 'path', 'high', ln,
        'File path built from dynamic input',
        'Resolve the path against an allowed root, normalize it and reject traversal; prefer an allowlist of files.', line, 'medium');
    }
    const ih = /\.innerHTML\s*=\s*(.+)$/.exec(line);
    if (ih) {
      const rhs = ih[1].trim();
      if (!/^['"`][^'"`$+]*['"`]\s*;?\s*$/.test(rhs) && !/^''|^""|^``/.test(rhs)) {
        add('xss-innerhtml', 'xss', 'high', ln,
          'innerHTML assigned a dynamic value',
          'Use textContent or sanitize the value with a vetted HTML sanitizer.', line, 'medium');
      }
    }
    if (/\bdocument\.write\s*\(/.test(line) && (/[+`]|\$\{|req\.|request\.|params\.|query\.|body\./.test(line))) {
      add('xss-document-write', 'xss', 'high', ln, 'document.write with dynamic content',
        'Avoid document.write; construct DOM nodes with textContent.', line, 'medium');
    }
    if (/rejectUnauthorized\s*:\s*false/.test(line)) {
      add('tls-verification-disabled', 'tls', 'high', ln, 'TLS certificate verification disabled',
        'Do not set rejectUnauthorized:false; configure a trusted CA instead.', line, 'high');
    }
    if (/createHash\s*\(\s*['"](?:md5|sha1)['"]\s*\)/i.test(line)) {
      add('weak-hash', 'crypto', 'medium', ln, 'Weak hash algorithm (MD5/SHA1)',
        'Use SHA-256+ for integrity or a password KDF (argon2/scrypt/bcrypt) for passwords.', line, 'high');
    }
    if (/Math\.random\s*\(/.test(line) && /token|secret|password|passwd|api[_-]?key|session|otp|nonce|salt|reset|csrf/i.test(line)) {
      add('insecure-random', 'crypto', 'medium', ln, 'Math.random used in a security-sensitive context',
        'Use crypto.randomBytes / crypto.getRandomValues for tokens and secrets.', line, 'medium');
    }
    if (/[!=]==?\s*NaN\b|\bNaN\s*[!=]==?/.test(line)) {
      add('nan-comparison', 'logic', 'medium', ln, 'Comparison with NaN never works as expected',
        'Use Number.isNaN(value) or Object.is(value, NaN).', line, 'high');
    }
    if (/\b(?:if|while)\s*\(\s*[A-Za-z_$][\w$.]*\s*=\s*(?!=)/.test(line)) {
      add('assignment-in-condition', 'logic', 'medium', ln, 'Assignment used inside a condition',
        'Use === for comparison, or add explicit parentheses if assignment is intended.', line, 'medium');
    }
    if (/^\s*debugger\s*;?\s*$/.test(line)) {
      add('debugger-statement', 'debug', 'low', ln, 'Leftover debugger statement', 'Remove debugger statements before shipping.', line, 'high');
    }
  }
  // Multiline empty catch detection: catch (...) { } / catch { /* ignore */ }
  const catchRe = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/|\s)*\}/g;
  let cm;
  while ((cm = catchRe.exec(content)) !== null) {
    const ln = lineOfIndex(content, cm.index);
    add('empty-catch', 'error-handling', 'medium', ln, 'Empty catch block silently swallows errors',
      'Handle, log or rethrow the error (or explicitly document why it is safe to ignore).',
      'catch (...) { }', 'high');
  }
  return findings;
}

function collectTargets(roots, cfg, projectDir, pathArg, explicitFiles) {
  const maxFiles = clamp((cfg && cfg.maxFiles) || MAX_FILES, 1, 20000);
  const urlOf = (abs) => {
    for (const r of roots) {
      const rel = path.relative(r, abs);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return normRel(rel);
    }
    return normRel(path.relative(projectDir || roots[0], abs));
  };
  const results = [];
  const seen = new Set();
  function addFile(abs) {
    if (results.length >= maxFiles) return;
    let realAbs = abs;
    try { realAbs = path.resolve(abs); } catch (_) { return; }
    if (!inside(realAbs, roots)) return;
    const key = realAbs.toLowerCase();
    if (seen.has(key)) return;
    let st; try { st = fs.statSync(realAbs); } catch (_) { return; }
    if (!st.isFile() || st.size <= 0 || st.size > MAX_FILE_BYTES) return;
    if (!isTextFile(path.basename(realAbs))) return;
    let content; try { content = fs.readFileSync(realAbs, 'utf8'); } catch (_) { return; }
    if (content.indexOf('\u0000') >= 0) return;
    seen.add(key);
    results.push({ abs: realAbs, rel: urlOf(realAbs), content });
  }
  if (explicitFiles) {
    for (const f of explicitFiles) addFile(f);
    return results;
  }
  function walk(dir) {
    if (results.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        walk(abs);
      } else if (ent.isFile()) addFile(abs);
    }
  }
  if (pathArg) {
    const raw = String(pathArg).trim();
    const target = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(projectDir || roots[0], raw);
    if (!inside(target, roots)) return null;
    let st; try { st = fs.statSync(target); } catch (_) { return []; }
    if (st.isFile()) addFile(target); else if (st.isDirectory()) walk(target);
    return results;
  }
  for (const r of roots) { try { if (fs.existsSync(r) && fs.statSync(r).isDirectory()) walk(r); } catch (_) { /* skip */ } }
  return results;
}

function filterFindings(findings, opts = {}) {
  let out = findings.slice();
  const min = opts.minSeverity && SEVERITY_ORDER.includes(String(opts.minSeverity)) ? String(opts.minSeverity) : 'low';
  const minW = SEVERITY_WEIGHT[min];
  if (opts.includeInfo === true) { /* keep info */ } else if (min === 'low') out = out.filter((f) => f.severity !== 'info');
  out = out.filter((f) => SEVERITY_WEIGHT[f.severity] >= minW);
  if (opts.severity) {
    const want = new Set(String(opts.severity).split(',').map((s) => s.trim().toLowerCase()));
    out = out.filter((f) => want.has(f.severity));
  }
  if (opts.categories) {
    const cats = new Set((Array.isArray(opts.categories) ? opts.categories : String(opts.categories).split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean));
    if (cats.size) out = out.filter((f) => cats.has(String(f.category).toLowerCase()));
  }
  if (opts.rules) {
    const rules = new Set((Array.isArray(opts.rules) ? opts.rules : String(opts.rules).split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean));
    if (rules.size) out = out.filter((f) => rules.has(String(f.rule).toLowerCase()));
  }
  return out;
}

function sortFindings(list) {
  return list.sort((a, b) => (SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity]) || a.path.localeCompare(b.path) || a.line - b.line || a.rule.localeCompare(b.rule));
}
function summarize(findings) {
  const bySeverity = {}; const byCategory = {}; const byRule = {}; const byFile = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    byCategory[f.category] = (byCategory[f.category] || 0) + 1;
    byRule[f.rule] = (byRule[f.rule] || 0) + 1;
    byFile[f.path] = (byFile[f.path] || 0) + 1;
  }
  const riskScore = findings.reduce((n, f) => n + (SEVERITY_WEIGHT[f.severity] || 0) ** 2, 0);
  return { total: findings.length, bySeverity, byCategory, byRule, byFile, riskScore };
}
function markupReport(findings, opts) {
  const summary = summarize(findings);
  const scope = opts.path || '(all configured roots)';
  const lines = [
    '# Marina Bug Hunter Report',
    '',
    '- Generated: ' + new Date().toISOString(),
    '- Scope: `' + scope + '`',
    '- Files with findings: ' + Object.keys(summary.byFile).length,
    '- Total findings: **' + summary.total + '** (critical ' + (summary.bySeverity.critical || 0) + ', high ' + (summary.bySeverity.high || 0) + ', medium ' + (summary.bySeverity.medium || 0) + ', low ' + (summary.bySeverity.low || 0) + ', info ' + (summary.bySeverity.info || 0) + ')',
    '- Risk score: ' + summary.riskScore,
    '',
    '## Findings',
    '',
  ];
  if (!findings.length) lines.push('No findings for the selected filters.');
  for (const f of findings) {
    lines.push('### [' + f.severity.toUpperCase() + '] ' + f.rule + ' — `' + f.path + ':' + f.line + '`');
    lines.push('- Category: ' + f.category + ' · Confidence: ' + f.confidence + ' · ID: `' + f.id + '`');
    lines.push('- ' + f.message);
    lines.push('- Fix hint: ' + f.fixHint);
    lines.push('```');
    lines.push(f.snippet);
    lines.push('```');
    lines.push('');
  }
  return { summary, report: lines.join('\n') };
}

/** Reject option-like refs so a user-supplied base can never become a git flag (e.g. --output=<path> file write) when concatenated into `<base>...HEAD`. Same rule as the git-own adapter. */
function refOk(v) { const s = String(v || '').trim(); return s && !s.startsWith('-') && /^[A-Za-z0-9._/@{}~^:+-]+$/.test(s) ? s : null; }

function gitChangedFiles(projectDir, args) {
  // Same hardening as the git-own adapter: global -c overrides + scrubbed GIT_* env
  // so a hostile repo's .git/config (core.fsmonitor hook, hooksPath, external diff
  // drivers) never executes during read-only diff scans.
  const gitEnv = () => {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
    env.GIT_TERMINAL_PROMPT = '0';
    return env;
  };
  const run = (gitArgs) => {
    const args = Array.isArray(gitArgs) ? [...gitArgs] : [];
    if (args[0] === 'diff') args.splice(1, 0, '--no-ext-diff', '--no-textconv');
    return spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: projectDir, encoding: 'utf8', env: gitEnv(), windowsHide: true });
  };
  const files = new Set();
  const collect = (r) => { if (r && r.status === 0 && r.stdout) r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).forEach((f) => files.add(f)); };
  if (args.base) {
    const base = refOk(args.base);
    if (!base) throw new Error('invalid base ref: ' + String(args.base).slice(0, 80));
    let r = run(['diff', '--name-only', '--diff-filter=ACMR', base + '...HEAD']);
    if (!r || r.status !== 0) r = run(['diff', '--name-only', '--diff-filter=ACMR', base]);
    collect(r);
  } else if (args.staged === true) {
    collect(run(['diff', '--cached', '--name-only', '--diff-filter=ACMR']));
  } else {
    collect(run(['diff', '--name-only', '--diff-filter=ACMR']));
    collect(run(['diff', '--cached', '--name-only', '--diff-filter=ACMR']));
    if (args.includeUntracked !== false) collect(run(['ls-files', '--others', '--exclude-standard']));
  }
  return [...files];
}

function createBugHunterAdapter(cfg, ctx) {
  cfg = cfg || {};
  ctx = ctx || {};
  const roots = rootsOf(cfg, ctx);
  const projectDir = path.resolve(ctx.projectDir || roots[0]);

  function runScan(args = {}) {
    const targets = collectTargets(roots, cfg, projectDir, args.path, null);
    if (targets === null) return { error: 'path is outside allowed roots' };
    const all = [];
    for (const t of targets) {
      const found = scanContent(t.rel, t.content);
      for (const f of found) all.push(f);
    }
    const filtered = sortFindings(filterFindings(all, args));
    const max = clamp(args.maxFindings || 200, 1, 2000);
    return {
      ok: true, filesScanned: targets.length, totalRaw: all.length, total: filtered.length,
      truncated: filtered.length > max, findings: filtered.slice(0, max),
    };
  }

  const tools = [
    {
      name: 'bug_hunter_scan',
      description: 'Adversarial static bug/security scan: secrets (masked), eval/dynamic code, command/SQL/path injection, innerHTML XSS, empty catches, weak crypto, TLS disable, NaN/assignment logic bugs, TODOs. Returns findings with id/rule/severity/category/path/line/snippet/fixHint.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional file/directory under allowed roots.' },
          minSeverity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] },
          severity: { type: 'string', description: 'Optional comma-separated exact severities.' },
          categories: { type: 'string', description: 'Optional comma-separated categories (injection,secret,xss,logic,...).' },
          rules: { type: 'string', description: 'Optional comma-separated rule ids.' },
          includeInfo: { type: 'boolean' },
          maxFindings: { type: 'number' },
        },
      },
      handler: async (a) => {
        const res = runScan(a || {});
        return res.error ? errResult(res.error) : jsonText(res);
      },
    },
    {
      name: 'bug_hunter_recon',
      description: 'Reconnaissance map for a bug hunt: files/lines by extension, risk-scored hotspots, entry-point candidates and finding counts.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, top: { type: 'number' } } },
      handler: async (a) => {
        a = a || {};
        const targets = collectTargets(roots, cfg, projectDir, a.path, null);
        if (targets === null) return errResult('path is outside allowed roots');
        const byExt = {}; let totalLines = 0; const allFindings = [];
        for (const t of targets) {
          const lines = t.content.split(/\r?\n/).length;
          totalLines += lines;
          const ext = path.extname(t.rel).toLowerCase() || '(none)';
          byExt[ext] = (byExt[ext] || 0) + 1;
          for (const f of scanContent(t.rel, t.content)) allFindings.push(f);
        }
        const summary = summarize(allFindings);
        const fileMap = {};
        for (const f of allFindings) {
          if (!fileMap[f.path]) fileMap[f.path] = { path: f.path, score: 0, signals: new Set(), findings: [] };
          fileMap[f.path].score += (SEVERITY_WEIGHT[f.severity] || 0) ** 2;
          fileMap[f.path].signals.add(f.rule);
          fileMap[f.path].findings.push({ id: f.id, rule: f.rule, severity: f.severity, line: f.line });
        }
        const top = clamp(a.top || 15, 1, 100);
        const hotspots = Object.values(fileMap)
          .map((h) => ({ path: h.path, score: h.score, signals: [...h.signals], findings: h.findings.slice(0, 20) }))
          .sort((x, y) => y.score - x.score || x.path.localeCompare(y.path)).slice(0, top);
        const entryPoints = targets
          .filter((t) => /(^|\/)(?:main|app|server|index|routes?)\.(?:js|ts|tsx|jsx|dart|py|go|java)$/i.test(t.rel) || /\b(?:createServer|app\.listen|express\(\)|FastAPI\(|func main\s*\()/.test(t.content))
          .slice(0, 25).map((t) => t.rel);
        return jsonText({
          ok: true, scope: a.path || '(all configured roots)',
          summary: { files: targets.length, lines: totalLines, byExtension: byExt, findings: summary.total, bySeverity: summary.bySeverity, byCategory: summary.byCategory, riskScore: summary.riskScore },
          hotspots, entryPoints,
          recommendation: summary.total ? 'Review critical/high findings first with bug_hunter_verify, then bug_hunter_report or fix via semantic__edit_symbol.' : 'No static candidates found; consider expanding rules or adding tests.',
        });
      },
    },
    {
      name: 'bug_hunter_verify',
      description: 'Inspect a finding (by findingId, or path+line): returns masked source context, nearby findings, confidence and false-positive hints to challenge the candidate.',
      inputSchema: {
        type: 'object',
        properties: {
          findingId: { type: 'string' },
          path: { type: 'string' },
          line: { type: 'number' },
          contextLines: { type: 'number' },
        },
      },
      handler: async (a) => {
        a = a || {};
        const res = runScan({ includeInfo: true, minSeverity: 'info', maxFindings: 2000 });
        if (res.error) return errResult(res.error);
        let finding = null;
        if (a.findingId) finding = res.findings.find((f) => f.id === String(a.findingId)) || null;
        else if (a.path && a.line != null) {
          const rel = normRel(a.path);
          finding = res.findings.find((f) => (f.path === rel || f.path.toLowerCase() === rel.toLowerCase()) && Math.abs(f.line - Number(a.line)) <= 1) || null;
        }
        if (!finding) return errResult('finding not found (run bug_hunter_scan and pass its finding id or path+line)');
        const ctxLines = clamp(a.contextLines || 8, 1, 40);
        const abs = (() => {
          for (const r of roots) {
            const candidate = path.resolve(r, finding.path);
            if (inside(candidate, roots) && fs.existsSync(candidate)) return candidate;
            const direct = path.resolve(projectDir, finding.path);
            if (fs.existsSync(direct)) return direct;
          }
          return null;
        })();
        let context = []; let fileLines = [];
        if (abs) {
          try { fileLines = fs.readFileSync(abs, 'utf8').split(/\r?\n/); } catch (_) { fileLines = []; }
        }
        const start = Math.max(1, finding.line - ctxLines);
        const end = Math.min(fileLines.length || finding.line, finding.line + ctxLines);
        for (let ln = start; ln <= end; ln++) {
          let code = fileLines[ln - 1] || '';
          if (finding.category === 'secret' || finding.rule.includes('token')) code = maskSecretLine(code);
          context.push({ line: ln, code, focus: ln === finding.line });
        }
        const nearby = res.findings.filter((f) => f.path === finding.path && f.id !== finding.id && Math.abs(f.line - finding.line) <= 30).slice(0, 12);
        const fp = [];
        if (finding.confidence !== 'high') fp.push('Heuristic regex match — inspect data flow to confirm input is actually untrusted.');
        if (finding.rule === 'hardcoded-secret') fp.push('Could be a test fixture or fake credential; check whether the value is used in production paths.');
        if (finding.rule === 'sql-injection' || finding.rule === 'command-injection' || finding.rule === 'xss-innerhtml') fp.push('Verify whether the interpolated value is derived from user input or from a trusted constant/allowlist.');
        if (finding.rule === 'empty-catch') fp.push('Intentional cleanup on best-effort operations may be acceptable — check comments/tests.');
        if (finding.rule === 'weak-hash') fp.push('MD5/SHA1 for non-security checksums (e.g. cache keys) is not a vulnerability.');
        if (finding.rule === 'debugger-statement' || finding.rule === 'todo-marker') fp.push('Style/debug artifact, not necessarily a runtime bug.');
        return jsonText({
          ok: true, status: 'candidate-needs-review', finding,
          context: { path: finding.path, startLine: start, endLine: end, lines: context },
          nearbyFindings: nearby,
          falsePositiveHints: fp,
          suggestedChecks: [
            'Trace untrusted inputs to this sink.',
            'Check existing tests and validation/sanitization at boundaries.',
            'If confirmed, apply a minimal fix (semantic__edit_symbol / filesystem__write_file) and add a regression test.',
          ],
          related: finding.rule === 'hardcoded-secret' ? 'Rotate the exposed credential after removal.' : undefined,
        });
      },
    },
    {
      name: 'bug_hunter_diff_scan',
      description: 'Scan only files changed in git (working tree + staged + untracked by default, or --staged, or against a base branch/ref). Ideal for pre-commit / PR review.',
      inputSchema: {
        type: 'object',
        properties: { base: { type: 'string' }, staged: { type: 'boolean' }, includeUntracked: { type: 'boolean' }, minSeverity: { type: 'string' } },
      },
      handler: async (a) => {
        a = a || {};
        const relFiles = gitChangedFiles(projectDir, a);
        const absFiles = [];
        for (const f of relFiles) {
          const abs = path.resolve(projectDir, f);
          if (inside(abs, roots) && fs.existsSync(abs)) absFiles.push(abs);
        }
        const targets = collectTargets(roots, cfg, projectDir, null, absFiles);
        const all = [];
        for (const t of targets) all.push(...scanContent(t.rel, t.content));
        const filtered = sortFindings(filterFindings(all, { minSeverity: a.minSeverity || 'low', includeInfo: false }));
        return jsonText({
          ok: true, mode: a.base ? 'base:' + a.base : (a.staged ? 'staged' : 'working-tree'),
          changedFiles: relFiles, scannedFiles: targets.length,
          summary: summarize(filtered), findings: filtered.slice(0, 500),
        });
      },
    },
    {
      name: 'bug_hunter_report',
      description: 'Summarize a bug hunt scan as a markdown or JSON report; optionally save the markdown under $MARINA_HOME/reports/.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          minSeverity: { type: 'string' },
          format: { type: 'string', enum: ['markdown', 'json'] },
          save: { type: 'boolean' },
          limit: { type: 'number' },
        },
      },
      handler: async (a) => {
        a = a || {};
        const res = runScan({ path: a.path, minSeverity: a.minSeverity || 'low', includeInfo: a.includeInfo === true, maxFindings: a.limit || 500 });
        if (res.error) return errResult(res.error);
        const findings = res.findings;
        const mk = markupReport(findings, a);
        let savedPath = null;
        if (a.save === true) {
          try {
            const homeDir = getHome();
            fs.mkdirSync(homeDir, { recursive: true });
            const dir = path.join(homeDir, 'reports');
            savedPath = path.join(dir, 'bug-hunter-' + new Date().toISOString().replace(/[:.]/g, '-') + '.md');
            safeWriteText(savedPath, mk.report, [homeDir]);
          } catch (_) { savedPath = null; }
        }
        if (String(a.format || 'markdown').toLowerCase() === 'json') {
          return jsonText({ ok: true, format: 'json', scope: a.path || '(all configured roots)', filesScanned: res.filesScanned, summary: mk.summary, findings, savedPath });
        }
        return jsonText({ ok: true, format: 'markdown', scope: a.path || '(all configured roots)', filesScanned: res.filesScanned, summary: mk.summary, report: mk.report, savedPath });
      },
    },
  ];
  function prompts() {
    return [{ name: 'security_audit', description: 'Run a security/bug audit: recon, scan, verify findings, then report by severity', arguments: [{ name: 'target', description: 'Optional file or folder to audit (default: whole project)', required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'security_audit') return null;
    const target = args && args.target != null ? String(args.target).trim() : '';
    const text = 'Run a security and bug audit using Marina bug-hunter tools' + (target ? ' on: ' + target : ' on the whole active project') + ':\n\n1. bug_hunter_recon — map the codebase surface first.\n2. bug_hunter_scan — find vulnerabilities and bugs.\n3. bug_hunter_verify — confirm each serious finding before reporting it.\n4. bug_hunter_report — summarize by severity with file paths and concrete fixes.\nDo not change any files unless the user asks; report first.';
    return { description: 'Guided security audit workflow (recon, scan, verify, report)', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return { id: 'bug-hunter', tools, prompts, getPrompt };
}

module.exports = { createBugHunterAdapter, scanContent, markupReport, summarize };
