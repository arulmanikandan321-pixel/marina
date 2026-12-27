'use strict';
/**
 * Clean-room per-context MCP client config generator.
 *
 * Marina contexts are client integration presets (metadata), not embedded prompts
 * or third-party installers. This module turns any built-in or custom context into
 * a concrete, mergeable MCP config snippet for that client, over either stdio or
 * Streamable HTTP. No third-party source or proprietary schema is bundled.
 */
const fs = require('node:fs');
const path = require('node:path');
const { getContexts } = require('./presets');
const { writeFileAtomicSync } = require('./atomicWrite');

const MARINA_BIN = path.join(__dirname, '..', 'bin', 'marina.js');

// Known client config conventions. Anything not listed falls back to the
// de-facto standard `mcpServers` JSON format with a `mcp.json` hint.
const CONTEXT_RECIPES = {
  'agent': { configKind: 'mcpServers', defaultPath: 'mcp.json', format: 'json', notes: 'Generic MCP client: merge mcpServers.marina into your agent config.' },
  'antigravity': { configKind: 'mcpServers', defaultPath: '.antigravity/mcp.json', format: 'json', notes: 'Antigravity MCP config; merge into ~/.gemini/antigravity/mcp_config.json if using the user-level file.' },
  'chatgpt': { configKind: 'mcpServers', defaultPath: 'chatgpt_mcp_config.json', format: 'json', http: true, notes: 'ChatGPT connectors use Streamable HTTP; run "marina mcp --http --port 4312 --token <secret>" first and supply the token.' },
  'claude-code': { configKind: 'mcpServers', defaultPath: '.mcp.json', format: 'json', cli: 'claude mcp add marina --', notes: 'Claude Code project config (.mcp.json); alternatively run "claude mcp add marina -- node <marina> mcp".' },
  'codebuddy': { configKind: 'mcpServers', defaultPath: '.codebuddy/mcp.json', format: 'json', notes: 'CodeBuddy MCP config (mcpServers.marina).' },
  'codex': { configKind: 'mcp_servers', defaultPath: '.codex/config.toml', format: 'toml', cli: 'codex mcp add marina --', notes: 'Codex CLI uses TOML [mcp_servers.marina]; merge into ~/.codex/config.toml.' },
  'context.template': { configKind: 'mcpServers', defaultPath: 'mcp.template.json', format: 'json', notes: 'Template preset for custom clients; edit the generated command/URL as needed.' },
  'copilot-cli': { configKind: 'mcpServers', defaultPath: '.copilot/mcp-config.json', format: 'json', notes: 'GitHub Copilot CLI config (mcpServers.marina with type local).' },
  'desktop-app': { configKind: 'mcpServers', defaultPath: 'claude_desktop_config.json', format: 'json', notes: 'Desktop MCP client config; on Windows Claude Desktop reads %APPDATA%\\Claude\\claude_desktop_config.json.' },
  'grok': { configKind: 'mcpServers', defaultPath: '.grok/mcp.json', format: 'json', notes: 'Grok MCP config (mcpServers.marina).' },
  'ide': { configKind: 'mcpServers', defaultPath: 'mcp.json', format: 'json', notes: 'Generic IDE MCP config (mcpServers.marina).' },
  'jb-ai-assistant': { configKind: 'mcpServers', defaultPath: '.idea/jb-ai-assistant-mcp.json', format: 'json', notes: 'JetBrains AI Assistant MCP config (mcpServers.marina).' },
  'jb-copilot-plugin': { configKind: 'mcpServers', defaultPath: '.idea/jb-copilot-mcp.json', format: 'json', notes: 'JetBrains Copilot plugin MCP config (mcpServers.marina).' },
  'junie': { configKind: 'mcpServers', defaultPath: '.junie/mcp.json', format: 'json', notes: 'JetBrains Junie MCP config (mcpServers.marina).' },
  'oaicompat-agent': { configKind: 'mcpServers', defaultPath: 'mcp.json', format: 'json', notes: 'Custom OpenAI-compatible agent; stdio command or --http Streamable HTTP URL.' },
  'opencode-full': { configKind: 'mcp.servers', defaultPath: 'opencode.json', format: 'json', notes: 'OpenCode full context; merge mcp.servers.marina into opencode.json and restart OpenCode.' },
  'vscode': { configKind: 'servers', defaultPath: '.vscode/mcp.json', format: 'json', notes: 'VS Code workspace MCP config uses top-level "servers" instead of "mcpServers".' },
  'zcode': { configKind: 'mcpServers', defaultPath: '.zcode/mcp.json', format: 'json', notes: 'ZCode MCP config (mcpServers.marina).' },
};

