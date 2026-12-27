'use strict';
/**
 * Web research adapter (Marina own, MIT, zero deps): fetch/scrape pages into clean
 * markdown/text, multi-provider search (Brave/Exa/Tavily when keys are present,
 * DuckDuckGo HTML fallback), sitemap and robots parsing. Local/private network
 * targets are blocked unless allowLocal=true.
 */
const dns = require('node:dns');
const net = require('node:net');
const { text, errResult, promptArg } = require('./filesystem');
const VERSION = require('../../package.json').version;

function parseIPv6(h) {
  if (!h.includes(':')) return null;
  let s = h;
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    const oct = m[2].split('.').map(Number);
    if (oct.length !== 4 || oct.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
    s = m[1] + ((oct[0] << 8) | oct[1]).toString(16) + ':' + ((oct[2] << 8) | oct[3]).toString(16);
  }
  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  let parts;
  if (dbl.length === 2) {
    const l = dbl[0] ? dbl[0].split(':') : [];
    const r = dbl[1] ? dbl[1].split(':') : [];
    const missing = 8 - l.length - r.length;
    if (missing < 0) return null;
    parts = [...l, ...Array(missing).fill('0'), ...r];
  } else parts = s.split(':');
  if (parts.length !== 8) return null;
  const nums = parts.map((x) => parseInt(x || '0', 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}
function ipv4Octets(h) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? o : null;
}
function isLocalIPv4(o) {
  const [a, b, c] = o;
  if (a === 0 || a === 10 || a === 127) return true; // unspecified/private/loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol assignments / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}
function embeddedV4Local(hi, lo) {
  return isLocalIPv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
}
function isLocalIPv6(v6) {
  if (v6.every((x) => x === 0)) return true; // :: unspecified
  if (v6.slice(0, 7).every((x) => x === 0) && v6[7] === 1) return true; // ::1 loopback
  if ((v6[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((v6[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7 (includes fd00::/8)
  if ((v6[0] & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if (v6[0] === 0x2001 && v6[1] === 0x0db8) return true; // documentation
  if (v6[0] === 0x2001 && v6[1] === 0x0000) return true; // Teredo 2001::/32
  if (v6[0] === 0x0064 && v6[1] === 0xff9b && v6[2] === 1) return true; // local-use NAT64 64:ff9b:1::/48
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-translated ::ffff:0:a.b.c.d
  if (v6[0] === 0 && v6[1] === 0 && v6[2] === 0 && v6[3] === 0 && v6[4] === 0 && v6[5] === 0xffff) {
    return embeddedV4Local(v6[6], v6[7]);
  }
  if (v6[0] === 0 && v6[1] === 0 && v6[2] === 0 && v6[3] === 0 && v6[4] === 0xffff && v6[5] === 0) {
    return embeddedV4Local(v6[6], v6[7]);
  }
  // IPv4-compatible ::a.b.c.d
  if (v6[0] === 0 && v6[1] === 0 && v6[2] === 0 && v6[3] === 0 && v6[4] === 0 && v6[5] === 0) {
    return embeddedV4Local(v6[6], v6[7]);
  }
  // Well-known NAT64 prefix 64:ff9b::/96 embeds an IPv4 address in the last 32 bits
  if (v6[0] === 0x0064 && v6[1] === 0xff9b && v6[2] === 0 && v6[3] === 0 && v6[4] === 0 && v6[5] === 0) {
    return embeddedV4Local(v6[6], v6[7]);
  }
  // 6to4 2002::/16 embeds IPv4 in groups 1-2
  if (v6[0] === 0x2002) return embeddedV4Local(v6[1], v6[2]);
  return false;
}
function isLocalHost(host) {
  let h = String(host || '').toLowerCase().trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/\.+$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  const v4 = ipv4Octets(h);
  if (v4) return isLocalIPv4(v4);
  const v6 = parseIPv6(h);
  if (v6) return isLocalIPv6(v6);
  return false;
}
/** Resolve a hostname and reject if any address is local/private (DNS-based SSRF guard). */
async function checkDnsPublic(host, cache) {
  const bare = String(host || '').toLowerCase().trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/\.+$/, '');
  if (!bare) return 'local/private address blocked (set allowLocal=true in web adapter config to allow)';
  if (isLocalHost(bare)) return 'local/private address blocked (set allowLocal=true in web adapter config to allow)';
  if (cache && cache.has(bare)) return cache.get(bare);
  let err = null;
  if (net.isIP(bare)) err = null; // already classified above as public
  else {
    try {
      const addrs = await dns.promises.lookup(bare, { all: true, verbatim: true });
      if (!addrs.length) err = 'DNS lookup returned no addresses for ' + bare;
      else if (addrs.some((a) => isLocalHost(a.address))) err = 'local/private address blocked after DNS lookup: ' + bare;
    } catch (e) {
      err = 'DNS lookup failed for ' + bare + ': ' + (e && e.code ? e.code : (e && e.message ? e.message : String(e)));
    }
  }
  if (cache) cache.set(bare, err);
  return err;
}

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_) { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch (_) { return ''; } });
}
function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function safeHref(raw) {
  const href = decodeEntities(String(raw || ''))
    .replace(/&colon;/gi, ':').replace(/&NewLine;/gi, '\n').replace(/&Tab;/gi, '\t')
    .trim();
  if (!href || /[\u0000-\u001f\u007f]/.test(href)) return null;
  const compact = href.replace(/[\s\u0000-\u001f\u007f]+/g, '');
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (m && !['http', 'https', 'mailto'].includes(m[1].toLowerCase())) return null;
  return href;
}
const DENY_REQUEST_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'keep-alive', 'cookie', 'authorization', 'x-api-key', 'api-key', 'x-auth-token']);
function sanitizeHeaders(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (++n > 30) break;
    const name = String(k || '').trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(name)) continue;
    if (DENY_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    const val = Array.isArray(v) ? v.join(', ') : String(v == null ? '' : v);
    if (/[\r\n\0]/.test(val) || val.length > 2000) continue;
    out[name] = val;
  }
  return out;
}
function htmlToMarkdown(html) {
  let s = String(html || '');
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => '\n\n' + '#'.repeat(Number(lvl)) + ' ' + stripTags(inner) + '\n\n');
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const safe = safeHref(href);
    const textPart = stripTags(label);
    return safe ? '[' + textPart + '](' + safe + ')' : textPart;
  });
  s = s.replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*>/gi, (_, alt) => '![' + alt + ']');
  s = s.replace(/<(?:pre|code)[^>]*>([\s\S]*?)<\/(?:pre|code)>/gi, (_, code) => '\n```\n' + decodeEntities(String(code).replace(/<[^>]+>/g, '')) + '\n```\n');
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, li) => '\n- ' + stripTags(li));
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|section|article|tr|ul|ol|table|blockquote)>/gi, '\n\n');
  s = s.replace(/<[^>]+>/g, ' ');
  return decodeEntities(s).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}
