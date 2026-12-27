'use strict';

function toolKeyCandidates(adapterId, toolName) {
  return [`${adapterId}__${toolName}`, `${adapterId}_${toolName}`, `${adapterId}.${toolName}`, toolName];
}

function matches(patterns, value) {
  if (!Array.isArray(patterns)) return false;
  return patterns.some((p) => {
    const s = String(p || '');
    if (!s) return false;
    if (s.endsWith('*')) return value.startsWith(s.slice(0, -1));
    return value === s;
  });
}

/**
 * Evaluate the policy for a tool call.
 * policy = { default: 'allow'|'deny', perTool: { 'adapter__tool' | 'adapter.tool' | 'tool': {...rule} } }
 * rule = { allow?: boolean, deny?: string[], requireConfirm?: boolean, maxOutputChars?: number, timeoutMs?: number, argsDeny?: string[] }
 */
function evaluate(policy, adapterId, toolName, args) {
  const pol = (policy && typeof policy === 'object' && !Array.isArray(policy)) ? policy : {};
  const rules = (pol.perTool && typeof pol.perTool === 'object' && !Array.isArray(pol.perTool)) ? pol.perTool : {};
  let rule = null;
  for (const key of toolKeyCandidates(adapterId, toolName)) {
    if (Object.prototype.hasOwnProperty.call(rules, key) && rules[key]) { rule = rules[key]; break; }
  }
  let allowed = pol.default !== 'deny';
  if (rule) {
    if (rule.allow === true) allowed = true;
    if (rule.allow === false) allowed = false;
    if (matches(rule.deny, toolName) || matches(rule.deny, adapterId + '__' + toolName)) allowed = false;
  }
  if (allowed && rule && Array.isArray(rule.argsDeny) && rule.argsDeny.length) {
    // Whitespace-normalized matching over individual string values (plus the
    // serialized form): "rm  -rf" / "rm\t-rf" must not slip past a "rm -rf" deny
    // pattern the way a plain JSON substring check allowed.
    const norm = (s) => String(s).replace(/\s+/g, ' ').replace(/["'`]/g, '').toLowerCase();
    const strings = [];
    const collect = (v, depth) => {
      if (depth > 6 || strings.length > 200) return;
      if (typeof v === 'string') strings.push(v);
      else if (Array.isArray(v)) for (const x of v) collect(x, depth + 1);
      else if (v && typeof v === 'object') for (const x of Object.values(v)) collect(x, depth + 1);
    };
    collect(args || {}, 0);
    const corpus = [JSON.stringify(args || {}), ...strings].map(norm);
    if (rule.argsDeny.some((pat) => { const p = norm(String(pat)); return p !== '' && corpus.some((c) => c.includes(p)); })) allowed = false;
    // Token-segment matching (still advisory, but closes the common evasions):
    // split each string value into command segments, expand combined short flags
    // (-rf -> -r -f) and known long-flag equivalents, expand ${IFS}, then block
    // when a segment contains every pattern token (order-independent for flags).
    if (allowed) {
      const LONG_EQ = { recursive: '-r', force: '-f', interactive: '-i', verbose: '-v' };
      const expandTok = (tok) => {
        let base = [tok];
        if (tok.includes('/')) base.push(tok.split('/').pop()); // /bin/rm counts as rm
        if (tok.startsWith('--')) { const eq = LONG_EQ[tok.slice(2).split('=')[0]]; return eq ? [...base, tok.split('=')[0], eq] : base; }
        if (/^-[a-z]$/.test(tok)) return [tok];
        if (/^-[a-z]{2,}$/.test(tok)) return [...tok.slice(1)].map((ch) => '-' + ch);
        return base;
      };
      const patTokens = (pat) => norm(String(pat)).split(' ').filter(Boolean).flatMap(expandTok);
      const segSets = (value) => String(value).toLowerCase().replace(/["'`]/g, '').replace(/\$\{?IFS\}?/gi, ' ')
        .split(/[;&|\n]+/).map((seg) => new Set(seg.split(/\s+/).filter(Boolean).flatMap(expandTok)));
      outer:
      for (const pat of rule.argsDeny) {
        const need = patTokens(pat);
        if (!need.length) continue;
        for (const s of strings) {
          for (const set of segSets(s)) {
            if (need.every((t) => set.has(t))) { allowed = false; break outer; }
          }
        }
      }
    }
  }
  const requireConfirm = !!(rule && rule.requireConfirm === true);
  const maxOutputChars = rule && Number.isFinite(Number(rule.maxOutputChars)) ? Math.max(1000, Number(rule.maxOutputChars)) : 60000;
  const timeoutMs = rule && Number.isFinite(Number(rule.timeoutMs)) ? Math.max(500, Number(rule.timeoutMs)) : 60000;
  const timeoutExplicit = !!(rule && rule.timeoutMs != null && Number.isFinite(Number(rule.timeoutMs)));
  return { allowed, requireConfirm, maxOutputChars, timeoutMs, timeoutExplicit, matchedRule: !!rule };
}

module.exports = { evaluate, toolKeyCandidates };
