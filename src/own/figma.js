'use strict';
/**
 * Figma design tokens & file structure (Marina own, MIT, zero deps).
 * Uses the public Figma REST API with FIGMA_ACCESS_TOKEN (env/secret/adapter envVars).
 * Read-only: files, nodes, components, styles, exported design tokens and image URLs.
 */
const { text, errResult, promptArg } = require('./filesystem');

const API = 'https://api.figma.com/v1';
function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function rgbHex(c) {
  if (!c || typeof c !== 'object') return null;
  const f = (v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255).toString(16).padStart(2, '0');
  const a = c.a == null ? 1 : Number(c.a);
  return ('#' + f(c.r) + f(c.g) + f(c.b) + (a < 0.999 ? f(a) : '')).toUpperCase();
}
function summarizeNode(n, depthLeft) {
  if (!n || typeof n !== 'object') return null;
  const out = { id: n.id, name: n.name, type: n.type };
  if (n.absoluteBoundingBox) out.box = { x: Math.round(n.absoluteBoundingBox.x), y: Math.round(n.absoluteBoundingBox.y), w: Math.round(n.absoluteBoundingBox.width), h: Math.round(n.absoluteBoundingBox.height) };
  if (n.characters != null) out.text = String(n.characters).slice(0, 500);
  if (Array.isArray(n.fills)) {
    const fills = n.fills.filter((f) => f && f.type === 'SOLID' && f.color).map((f) => ({ color: rgbHex(f.color), opacity: f.opacity != null ? f.opacity : 1, visible: f.visible !== false }));
    if (fills.length) out.fills = fills;
  }
  if (Array.isArray(n.strokes)) {
    const strokes = n.strokes.filter((f) => f && f.type === 'SOLID' && f.color).map((f) => rgbHex(f.color));
    if (strokes.length) out.strokes = strokes;
  }
  if (n.style) out.style = { fontFamily: n.style.fontFamily, fontWeight: n.style.fontWeight, fontSize: n.style.fontSize, lineHeightPx: n.style.lineHeightPx, letterSpacing: n.style.letterSpacing, textAlignHorizontal: n.style.textAlignHorizontal };
  if (n.layoutMode) out.layout = { mode: n.layoutMode, gap: n.itemSpacing, padding: n.paddingTop != null ? [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft] : undefined };
  if (n.cornerRadius != null) out.cornerRadius = n.cornerRadius;
  if (depthLeft > 0 && Array.isArray(n.children) && n.children.length) out.children = n.children.slice(0, 60).map((c) => summarizeNode(c, depthLeft - 1));
  else if (Array.isArray(n.children) && n.children.length) out.childCount = n.children.length;
  return out;
}
function collectTokens(file) {
  const colors = {}; const typography = {}; const effects = {}; const allColors = new Map();
  const addColor = (hex, name) => { if (!hex) return; if (!allColors.has(hex)) allColors.set(hex, { hex, uses: [] }); if (name && allColors.get(hex).uses.length < 8) allColors.get(hex).uses.push(name); };
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n.fills)) for (const f of n.fills) if (f && f.type === 'SOLID' && f.color) addColor(rgbHex(f.color), n.name);
    if (Array.isArray(n.strokes)) for (const s of n.strokes) if (s && s.type === 'SOLID' && s.color) addColor(rgbHex(s.color), n.name);
    if (n.style && n.style.fontFamily) {
      const key = [n.style.fontFamily, n.style.fontWeight, n.style.fontSize].filter((x) => x != null).join('/');
      if (!typography[key]) typography[key] = { fontFamily: n.style.fontFamily, fontWeight: n.style.fontWeight, fontSize: n.style.fontSize, lineHeightPx: n.style.lineHeightPx, letterSpacing: n.style.letterSpacing, samples: [] };
      if (typography[key].samples.length < 6) typography[key].samples.push(n.name);
    }
    if (Array.isArray(n.effects)) for (const e of n.effects) if (e && e.type) {
      const key = e.type + ':' + (e.radius != null ? e.radius : '') + ':' + (e.offset ? e.offset.x + ',' + e.offset.y : '');
      if (!effects[key]) effects[key] = { type: e.type, radius: e.radius, offset: e.offset, spread: e.spread, color: e.color ? rgbHex(e.color) : undefined, visible: e.visible, samples: [] };
      if (effects[key].samples.length < 6) effects[key].samples.push(n.name);
    }
    if (Array.isArray(n.children)) for (const c of n.children) walk(c);
  };
  if (file && file.document) walk(file.document);
  for (const [name, st] of Object.entries((file && file.styles) || {})) {
    if (st && st.styleType === 'FILL' && st.fills) for (const f of st.fills) if (f && f.color) addColor(rgbHex(f.color), name);
    if (st && st.styleType && st.styleType !== 'FILL') effects[name] = { styleType: st.styleType, description: st.description || '', raw: st };
  }
  return {
    colors: [...allColors.values()],
    colorStyles: Object.entries((file && file.styles) || {}).filter(([, s]) => s.styleType === 'FILL').map(([name, s]) => ({ name, key: s.key, description: s.description || '' })),
    typography: Object.values(typography),
    textStyles: Object.entries((file && file.styles) || {}).filter(([, s]) => s.styleType === 'TEXT').map(([name, s]) => ({ name, key: s.key, description: s.description || '' })),
    effects: Object.values(effects),
    components: Object.values((file && file.components) || {}).length,
  };
}

function createFigmaOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const env = { ...(ctx.env || {}) };
  function token() { return cfg.token || env.FIGMA_ACCESS_TOKEN || process.env.FIGMA_ACCESS_TOKEN || ''; }
  function redact(s, tok) { let out = String(s == null ? '' : s); if (tok && tok.length >= 4) out = out.split(tok).join('[redacted]'); return out; }
  async function api(a, p) {
    const tok = token();
    if (!tok) return { error: 'FIGMA_ACCESS_TOKEN is not configured (set adapter env or secret file)' };
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), Math.min(Math.max(Number(a && a.timeoutMs) || 20000, 1000), 60000));
    try {
      const res = await fetch(API + p, { headers: { 'X-Figma-Token': tok, accept: 'application/json' }, signal: ac.signal, redirect: 'error' });
      const MAX_BYTES = 10 * 1024 * 1024;
      let txt;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader(); const chunks = []; let total = 0; let tooLarge = false;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            if (total + value.length > MAX_BYTES) { tooLarge = true; try { await reader.cancel(); } catch (_) { /* ignore */ } break; }
            chunks.push(Buffer.from(value)); total += value.length;
          }
        } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
        if (tooLarge) return { error: 'Figma response too large (max 10 MB)' };
        txt = Buffer.concat(chunks).toString('utf8');
      } else {
        txt = await res.text();
        if (txt.length > MAX_BYTES) return { error: 'Figma response too large (max 10 MB)' };
      }
      let body; try { body = JSON.parse(txt); } catch (_) { body = null; }
      if (!res.ok) return { error: redact('Figma API ' + res.status + ': ' + ((body && body.err) || (body && body.message) || txt.slice(0, 300)), tok) };
      return { body };
    } catch (e) { return { error: redact('Figma request failed: ' + (e && e.message ? e.message : String(e)), tok) }; }
    finally { clearTimeout(t); }
  }
  const fileKeySchema = (extra, req = []) => ({ type: 'object', properties: { fileKey: { type: 'string', description: 'Figma file key from the file URL (figma.com/design/<fileKey>/...)' }, ...(extra || {}) }, required: ['fileKey', ...req] });
  const tools = [
    {
      name: 'figma_comments', description: 'List comments on a Figma file (message, author, node id, created/resolved state). Read-only.',
      inputSchema: fileKeySchema({ limit: { type: 'number' } }),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const r = await api(a, '/files/' + encodeURIComponent(key) + '/comments');
        if (r.error) return errResult(r.error);
        const limit = Math.min(Math.max(Number(a && a.limit) || 50, 1), 200);
        const raw = (r.body && Array.isArray(r.body.comments)) ? r.body.comments : [];
        const comments = raw.slice(0, limit).map((c) => ({
          id: c.id || null,
          message: String(c.message || '').slice(0, 500),
          author: (c.user && (c.user.handle || c.user.email)) || null,
          nodeId: (c.client_meta && c.client_meta.node_id) || null,
          createdAt: c.created_at || null,
          resolved: !!c.resolved_at,
        }));
        return jsonText({ ok: true, fileKey: key, total: raw.length, truncated: raw.length > limit, comments });
      },
    },
    {
      name: 'figma_get_file', description: 'Fetch a Figma file summary: metadata, pages/top-level frames, components and styles counts (read-only).',
      inputSchema: fileKeySchema({ depth: { type: 'number' }, nodeLimit: { type: 'number' } }),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const depth = Math.min(Math.max(Number(a.depth) || 2, 1), 6);
        const r = await api(a, '/files/' + encodeURIComponent(key) + '?depth=' + depth);
        if (r.error) return errResult(r.error);
        const f = r.body;
        const pages = ((f.document && f.document.children) || []).map((p) => summarizeNode(p, Math.max(0, depth - 1)));
        const limit = Math.min(Math.max(Number(a.nodeLimit) || 40, 1), 200);
        return jsonText({
          ok: true, fileKey: key, name: f.name, lastModified: f.lastModified, version: f.version, editorType: f.editorType,
          thumbnailUrl: f.thumbnailUrl || null,
          counts: { pages: pages.length, components: Object.keys(f.components || {}).length, componentSets: Object.keys(f.componentSets || {}).length, styles: Object.keys(f.styles || {}).length },
          styles: Object.entries(f.styles || {}).slice(0, limit).map(([name, s]) => ({ name, key: s.key, styleType: s.styleType, description: s.description || '' })),
          components: Object.entries(f.components || {}).slice(0, limit).map(([name, c]) => ({ name, key: c.key, nodeId: c.node_id, description: c.description || '' })),
          pages: pages.slice(0, limit),
        });
      },
    },
    {
      name: 'figma_get_nodes', description: 'Fetch and summarize specific Figma nodes by id (frames/components/layers, text, fills, styles, boxes).',
      inputSchema: fileKeySchema({ ids: { type: 'array', items: { type: 'string' } }, depth: { type: 'number' } }, ['ids']),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const ids = (Array.isArray(a.ids) ? a.ids : String(a.ids || '').split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 50);
        if (!ids.length) return errResult('ids is required');
        const depth = Math.min(Math.max(Number(a.depth) || 2, 0), 6);
        const r = await api(a, '/files/' + encodeURIComponent(key) + '/nodes?ids=' + encodeURIComponent(ids.join(',')) + (depth ? '&depth=' + depth : ''));
        if (r.error) return errResult(r.error);
        const nodes = Object.entries(r.body.nodes || {}).map(([id, v]) => ({ id, name: v && v.document && v.document.name, components: v && v.components ? Object.keys(v.components).length : 0, node: summarizeNode(v && v.document, depth) }));
        return jsonText({ ok: true, fileKey: key, total: nodes.length, nodes });
      },
    },
    {
      name: 'figma_list_components', description: 'List components and component sets in a Figma file (keys, node ids, descriptions).',
      inputSchema: fileKeySchema({}),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const r = await api(a, '/files/' + encodeURIComponent(key) + '/components');
        if (r.error) return errResult(r.error);
        const comps = r.body.meta && r.body.meta.components ? r.body.meta.components : [];
        return jsonText({ ok: true, fileKey: key, total: comps.length, components: comps.map((c) => ({ key: c.key, nodeId: c.node_id, name: c.name, description: c.description || '', componentSetId: c.component_set_id || null, containingFrame: c.containing_frame || null })) });
      },
    },
    {
      name: 'figma_styles', description: 'List local paint/text/effect/grid styles in a Figma file.',
      inputSchema: fileKeySchema({}),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const r = await api(a, '/files/' + encodeURIComponent(key) + '/styles');
        if (r.error) return errResult(r.error);
        const styles = r.body.meta && r.body.meta.styles ? r.body.meta.styles : [];
        return jsonText({ ok: true, fileKey: key, total: styles.length, styles: styles.map((s) => ({ key: s.key, nodeId: s.node_id, name: s.name, styleType: s.style_type, description: s.description || '' })) });
      },
    },
    {
      name: 'figma_export_tokens', description: 'Extract design tokens from a Figma file: colors (hex + style names), typography scale, effects, components/styles counts.',
      inputSchema: fileKeySchema({ depth: { type: 'number' } }),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const r = await api(a, '/files/' + encodeURIComponent(key));
        if (r.error) return errResult(r.error);
        const tokens = collectTokens(r.body);
        return jsonText({ ok: true, fileKey: key, fileName: r.body.name || '', version: r.body.version || '', lastModified: r.body.lastModified || '', tokens });
      },
    },
    {
      name: 'figma_export_image', description: 'Get rendered image URLs for Figma node ids (format png/jpg/svg/pdf, scale).',
      inputSchema: fileKeySchema({ ids: { type: 'array', items: { type: 'string' } }, format: { type: 'string', enum: ['png', 'jpg', 'svg', 'pdf'] }, scale: { type: 'number' } }, ['ids']),
      handler: async (a) => {
        const key = String((a && a.fileKey) || '').trim(); if (!key) return errResult('fileKey is required');
        const ids = (Array.isArray(a.ids) ? a.ids : String(a.ids || '').split(',')).map((s) => String(s).trim()).filter(Boolean).slice(0, 100);
        if (!ids.length) return errResult('ids is required');
        const fmt = ['png', 'jpg', 'svg', 'pdf'].includes(String(a.format || 'png')) ? String(a.format || 'png') : 'png';
        const scale = Math.min(Math.max(Number(a.scale) || 1, 0.25), 4);
        const r = await api(a, '/images/' + encodeURIComponent(key) + '?ids=' + encodeURIComponent(ids.join(',')) + '&format=' + fmt + '&scale=' + scale);
        if (r.error) return errResult(r.error);
        return jsonText({ ok: true, fileKey: key, format: fmt, scale, images: r.body.images || {} });
      },
    },
  ];
    function prompts() {
    return [{ name: "inspect_figma", description: "Inspect a Figma file: structure, nodes, tokens/styles and comments (read-only)", arguments: [{ name: "file", description: "Figma file id or URL", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "inspect_figma") return null;
    const a0 = promptArg(args && args.file);
    const text = "Inspect this Figma file using Marina figma-own tools (read-only)" + (a0 ? " " + a0 : " (ask the user for the file)") + ":\n\n1. figma_own_get_file for structure, then figma_own_nodes / styles / tokens as needed.\n2. figma_own_comments to catch open design questions.\nSummarize layout structure and design tokens with concrete names/values.";
    return { description: "Inspect a Figma file: structure, nodes, tokens/styles and comments (read-only)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'figma-own', tools, prompts, getPrompt };
}

module.exports = { createFigmaOwnAdapter, summarizeNode, collectTokens, rgbHex };