function extractLinks(html, baseUrl) {
  const out = []; const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(String(html || ''))) && out.length < 200) {
    const rawHref = decodeEntities(m[1]).trim();
    if (!rawHref || rawHref.startsWith('#')) continue;
    const clean = safeHref(rawHref);
    if (!clean || /^mailto:/i.test(clean)) continue;
    let href;
    try { href = new URL(clean, baseUrl); } catch (_) { continue; }
    if (!/^https?:$/.test(href.protocol)) continue;
    if (seen.has(href.toString())) continue;
    const urlStr = href.toString();
    seen.add(urlStr);
    out.push({ href: urlStr, text: stripTags(m[2]).slice(0, 160) });
  }
  return out;
}
function extractMeta(html) {
  const s = String(html || '');
  const title = stripTags((s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const desc = decodeEntities(((s.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || s.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) || [])[1]) || '');
  const headings = []; const hre = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi; let m;
  while ((m = hre.exec(s)) && headings.length < 60) headings.push({ level: Number(m[1]), text: stripTags(m[2]).slice(0, 200) });
  return { title, description: desc.trim(), headings };
}
function safeUrl(raw, allowedDomains, allowLocal) {
  let u; try { u = new URL(String(raw || '').trim()); } catch (_) { return { error: 'invalid url' }; }
  if (!/^https?:$/.test(u.protocol)) return { error: 'only http/https supported' };
  const host = u.hostname.toLowerCase();
  const bareHost = host.replace(/\.+$/, '');
  if (!allowLocal && isLocalHost(host)) return { error: 'local/private address blocked (set allowLocal=true in web adapter config to allow)' };
  if (Array.isArray(allowedDomains) && allowedDomains.length) {
    const ok = allowedDomains.some((d) => { const dom = String(d || '').toLowerCase().trim().replace(/^\*\./, '').replace(/\.+$/, ''); return dom && (bareHost === dom || bareHost.endsWith('.' + dom)); });
    if (!ok) return { error: 'host not in allowedDomains: ' + host };
  }
  return { url: u };
}
async function fetchText(rawUrl, opts) {
  let hop = safeUrl(rawUrl, opts.allowedDomains, opts.allowLocal);
  if (hop.error) return { error: hop.error };
  const maxBytes = clamp(opts.maxBytes || opts.max || 500000, 1000, 2000000);
  const timeoutMs = clamp(opts.timeoutMs || 15000, 500, 60000);
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  const dnsCache = new Map();
  try {
    let res = null;
    let headers = { 'user-agent': 'Marina-Web/' + VERSION + ' (local)', accept: opts.accept || '*/*', ...sanitizeHeaders(opts.headers) };
    for (let hops = 0; hops <= 5; hops++) {
      if (!opts.allowLocal) {
        const dnsErr = await checkDnsPublic(hop.url.hostname, dnsCache);
        if (dnsErr) return { error: dnsErr };
      }
      res = await fetch(hop.url.toString(), { redirect: 'manual', headers, signal: ac.signal });
      const status = res.status;
      const location = res.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        try { await res.body?.cancel(); } catch (_) { /* ignore */ }
        if (hops === 5) return { error: 'too many redirects (max 5)' };
        let next; try { next = new URL(location, hop.url); } catch (_) { return { error: 'invalid redirect location' }; }
        const nh = safeUrl(next.toString(), opts.allowedDomains, opts.allowLocal);
        if (nh.error) return { error: 'redirect ' + nh.error };
        if (next.origin !== hop.url.origin) {
          headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(authorization|cookie|proxy-authorization|x-api-key|api-key|x-auth-token)$/i.test(k)));
        }
        hop = nh;
        continue;
      }
      break;
    }
    let buf; let truncated = false;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader(); const chunks = []; let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.length) continue;
          if (total + value.length > maxBytes) {
            const room = Math.max(0, maxBytes - total);
            if (room > 0) chunks.push(Buffer.from(value.slice(0, room)));
            total += room; truncated = true;
            try { await reader.cancel(); } catch (_) { /* ignore */ }
            break;
          }
          chunks.push(Buffer.from(value)); total += value.length;
        }
      } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
      buf = Buffer.concat(chunks);
    } else {
      const b = Buffer.from(await res.arrayBuffer());
      truncated = b.length > maxBytes;
      buf = b.slice(0, maxBytes);
    }
    return { status: res.status, ok: res.status >= 200 && res.status < 300, url: hop.url.toString(), contentType: res.headers.get('content-type') || '', bytes: buf.length, truncated, body: buf.toString('utf8') };
  } catch (e) {
    return { error: 'fetch failed: ' + (e && e.message ? e.message : String(e)) };
  } finally { clearTimeout(t); }
}

function createWebAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const env = { ...(ctx.env || {}) };
  const allowedDomains = Array.isArray(cfg.allowedDomains) ? cfg.allowedDomains : [];
  const allowLocal = cfg.allowLocal === true;
  const fetchOpts = (a) => ({ allowedDomains, allowLocal, maxBytes: a && a.maxBytes, timeoutMs: a && a.timeoutMs, headers: a && a.headers, accept: a && a.accept });
  const tools = [
    {
      name: 'web_fetch', description: 'Fetch a web page or API URL and return clean markdown/text (scripts/styles stripped), title, links and metadata. Blocks local/private targets by default (only config.allowLocal=true enables them; tool arguments cannot override).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, format: { type: 'string', enum: ['markdown', 'text', 'html', 'json'] }, maxChars: { type: 'number' }, maxBytes: { type: 'number' }, timeoutMs: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await fetchText(a.url, { ...fetchOpts(a), accept: a.format === 'json' ? 'application/json' : 'text/html,application/xhtml+xml,text/plain,*/*' });
        if (r.error) return errResult(r.error);
        const ct = r.contentType || '';
        let content = r.body;
        if (a.format === 'json' || /json/i.test(ct)) {
          try { content = JSON.stringify(JSON.parse(r.body), null, 2); } catch (_) { content = r.body; }
        } else if (a.format === 'text' || /^text\/plain/i.test(ct)) content = r.body;
        else if (a.format === 'html') content = r.body;
        else content = /html/i.test(ct) || /<html|<body|<h1/i.test(r.body) ? htmlToMarkdown(r.body) : r.body;
        const maxChars = clamp(a.maxChars || 20000, 500, 200000);
        const truncated = content.length > maxChars;
        if (truncated) content = content.slice(0, maxChars) + '\n...[truncated]';
        return jsonText({ ok: r.ok, status: r.status, url: r.url, contentType: ct, bytes: r.bytes, truncated: truncated || r.truncated, content });
      },
    },
    {
      name: 'web_scrape', description: 'Scrape structured page data: title, meta description, headings, links list and markdown content.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, maxLinks: { type: 'number' }, maxChars: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await fetchText(a.url, fetchOpts(a));
        if (r.error) return errResult(r.error);
        const meta = extractMeta(r.body);
        const links = extractLinks(r.body, r.url).slice(0, clamp(a.maxLinks || 40, 1, 200));
        const md = htmlToMarkdown(r.body);
        const maxChars = clamp(a.maxChars || 12000, 500, 200000);
        return jsonText({ ok: r.ok, status: r.status, url: r.url, ...meta, links, content: md.length > maxChars ? md.slice(0, maxChars) + '\n...[truncated]' : md });
      },
    },
    {
      name: 'web_search', description: 'Web search: uses BRAVE_API_KEY, EXA_API_KEY or TAVILY_API_KEY when configured; otherwise DuckDuckGo HTML results. Returns title/url/snippet.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' }, provider: { type: 'string', enum: ['auto', 'brave', 'exa', 'tavily', 'duckduckgo'] } }, required: ['query'] },
      handler: async (a) => {
        const query = String((a && a.query) || '').trim(); if (!query) return errResult('query is required');
        const limit = clamp(a.limit || 8, 1, 20);
        const want = (a.provider || 'auto').toLowerCase();
        const keys = {
          brave: env.BRAVE_API_KEY || process.env.BRAVE_API_KEY,
          exa: env.EXA_API_KEY || process.env.EXA_API_KEY,
          tavily: env.TAVILY_API_KEY || process.env.TAVILY_API_KEY,
        };
        try {
          if ((want === 'brave' || (want === 'auto' && keys.brave))) {
            if (!keys.brave) return errResult('BRAVE_API_KEY is not configured');
            const res = await fetch('https://api.search.brave.com/res/v1/web/search?q=' + encodeURIComponent(query) + '&count=' + limit, { headers: { accept: 'application/json', 'x-subscription-token': keys.brave }, signal: AbortSignal.timeout(15000) });
            const j = await res.json();
            const results = ((j.web && j.web.results) || []).slice(0, limit).map((r) => ({ title: r.title, url: r.url, snippet: stripTags(r.description || '') }));
            return jsonText({ ok: res.ok, provider: 'brave', query, total: results.length, results });
          }
          if ((want === 'exa' || (want === 'auto' && keys.exa))) {
            if (!keys.exa) return errResult('EXA_API_KEY is not configured');
            const res = await fetch('https://api.exa.ai/search', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': keys.exa }, body: JSON.stringify({ query, numResults: limit, contents: { text: { maxCharacters: 500 } } }), signal: AbortSignal.timeout(15000) });
            const j = await res.json();
            const results = (j.results || []).slice(0, limit).map((r) => ({ title: r.title, url: r.url, snippet: r.text || r.highlights?.[0] || '' }));
            return jsonText({ ok: res.ok, provider: 'exa', query, total: results.length, results });
          }
          if ((want === 'tavily' || (want === 'auto' && keys.tavily))) {
            if (!keys.tavily) return errResult('TAVILY_API_KEY is not configured');
            const res = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_key: keys.tavily, query, max_results: limit }), signal: AbortSignal.timeout(15000) });
            const j = await res.json();
            const results = (j.results || []).slice(0, limit).map((r) => ({ title: r.title, url: r.url, snippet: r.content || '' }));
            return jsonText({ ok: res.ok, provider: 'tavily', query, total: results.length, results });
          }
          // DuckDuckGo HTML fallback (no API key).
          const url = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query);
          const r = await fetchText(url, { allowedDomains: [], allowLocal: false, maxBytes: 500000, timeoutMs: 15000, accept: 'text/html' });
          if (r.error) return errResult(r.error);
          const results = []; const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
          let m;
          while ((m = re.exec(r.body)) && results.length < limit) {
            let href = decodeEntities(m[1]);
            const dm = href.match(/[?&]uddg=([^&]+)/);
            if (dm) { try { href = decodeURIComponent(dm[1]); } catch (_) { /* keep */ } }
            if (href.startsWith('//')) href = 'https:' + href;
            results.push({ title: stripTags(m[2]), url: href, snippet: stripTags(m[3] || m[4] || '') });
          }
          return jsonText({ ok: r.ok, provider: 'duckduckgo', query, total: results.length, results });
        } catch (e) { return errResult('search failed: ' + (e && e.message ? e.message : String(e))); }
      },
    },
    {
      name: 'web_rss_feed', description: 'Fetch and parse an RSS/Atom feed into items (title, link, date, description).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, limit: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await fetchText(a.url, { ...fetchOpts(a), accept: 'application/rss+xml,application/xml,text/xml,*/*' });
        if (r.error) return errResult(r.error);
        const limit = clamp(a.limit || 10, 1, 50);
        const items = [];
        const pick = (block, tag) => {
          const m = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'i').exec(block);
          return m ? stripTags(m[1]) : '';
        };
        const blocks = [...String(r.body).matchAll(/<item[\s\S]*?<\/item>/gi)].map((m) => m[0]);
        const effective = blocks.length ? blocks : [...String(r.body).matchAll(/<entry[\s\S]*?<\/entry>/gi)].map((m) => m[0]);
        for (const block of effective) {
          if (items.length >= limit) break;
          const linkText = pick(block, 'link');
          const hrefMatch = /<link[^>]*href=["']([^"']+)["']/i.exec(block);
          items.push({
            title: pick(block, 'title'),
            link: linkText || (hrefMatch ? decodeEntities(hrefMatch[1]) : ''),
            date: pick(block, 'pubDate') || pick(block, 'published') || pick(block, 'updated'),
            description: pick(block, 'description').slice(0, 400) || pick(block, 'summary').slice(0, 400),
          });
        }
        return jsonText({ ok: r.ok, status: r.status, url: r.url, total: items.length, truncated: effective.length > limit, items });
      },
    },
    {
      name: 'web_extract_links', description: 'Extract links (href + anchor text) from a page without fetching its full content.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, limit: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await fetchText(a.url, { ...fetchOpts(a), accept: 'text/html,*/*' });
        if (r.error) return errResult(r.error);
        const limit = clamp(a.limit || 50, 1, 200);
        const all = extractLinks(r.body, r.url);
        const links = all.slice(0, limit);
        return jsonText({ ok: r.ok, status: r.status, url: r.url, total: links.length, truncated: all.length > links.length || all.length >= 200, links });
      },
    },
    {
      name: 'web_sitemap', description: 'Fetch and parse a sitemap.xml (urlset or sitemapindex) into a list of URLs.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, limit: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await fetchText(a.url, { ...fetchOpts(a), accept: 'application/xml,text/xml,*/*' });
        if (r.error) return errResult(r.error);
        const locs = [...String(r.body).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]));
        const limit = clamp(a.limit || 200, 1, 2000);
        return jsonText({ ok: r.ok, url: r.url, type: /<sitemapindex/i.test(r.body) ? 'sitemapindex' : 'urlset', total: locs.length, urls: locs.slice(0, limit) });
      },
    },
    {
      name: 'web_robots', description: 'Fetch and parse robots.txt (rules, sitemaps, crawl-delay).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      handler: async (a) => {
        let u; try { u = new URL(String(a.url)); } catch (_) { return errResult('invalid url'); }
        const robots = u.origin + '/robots.txt';
        const r = await fetchText(robots, fetchOpts(a));
        if (r.error) return errResult(r.error);
        const sitemaps = []; const groups = []; let cur = null;
        for (const raw of r.body.split(/\r?\n/)) {
          const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
          const idx = line.indexOf(':'); if (idx < 0) continue;
          const k = line.slice(0, idx).trim().toLowerCase(); const v = line.slice(idx + 1).trim();
          if (k === 'user-agent') { cur = { agents: [v], rules: [] }; groups.push(cur); }
          else if (k === 'sitemap') sitemaps.push(v);
          else if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ type: k, path: v });
        }
        return jsonText({ ok: r.ok, url: robots, status: r.status, sitemaps, groups: groups.slice(0, 50), raw: r.body.slice(0, 8000) });
      },
    },
  ];
    function prompts() {
    return [{ name: "research_web", description: "Research a topic on the web: search, fetch the best sources, summarize with links", arguments: [{ name: "query", description: "Topic or question to research", required: true }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "research_web") return null;
    const a0 = promptArg(args && args.query);
    const text = "Research this topic using Marina web tools" + (a0 ? " " + a0 : " (ask the user what to research)") + ":\n\n1. web_search for sources, then web_fetch the most relevant ones (web_scrape if structured data is needed).\n2. Cross-check claims across at least two sources when they matter.\nSummarize with concrete source URLs; say what you could not verify.";
    return { description: "Research a topic on the web: search, fetch the best sources, summarize with links", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'web', tools, prompts, getPrompt };
}

module.exports = { createWebAdapter, htmlToMarkdown, stripTags, decodeEntities, extractLinks, isLocalHost, checkDnsPublic, safeHref, sanitizeHeaders };
