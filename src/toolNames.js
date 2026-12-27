'use strict';
/**
 * Canonical Marina tool naming.
 *
 * Public tool names are always flat snake_case (single underscores only):
 *   <snake_case_adapter>_<snake_case_tool>
 * - adapter ids normalized to lowercase snake_case (hyphens -> underscores)
 * - tool names normalized to lowercase snake_case (hyphens -> underscores)
 * - redundant adapter-word prefixes removed from tool names (e.g. marina__marina_eval -> marina__eval,
 *   memory__memory_save -> memory__save, http-client__http_request -> http_client__request)
 * - collisions are avoided deterministically (keep original snake tool name if stripping would collide)
 * - legacy names (old hyphenated/raw/stuttered forms) remain accepted via aliases
 */

function toSnake(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

function hasOwn(obj, key) { return !!obj && Object.prototype.hasOwnProperty.call(obj, key); }

function canonicalAdapterId(adapterId) {
  return toSnake(adapterId) || 'adapter';
}

function candidatePrefixes(adapterSnake) {
  const tokens = adapterSnake.split('_').filter(Boolean);
  const set = new Set();
  set.add(adapterSnake + '_');
  for (const t of tokens) if (t.length > 1) set.add(t + '_');
  for (let i = 1; i <= tokens.length; i++) set.add(tokens.slice(0, i).join('_') + '_');
  // longest first so full adapter prefix is preferred over single-token prefix
  return [...set].filter((p) => p.length > 1).sort((a, b) => b.length - a.length);
}

// Explicit canonical fixes where stripping alone would be ambiguous or collide.
const SPECIAL_TOOL_NAMES = {
  'db_query': { db_query: 'sql' },
};

/**
 * Build collision-free canonical tool names for one adapter.
 * Returns { rawToCanonical, canonicalToRaw, adapterId, adapter, prefixList }.
 */
function buildToolMap(adapterId, rawNames) {
  const adapter = canonicalAdapterId(adapterId);
  const uniqueRaw = [...new Set((rawNames || []).map((n) => String(n)))].sort();
  const rawSnake = new Map(uniqueRaw.map((r) => [r, toSnake(r)]));
  const rawSnakeSet = new Set(rawSnake.values());
  const taken = new Set();
  const rawToCanonical = Object.create(null);
  const canonicalToRaw = Object.create(null);
  const prefOrder = candidatePrefixes(adapter);
  const special = hasOwn(SPECIAL_TOOL_NAMES, adapter) ? SPECIAL_TOOL_NAMES[adapter] : {};
  const normalizeRaw = (raw) => {
    if (hasOwn(special, raw)) return special[raw];
    const rawT = rawSnake.get(raw) || toSnake(raw);
    for (const pref of prefOrder) {
      if (rawT.startsWith(pref)) {
        const rest = rawT.slice(pref.length);
        if (rest && !rawSnakeSet.has(rest) && !taken.has(rest)) return rest;
      }
    }
    return rawT;
  };
  // Reserve special names first so other tools cannot take them.
  for (const raw of uniqueRaw) if (hasOwn(special, raw)) { taken.add(special[raw]); rawToCanonical[raw] = special[raw]; canonicalToRaw[special[raw]] = raw; }
  for (const raw of uniqueRaw) {
    if (hasOwn(rawToCanonical, raw)) continue;
    let candidate = normalizeRaw(raw);
    if (taken.has(candidate)) candidate = rawSnake.get(raw) || toSnake(raw);
    while (taken.has(candidate)) candidate = candidate + '_x';
    taken.add(candidate);
    rawToCanonical[raw] = candidate;
    canonicalToRaw[candidate] = raw;
  }
  return { adapterId: adapterId, adapter: adapter, rawToCanonical: rawToCanonical, canonicalToRaw: canonicalToRaw, rawNames: uniqueRaw, prefixList: prefOrder };
}

function exposedName(adapterId, canonicalTool) {
  return canonicalAdapterId(adapterId) + '_' + String(canonicalTool || '');
}

/**
 * Canonicalize a stored/legacy full name ("adapter__tool") without needing the raw tool map.
 * Used for old audit rows/config patterns; idempotent on already-canonical names.
 */
function canonicalToolForLegacy(adapterId, toolName) {
  const adapter = canonicalAdapterId(adapterId);
  const rawT = toSnake(toolName);
  if (!rawT) return '';
  const special = hasOwn(SPECIAL_TOOL_NAMES, adapter) ? SPECIAL_TOOL_NAMES[adapter] : {};
  if (hasOwn(special, toolName)) return special[toolName];
  if (hasOwn(special, rawT)) return special[rawT];
  for (const pref of candidatePrefixes(adapter)) {
    if (rawT.startsWith(pref)) {
      const rest = rawT.slice(pref.length);
      if (rest) return rest;
    }
  }
  return rawT;
}
function canonicalLegacyFullName(adapterId, toolName) {
  const adapter = canonicalAdapterId(adapterId);
  const tool = canonicalToolForLegacy(adapterId, toolName);
  return tool ? adapter + '_' + tool : adapter + '_';
}

/** Canonicalize a configured tool pattern (supports trailing * wildcard). */
function canonicalPattern(pattern) {
  const s = String(pattern || '').trim();
  if (!s) return s;
  const wildcard = s.endsWith('*');
  const base = wildcard ? s.slice(0, -1) : s;
  const i = base.indexOf('__');
  if (i <= 0) return s;
  const adapterRaw = base.slice(0, i);
  const toolRaw = base.slice(i + 2);
  let canon = canonicalLegacyFullName(adapterRaw, toolRaw);
  if (wildcard && toolRaw.endsWith('_') && !canon.endsWith('_')) canon += '_';
  return canon + (wildcard ? '*' : '');
}

function splitExposedName(name) {
  const i = String(name || '').indexOf('__');
  if (i <= 0) return null;
  return { adapterRaw: String(name).slice(0, i), toolRaw: String(name).slice(i + 2) };
}

module.exports = {
  toSnake, canonicalAdapterId, buildToolMap, exposedName, canonicalLegacyFullName, canonicalToolForLegacy,
  canonicalPattern, splitExposedName, SPECIAL_TOOL_NAMES, candidatePrefixes,
};
