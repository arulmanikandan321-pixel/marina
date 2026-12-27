'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function expandPath(p) {
  return String(p || '').replace(/^~(?=$|[\\/])/, os.homedir());
}

function decodeDoubleQuoted(val) {
  return val.replace(/\\(["nrt\\])/g, (m, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    if (ch === '"') return '"';
    return '\\';
  });
}

/** Parse a dotenv-style file into a plain object. Supports # comments, quotes, export prefix. */
function parseEnvText(text) {
  const out = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    let val = line.slice(eq + 1).trim();
    if (val.startsWith('"') || val.startsWith("'")) {
      const q = val[0];
      let end = -1;
      for (let i = 1; i < val.length; i++) {
        if (q === '"' && val[i] === '\\') { i += 1; continue; }
        if (val[i] === q) { end = i; break; }
      }
      if (end > 0) {
        const tail = val.slice(end + 1).trim();
        if (!tail || tail.startsWith('#')) {
          val = val.slice(1, end);
          if (q === '"') val = decodeDoubleQuoted(val);
        } else if (val.endsWith(q)) {
          val = val.slice(1, -1);
          if (q === '"') val = decodeDoubleQuoted(val);
        }
      }
    } else {
      const hash = val.indexOf(' #');
      if (hash >= 0) val = val.slice(0, hash).trim();
    }
    out[key] = val;
  }
  return out;
}

function loadSecrets(config) {
  const files = (config && config.secrets && Array.isArray(config.secrets.files)) ? config.secrets.files : ['~/.config/marina/.env'];
  const merged = {};
  for (const f of files) {
    const p = path.resolve(expandPath(f));
    try {
      if (!fs.existsSync(p)) continue;
      Object.assign(merged, parseEnvText(fs.readFileSync(p, 'utf8')));
    } catch (_) { /* unreadable secrets file: skip */ }
  }
  return merged;
}

/** Names of env vars an adapter needs (from manifest.env + config env list), with set/optional/source metadata. */
function envRequirements(manifest, cfg, secrets) {
  const entries = new Map();
  for (const raw of ((manifest && manifest.env) || [])) {
    const s = String(raw || '');
    if (!s) continue;
    const optional = s.endsWith('?');
    const name = optional ? s.slice(0, -1) : s;
    if (name) entries.set(name, { name, optional });
  }
  if (cfg && cfg.envNames && Array.isArray(cfg.envNames)) {
    for (const e of cfg.envNames) {
      const name = String(e || '');
      if (name && !entries.has(name)) entries.set(name, { name, optional: false });
    }
  }
  const cfgVars = (cfg && cfg.envVars && typeof cfg.envVars === 'object' && !Array.isArray(cfg.envVars)) ? cfg.envVars : {};
  return [...entries.values()].map((entry) => {
    let source = null;
    if (cfgVars[entry.name] != null) source = 'adapter';
    else if (secrets && secrets[entry.name] != null) source = 'secret-file';
    else if (process.env[entry.name] != null) source = 'process';
    return { name: entry.name, optional: !!entry.optional, set: source != null, source };
  });
}

module.exports = { parseEnvText, loadSecrets, envRequirements, expandPath };
