'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { getHome } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const toolNames = require('./toolNames');

const SECRET_KEY_RE = /(token|secret|password|passwd|authorization|cookie|api[_-]?key|private[_-]?key|session|dsn|credentials)/i;
const SECRET_VAL_RE = /(sk_(?:live|test)_[A-Za-z0-9]{8,}|sk-[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{10,}|glpat-[A-Za-z0-9_-]{10,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g;
// Free-text credentials: userinfo passwords in URLs (postgresql://u:p@h/db) and
// secret assignments (password=..., ?token=...). Key-based redaction alone misses
// secrets embedded in command/url/note strings that reach the audit log verbatim.
const CRED_URL_RE = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/g;
const SECRET_ASSIGN_RE = /\b(password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|session[_-]?id|dsn|credentials)\b(\s*[:=]\s*)[^\s,;&]+/gi;
// Internal Marina meta audit events use adapter "marina" too; only these tool names are meta,
// so real calls from the own master adapter (adapter "marina", e.g. marina_info) stay countable.
const MARINA_META_TOOLS = new Set(['policy_update', 'mode_update', 'language_add', 'language_remove', 'language_sync', 'tool_enabled', 'tool_disabled', 'memory_add', 'memory_delete', 'app_settings_update', 'prompts_update']);
function isMetaEntry(e) { return !!(e && e.adapter === 'marina' && MARINA_META_TOOLS.has(String(e.tool || ''))); }

function redact(value, depth = 0) {
  if (depth > 5) return '[depth]';
  if (typeof value === 'string') {
    const redacted = value.replace(SECRET_VAL_RE, '[redacted]').replace(CRED_URL_RE, '$1[redacted]@').replace(SECRET_ASSIGN_RE, '$1$2[redacted]');
    return redacted.length > 400 ? redacted.slice(0, 400) + '…' : redacted;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = SECRET_KEY_RE.test(k) ? '[redacted]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

function auditDir() {
  const d = path.join(getHome(), 'audit');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function record(entry) {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const file = path.join(auditDir(), 'audit-' + day + '.jsonl');
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch (_) { /* audit must never break a tool call */ }
}

function tail(limit = 100) {
  try {
    const d = auditDir();
    const files = fs.readdirSync(d).filter((f) => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().reverse().slice(0, 3);
    const rows = [];
    for (const f of files) {
      const lines = fs.readFileSync(path.join(d, f), 'utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try { rows.push(JSON.parse(line)); } catch (_) { /* skip */ }
      }
      if (rows.length >= limit * 2) break;
    }
    rows.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
    return rows.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 1000));
  } catch (_) { return []; }
}

function allEntries() {
  try {
    const d = auditDir();
    const files = fs.readdirSync(d).filter((f) => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
    const rows = [];
    let lines = 0;
    for (const f of files) {
      let content;
      try { content = fs.readFileSync(path.join(d, f), 'utf8'); } catch (_) { continue; }
      for (const line of content.split(/\r?\n/)) {
        if (!line) continue;
        lines += 1;
        if (lines > 200000) return rows;
        try { rows.push(JSON.parse(line)); } catch (_) { /* skip malformed line */ }
      }
    }
    return rows;
  } catch (_) { return []; }
}

/** Aggregate persisted tool-call counts from the audit JSONL files. */
function usageResetPath() {
  return path.join(getHome(), 'usage-reset.json');
}
function usageResetAt() {
  try {
    const j = JSON.parse(fs.readFileSync(usageResetPath(), 'utf8'));
    const ts = String(j && j.resetAt || '');
    return /^\d{4}-\d{2}-\d{2}T/.test(ts) ? ts : null;
  } catch (_) { return null; }
}
/** Reset displayed tool-usage stats without deleting audit evidence (cutoff timestamp). */
function resetToolUsage() {
  const ts = new Date().toISOString();
  try {
    fs.mkdirSync(getHome(), { recursive: true });
    writeFileAtomicSync(usageResetPath(), JSON.stringify({ resetAt: ts }, null, 2) + '\n', { encoding: 'utf8' });
  } catch (_) { /* best-effort; in-memory reset still applies */ }
  return ts;
}
/** Permanently remove local daily audit JSONL files (App Settings explicit clear action). */
function clearAuditFiles() {
  let files = 0; let bytes = 0;
  try {
    const d = auditDir();
    for (const f of fs.readdirSync(d)) {
      if (!/^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) continue;
      const p = path.join(d, f);
      try {
        const st = fs.lstatSync(p);
        if (!st.isFile() || st.isSymbolicLink()) continue;
        bytes += st.size;
        fs.unlinkSync(p);
        files++;
      } catch (_) { /* skip locked/missing file */ }
    }
  } catch (_) { /* ignore */ }
  return { files, bytes };
}

function toolUsage() {
  const map = new Map();
  const since = usageResetAt();
  let total = 0;
  for (const e of allEntries()) {
    if (!e || !e.tool) continue;
    if (since && String(e.ts || '') < since) continue;
    // Skip Marina's own dashboard/meta audit events (adapter "marina" meta tools only; master adapter calls count).
    if (!e.adapter || isMetaEntry(e)) continue;
    const full = toolNames.canonicalLegacyFullName(e.adapter, e.tool);
    const canonAdapter = toolNames.canonicalAdapterId(e.adapter);
    const canonTool = toolNames.canonicalToolForLegacy(e.adapter, e.tool);
    const cur = map.get(full) || { tool: full, adapter: canonAdapter, name: canonTool, count: 0, errors: 0, totalDurationMs: 0 };
    cur.count += 1;
    total += 1;
    // Count only real execution failures in `errors`; policy confirmations / denials / unknown tools are not failures.
    if (e.status === 'error') {
      cur.errors += 1;
      if (e.error) { cur.lastError = String(e.error).slice(0, 300); cur.lastErrorAt = e.ts || null; }
    }
    const d = Number(e.durationMs);
    if (Number.isFinite(d)) cur.totalDurationMs += d;
    map.set(full, cur);
  }
  const tools = [...map.values()]
    .sort((a, b) => b.count - a.count || String(a.tool).localeCompare(String(b.tool)))
    .map((t) => ({
      tool: t.tool, adapter: t.adapter, name: t.name, count: t.count, errors: t.errors,
      lastError: t.lastError || null, lastErrorAt: t.lastErrorAt || null,
      avgDurationMs: t.count ? Math.round(t.totalDurationMs / t.count) : null,
    }));
  return { source: 'audit', total, tools };
}

module.exports = { redact, record, tail, allEntries, toolUsage, auditDir, isMetaEntry, MARINA_META_TOOLS, usageResetAt, resetToolUsage, clearAuditFiles };