function genericRecipe(context) {
  return {
    configKind: 'mcpServers',
    defaultPath: 'mcp.json',
    format: 'json',
    notes: 'Custom context; generated standard mcpServers config.' + (context.transport === 'http' ? ' Uses Streamable HTTP.' : ''),
  };
}

function recipeForContext(context) {
  if (!context) return genericRecipe({ transport: 'stdio' });
  return CONTEXT_RECIPES[context.id] || genericRecipe(context);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function setKindPath(obj, kind, value) {
  const parts = String(kind).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const existing = cur[parts[i]];
    if (existing !== undefined && existing !== null && !isPlainObject(existing)) {
      throw new Error('merge conflict: existing config value at "' + parts.slice(0, i + 1).join('.') + '" is not an object; refusing to overwrite it');
    }
    if (!isPlainObject(existing)) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
  return obj;
}

function stdioArgs(opts) {
  const args = [MARINA_BIN, 'mcp'];
  if (opts.project) args.push('--project', String(opts.project));
  if (opts.autoDashboard) args.push('--dashboard');
  return args;
}

function tomlQuote(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

function buildContextExport(id, opts = {}) {
  const contexts = getContexts();
  const context = contexts.find((c) => c.id === id);
  if (!context) throw new Error('unknown context: ' + id + ' (available: ' + contexts.map((c) => c.id).join(', ') + ')');
  const recipe = CONTEXT_RECIPES[id] || genericRecipe(context);
  const useHttp = opts.stdio === true ? false : (opts.http === true || (opts.http !== false && recipe.http === true && context.transport === 'http'));
  const cwd = opts.cwd ? path.resolve(opts.cwd) : process.cwd();
  const target = opts.out ? path.resolve(opts.out) : path.resolve(cwd, recipe.defaultPath);
  const command = process.execPath || 'node';
  const args = stdioArgs(opts);
  const port = opts.port != null ? Number(opts.port) : 4312;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid port: ' + opts.port);
  const host = opts.host || '127.0.0.1';

  let entry;
  let cli;
  if (useHttp) {
    const url = 'http://' + (String(host).includes(':') && !String(host).startsWith('[') ? '[' + host + ']' : host) + ':' + port + '/mcp';
    entry = { type: 'streamable-http', url };
    if (opts.token) entry.headers = { 'x-marina-token': String(opts.token) };
    cli = 'marina mcp --http --port ' + port + (opts.token ? ' --token <secret>' : '');
  } else {
    entry = { command, args };
    if (id === 'opencode-full') entry.type = 'local';
    if (id === 'vscode') entry.type = 'stdio';
    if (id === 'copilot-cli') entry.type = 'local';
    if (opts.autoDashboard) entry.env = { MARINA_AUTO_DASHBOARD: '1' };
    cli = recipe.cli ? recipe.cli + ' ' + command + ' ' + args.join(' ') : command + ' ' + args.join(' ');
  }

  const result = {
    ok: true,
    id: context.id,
    name: context.name,
    source: context.source || 'built-in',
    transport: useHttp ? 'http' : 'stdio',
    format: recipe.format,
    configKind: recipe.configKind,
    defaultPath: recipe.defaultPath,
    configPath: target,
    entry,
    cli,
    notes: recipe.notes + (useHttp && !opts.token ? ' Token auth is enabled when --token is passed to marina mcp --http.' : ''),
    written: false,
  };

  if (recipe.format === 'toml') {
    const lines = ['[mcp_servers.marina]'];
    if (useHttp) {
      lines.push('url = "' + tomlQuote(entry.url) + '"');
      if (entry.headers && entry.headers['x-marina-token']) lines.push('bearer_token_env_var = "MARINA_MCP_TOKEN"');
    } else {
      lines.push('command = "' + tomlQuote(entry.command) + '"');
      lines.push('args = [' + entry.args.map((a) => '"' + tomlQuote(a) + '"').join(', ') + ']');
    }
    const section = lines.join('\n') + '\n';
    const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    result.text = mergeTomlSection(existing, '[mcp_servers.marina]', section);
    return result;
  }

  let cfg = {};
  if (fs.existsSync(target)) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(target, 'utf8')); }
    catch (e) { throw new Error('existing ' + target + ' is not valid JSON: ' + e.message); }
    if (!isPlainObject(raw)) throw new Error('existing ' + target + ' must be a JSON object');
    cfg = raw;
  }
  const existingAtKind = getAtKindPath(cfg, recipe.configKind);
  if (existingAtKind !== undefined && existingAtKind !== null && !isPlainObject(existingAtKind)) {
    throw new Error('merge conflict: existing config value at "' + recipe.configKind + '" is not an object; refusing to overwrite it');
  }
  setKindPath(cfg, recipe.configKind, { ...(isPlainObject(existingAtKind) ? existingAtKind : {}), marina: entry });
  result.config = cfg;
  result.text = JSON.stringify(cfg, null, 2) + '\n';
  return result;
}

function getAtKindPath(obj, kind) {
  let cur = obj;
  for (const part of String(kind).split('.')) {
    if (!isPlainObject(cur)) return null;
    cur = cur[part];
  }
  return cur;
}

function tomlHeaderKey(line) {
  // Recognize equivalent header spellings: cut at any unquoted '#' comment start
  // (TOML needs no preceding whitespace; '#' cannot appear in a bare key), drop
  // whitespace outside quotes, and decode quoted key segments. Segments are
  // joined with \x00 so a single quoted segment containing '.' ("mcp_servers.marina")
  // does not false-match the nested [mcp_servers.marina] table.
  const raw = String(line || '');
  const segments = [''];
  const push = (ch) => { segments[segments.length - 1] += ch; };
  const ESC = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '\\': '\\', '"': '"' };
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      if (c === '\\' && quote === '"') {
        const e = raw[i + 1] || '';
        if (e === 'u' || e === 'U') {
          const hexLen = e === 'u' ? 4 : 8;
          const hex = raw.slice(i + 2, i + 2 + hexLen);
          if (new RegExp('^[0-9A-Fa-f]{' + hexLen + '}$').test(hex)) {
            try { push(String.fromCodePoint(parseInt(hex, 16))); } catch (_) { push('\uFFFD'); }
            i += 1 + hexLen;
            continue;
          }
          push(e);
          i++;
          continue;
        }
        push(Object.prototype.hasOwnProperty.call(ESC, e) ? ESC[e] : e);
        i++;
        continue;
      }
      if (c === quote) { quote = null; continue; }
      push(c);
      continue;
    }
    if (c === '#') break;
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '.') { segments.push(''); continue; }
    if (!/\s/.test(c)) push(c);
  }
  return segments.join('\x00');
}

function mergeTomlSection(existing, sectionHeader, text) {
  const lines = String(existing || '').split(/\r?\n/);
  const wantKey = tomlHeaderKey(sectionHeader);
  for (const l of lines) {
    const t = l.trim();
    if (t.startsWith('[[')) {
      const inner = t.slice(2).replace(/\]\].*$/, '');
      if (tomlHeaderKey('[' + inner + ']') === wantKey) {
        throw new Error('merge conflict: existing config uses array-of-tables [[' + String(sectionHeader).slice(1, -1) + ']]; refusing to merge');
      }
    }
  }
  const start = lines.findIndex((l) => /^\s*\[/.test(l) && tomlHeaderKey(l) === wantKey);
  if (start === -1) {
    const body = String(existing || '').replace(/\s*$/, '');
    return (body ? body + '\n\n' : '') + text;
  }
  let end = start + 1;
  while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
  return [...lines.slice(0, start), ...String(text).replace(/\s*$/, '').split('\n'), ...lines.slice(end)].join('\n').replace(/\s*$/, '') + '\n';
}

function writeFileAtomic(target, text) {
  // Random-named temp file + rename in the same directory: never truncates
  // through a hardlink/symlink alias of the target path, and a pre-planted
  // tmp link (incl. dangling symlinks) cannot be targeted.
  writeFileAtomicSync(target, text, { encoding: 'utf8' });
}

function applyContextExport(id, opts = {}) {
  const result = buildContextExport(id, opts);
  if (opts.dryRun) return result;
  const target = result.configPath;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // TOML text already has the section merged into the existing file exactly once.
  writeFileAtomic(target, result.text);
  result.written = true;
  return result;
}

module.exports = { CONTEXT_RECIPES, recipeForContext, buildContextExport, applyContextExport };
