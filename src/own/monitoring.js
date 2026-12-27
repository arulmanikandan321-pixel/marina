'use strict';
/**
 * Monitoring, analytics & payments own adapters (Marina own, MIT, zero deps).
 * Read-only REST wrappers for Stripe, Sentry and PostHog using their public APIs
 * with tokens from adapter envVars / secret files / process env.
 */
const { text, errResult, promptArg } = require('./filesystem');

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
const MAX_API_BYTES = 5 * 1024 * 1024;
function redactText(s, secrets) {
  let out = String(s == null ? '' : s);
  const list = Array.isArray(secrets) ? secrets : (secrets ? [secrets] : []);
  for (const sec of list) { if (sec && String(sec).length >= 4) out = out.split(String(sec)).join('[redacted]'); }
  return out;
}
function validateApiUrl(raw) {
  let u; try { u = new URL(String(raw)); } catch (_) { return null; }
  if (u.username || u.password) return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const loop = h === 'localhost' || h === '::1' || (() => {
    const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    return !!m && m.slice(1).every((x) => Number(x) <= 255);
  })();
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loop)) return null;
  return u;
}
function normalizeBase(raw, fallback) {
  const u = validateApiUrl(String(raw || fallback || '').trim());
  if (!u) return null;
  u.hash = ''; u.search = '';
  return u.toString().replace(/\/+$/, '');
}
async function readBodyLimited(res, maxBytes = MAX_API_BYTES) {
  let txt;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader(); const chunks = []; let total = 0; let tooLarge = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (total + value.length > maxBytes) { tooLarge = true; try { await reader.cancel(); } catch (_) { /* ignore */ } break; }
        chunks.push(Buffer.from(value)); total += value.length;
      }
    } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
    if (tooLarge) return { tooLarge: true, text: '' };
    txt = Buffer.concat(chunks).toString('utf8');
  } else {
    txt = await res.text();
    if (txt.length > maxBytes) return { tooLarge: true, text: '' };
  }
  return { tooLarge: false, text: txt };
}
async function httpJson(url, opts = {}) {
  if (!validateApiUrl(url)) return { error: 'API URL must use https:// (loopback http:// allowed for local testing) and must not include credentials' };
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), Math.min(Math.max(Number(opts.timeoutMs) || 15000, 1000), 60000));
  const secrets = opts.redact;
  try {
    const res = await fetch(url, { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body, signal: ac.signal, redirect: 'error' });
    const limited = await readBodyLimited(res, MAX_API_BYTES);
    if (limited.tooLarge) return { error: 'response too large (max 5 MB)', status: res.status };
    const txt = limited.text; let body; try { body = JSON.parse(txt); } catch (_) { body = { raw: redactText(txt.slice(0, 4000), secrets) }; }
    if (!res.ok) {
      const err = body && (body.error?.message || body.detail || body.message || body.error || body.raw);
      return { error: redactText('HTTP ' + res.status + ': ' + String(typeof err === 'string' ? err : JSON.stringify(err)).slice(0, 400), secrets), status: res.status };
    }
    return { ok: true, status: res.status, body };
  } catch (e) { return { error: redactText('request failed: ' + (e && e.message ? e.message : String(e)), secrets) }; }
  finally { clearTimeout(t); }
}
function envOf(ctx, cfg) { return { ...(ctx && ctx.env ? ctx.env : {}), ...(cfg && cfg.envVars ? cfg.envVars : {}) }; }
function maskSecretFields(value, depth = 0) {
  if (depth > 6 || value == null) return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => maskSecretFields(v, depth + 1));
  if (typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (/^(client_secret|secret|password|api_key|private_key|access_token|refresh_token|authorization)$/i.test(k)) out[k] = '[redacted]';
    else out[k] = maskSecretFields(v, depth + 1);
  }
  return out;
}

// ── Stripe ────────────────────────────────────────────────────────────────────
const STRIPE_RESOURCES = new Set(['customers', 'payment_intents', 'subscriptions', 'invoices', 'charges', 'events', 'refunds', 'payouts', 'balance_transactions', 'products', 'prices', 'disputes', 'checkout/sessions']);
const STRIPE_SEARCH = new Set(['customers', 'charges', 'invoices', 'payment_intents', 'subscriptions', 'prices', 'products']);
function createStripeOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  function key() { const e = envOf(ctx, cfg); return cfg.secretKey || e.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY || ''; }
  async function stripe(p, opts = {}) {
    const tok = key(); if (!tok) return { error: 'STRIPE_SECRET_KEY is not configured' };
    const base = normalizeBase(cfg.baseUrl, 'https://api.stripe.com/v1');
    if (!base) return { error: 'Stripe baseUrl must use https:// (loopback http:// allowed for local testing) without credentials' };
    return httpJson(base + p, { method: opts.method || 'GET', headers: { authorization: 'Bearer ' + tok, ...(opts.headers || {}) }, body: opts.body, timeoutMs: opts.timeoutMs, redact: [tok] });
  }
  const qs = (obj) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? '?' + s : ''; };
  const tools = [
    {
      name: 'stripe_balance', description: 'Get Stripe account balance (available/pending by currency).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => { const r = await stripe('/balance'); return r.error ? errResult(r.error) : jsonText({ ok: true, ...r.body }); },
    },
    {
      name: 'stripe_list', description: 'List Stripe resources (customers, payment_intents, subscriptions, invoices, charges, events, refunds, payouts, balance_transactions, products, prices, disputes, checkout/sessions) read-only.',
      inputSchema: { type: 'object', properties: { resource: { type: 'string' }, limit: { type: 'number' }, startingAfter: { type: 'string' }, createdGte: { type: 'number' }, status: { type: 'string' }, customer: { type: 'string' }, eventType: { type: 'string' } }, required: ['resource'] },
      handler: async (a) => {
        const res = String((a && a.resource) || '').replace(/^\/+/, ''); if (!STRIPE_RESOURCES.has(res)) return errResult('unsupported Stripe resource: ' + res);
        const p = qs({ limit: clamp(a.limit || 20, 1, 100), starting_after: a.startingAfter, created: a.createdGte ? JSON.stringify({ gte: Number(a.createdGte) }) : undefined, status: a.status, customer: a.customer, type: a.eventType });
        const r = await stripe('/' + res + p);
        if (r.error) return errResult(r.error);
        const data = maskSecretFields(Array.isArray(r.body.data) ? r.body.data : []);
        return jsonText({ ok: true, resource: res, hasMore: !!r.body.has_more, count: data.length, data });
      },
    },
    {
      name: 'stripe_get', description: 'Retrieve one Stripe object by resource + id (e.g. customers/cus_123, payment_intents/pi_123).',
      inputSchema: { type: 'object', properties: { resource: { type: 'string' }, id: { type: 'string' } }, required: ['resource', 'id'] },
      handler: async (a) => {
        const res = String((a && a.resource) || '').replace(/^\/+/, ''); const id = String((a && a.id) || '').trim();
        if (!STRIPE_RESOURCES.has(res)) return errResult('unsupported Stripe resource: ' + res);
        if (!/^[A-Za-z0-9_]+$/.test(id)) return errResult('invalid Stripe object id');
        const r = await stripe('/' + res + '/' + id);
        return r.error ? errResult(r.error) : jsonText({ ok: true, object: maskSecretFields(r.body) });
      },
    },
    {
      name: 'stripe_search', description: 'Search Stripe resources using Stripe query syntax (e.g. query: "email:\'a@b.com\'" or "status:\'open\'").',
      inputSchema: { type: 'object', properties: { resource: { type: 'string' }, query: { type: 'string' }, limit: { type: 'number' } }, required: ['resource', 'query'] },
      handler: async (a) => {
        const res = String((a && a.resource) || '').replace(/^\/+/, ''); if (!STRIPE_SEARCH.has(res)) return errResult('resource does not support Stripe search: ' + res);
        const r = await stripe('/' + res + '/search' + qs({ query: a.query, limit: clamp(a.limit || 20, 1, 100) }));
        if (r.error) return errResult(r.error);
        const data = maskSecretFields(Array.isArray(r.body.data) ? r.body.data : []);
        return jsonText({ ok: true, resource: res, hasMore: !!r.body.has_more, count: data.length, data });
      },
    },
    {
      name: 'stripe_subscription_summary', description: 'Summarize subscriptions by status and plan/price (counts + active list) for billing triage.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const max = clamp(a && a.limit || 100, 1, 100);
        const r = await stripe('/subscriptions' + qs({ status: 'all', limit: max }));
        if (r.error) return errResult(r.error);
        const byStatus = {}; const byPrice = {};
        for (const s of r.body.data || []) {
          byStatus[s.status] = (byStatus[s.status] || 0) + 1;
          const price = s.items && s.items.data && s.items.data[0] && s.items.data[0].price;
          const key = price ? (price.nickname || price.id || 'unknown') : 'unknown';
          byPrice[key] = (byPrice[key] || 0) + 1;
        }
        return jsonText({ ok: true, sampled: (r.body.data || []).length, hasMore: !!r.body.has_more, byStatus, byPrice });
      },
    },
  ];
    function prompts() {
    return [{ name: "stripe_summary", description: "Stripe billing snapshot: balance and subscription summary (read-only)", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "stripe_summary") return null;
    const a0 = promptArg(args && args.task);
    const text = "Give a Stripe billing snapshot using Marina stripe-own tools (read-only):\n\n1. stripe_balance for available/pending funds.\n2. stripe_subscription_summary for counts by status/plan.\n3. stripe_list only if the user asks about a specific resource type.\nNever create/update anything in a summary task." + (a0 ? "" + a0 : "") + "";
    return { description: "Stripe billing snapshot: balance and subscription summary (read-only)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'stripe-own', tools, prompts, getPrompt };
}

// ── Sentry ────────────────────────────────────────────────────────────────────
function createSentryOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  function token() { const e = envOf(ctx, cfg); return cfg.token || e.SENTRY_AUTH_TOKEN || process.env.SENTRY_AUTH_TOKEN || ''; }
  function orgOf(a) { const e = envOf(ctx, cfg); return (a && a.org) || cfg.org || e.SENTRY_ORG || process.env.SENTRY_ORG || ''; }
  function base() {
    const e = envOf(ctx, cfg);
    const root = normalizeBase(cfg.url || e.SENTRY_URL || process.env.SENTRY_URL || 'https://sentry.io', 'https://sentry.io');
    return root ? root + '/api/0' : null;
  }
  async function sentry(p, to) {
    const tok = token(); if (!tok) return { error: 'SENTRY_AUTH_TOKEN is not configured' };
    const root = base(); if (!root) return { error: 'Sentry URL must use https:// (loopback http:// allowed for local testing) without credentials' };
    return httpJson(root + p, { headers: { authorization: 'Bearer ' + tok, accept: 'application/json' }, timeoutMs: to, redact: [tok] });
  }
  const qs = (obj) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? '?' + s : ''; };
  const tools = [
    {
      name: 'sentry_projects', description: 'List Sentry projects for an organization (defaults to SENTRY_ORG).',
      inputSchema: { type: 'object', properties: { org: { type: 'string' } } },
      handler: async (a) => { const org = orgOf(a); if (!org) return errResult('SENTRY_ORG or org is required'); const r = await sentry('/organizations/' + encodeURIComponent(org) + '/projects/'); if (r.error) return errResult(r.error); return jsonText({ ok: true, org, projects: (r.body || []).map((p) => ({ slug: p.slug, name: p.name, platform: p.platform, status: p.status, dateCreated: p.dateCreated, team: p.team && p.team.slug })) }); },
    },
    {
      name: 'sentry_issues', description: 'List/search Sentry issues for an organization, optionally filtered by project, query and statsPeriod.',
      inputSchema: { type: 'object', properties: { org: { type: 'string' }, project: { type: 'string' }, query: { type: 'string' }, statsPeriod: { type: 'string' }, limit: { type: 'number' }, sort: { type: 'string' } } },
      handler: async (a) => {
        const org = orgOf(a); if (!org) return errResult('SENTRY_ORG or org is required');
        const limit = clamp(a && a.limit || 25, 1, 100);
        const p = a && a.project ? '/projects/' + encodeURIComponent(org) + '/' + encodeURIComponent(a.project) + '/issues/' : '/organizations/' + encodeURIComponent(org) + '/issues/';
        const r = await sentry(p + qs({ query: (a && a.query) || 'is:unresolved', statsPeriod: (a && a.statsPeriod) || '24h', limit, sort: (a && a.sort) || 'freq' }));
        if (r.error) return errResult(r.error);
        return jsonText({ ok: true, org, project: (a && a.project) || null, issues: (r.body || []).map((i) => ({ id: i.id, shortId: i.shortId, title: i.title, culprit: i.culprit, level: i.level, status: i.status, count: i.count, userCount: i.userCount, firstSeen: i.firstSeen, lastSeen: i.lastSeen, permalink: i.permalink })) });
      },
    },
    {
      name: 'sentry_issue', description: 'Get a Sentry issue by numeric id with latest event tags/metadata when available.',
      inputSchema: { type: 'object', properties: { org: { type: 'string' }, issueId: { type: 'string' } }, required: ['issueId'] },
      handler: async (a) => {
        const org = orgOf(a); if (!org) return errResult('SENTRY_ORG or org is required');
        const id = String(a.issueId || '').replace(/[^0-9]/g, ''); if (!id) return errResult('numeric issueId is required');
        const r = await sentry('/organizations/' + encodeURIComponent(org) + '/issues/' + id + '/');
        if (r.error) return errResult(r.error);
        const i = r.body || {};
        return jsonText({ ok: true, issue: { id: i.id, shortId: i.shortId, title: i.title, culprit: i.culprit, level: i.level, status: i.status, count: i.count, userCount: i.userCount, firstSeen: i.firstSeen, lastSeen: i.lastSeen, metadata: i.metadata, tags: (i.tags || []).map((t) => ({ key: t.key, value: t.value })), permalink: i.permalink } });
      },
    },
    {
      name: 'sentry_events', description: 'List events for a Sentry issue (latest first, with limited context/tags/messages).',
      inputSchema: { type: 'object', properties: { org: { type: 'string' }, issueId: { type: 'string' }, limit: { type: 'number' } }, required: ['issueId'] },
      handler: async (a) => {
        const org = orgOf(a); if (!org) return errResult('SENTRY_ORG or org is required');
        const id = String(a.issueId || '').replace(/[^0-9]/g, ''); if (!id) return errResult('numeric issueId is required');
        const r = await sentry('/organizations/' + encodeURIComponent(org) + '/issues/' + id + '/events/' + qs({ limit: clamp(a.limit || 10, 1, 50) }));
        if (r.error) return errResult(r.error);
        return jsonText({ ok: true, issueId: id, events: (r.body || []).map((e) => ({ eventID: e.eventID, dateCreated: e.dateCreated, user: e.user && (e.user.id || e.user.username) ? { id: e.user.id || null, username: e.user.username || null } : undefined, tags: (e.tags || []).slice(0, 20), message: e.message || (e.entries || []).find((x) => x.type === 'message')?.data?.formatted || '' })) });
      },
    },
    {
      name: 'sentry_releases', description: 'List Sentry releases for an organization (optionally filtered by project).',
      inputSchema: { type: 'object', properties: { org: { type: 'string' }, project: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const org = orgOf(a); if (!org) return errResult('SENTRY_ORG or org is required');
        const p = a && a.project ? '/projects/' + encodeURIComponent(org) + '/' + encodeURIComponent(a.project) + '/releases/' : '/organizations/' + encodeURIComponent(org) + '/releases/';
        const r = await sentry(p + qs({ per_page: clamp(a && a.limit || 20, 1, 100) }));
        if (r.error) return errResult(r.error);
        return jsonText({ ok: true, releases: (r.body || []).map((x) => ({ version: x.version, dateCreated: x.dateCreated, dateReleased: x.dateReleased, newGroups: x.newGroups, commitCount: x.commitCount || x.projectcommitCount || 0 })) });
      },
    },
  ];
    function prompts() {
    return [{ name: "sentry_triage", description: "Triage Sentry issues: projects, top issues and latest events (read-only)", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "sentry_triage") return null;
    const a0 = promptArg(args && args.task);
    const text = "Triage Sentry using Marina sentry-own tools (read-only):\n\n1. sentry_projects to confirm the org/projects.\n2. sentry_issues sorted by impact — summarize the top issues with counts and age.\n3. sentry_issue/sentry_events on the worst one for evidence.\nReport a prioritized fix list; change nothing in Sentry." + (a0 ? "" + a0 : "") + "";
    return { description: "Triage Sentry issues: projects, top issues and latest events (read-only)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'sentry-own', tools, prompts, getPrompt };
}

// ── PostHog ───────────────────────────────────────────────────────────────────
function createPosthogOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  function token() { const e = envOf(ctx, cfg); return cfg.apiKey || e.POSTHOG_API_KEY || process.env.POSTHOG_API_KEY || ''; }
  function projectId(a) { const e = envOf(ctx, cfg); return (a && a.projectId) || cfg.projectId || e.POSTHOG_PROJECT_ID || process.env.POSTHOG_PROJECT_ID || ''; }
  function host() {
    const e = envOf(ctx, cfg);
    const rawHost = cfg.host || e.POSTHOG_HOST || process.env.POSTHOG_HOST || 'https://us.posthog.com';
    return normalizeBase(rawHost, 'https://us.posthog.com');
  }
  async function ph(p, opts = {}) {
    const tok = token(); if (!tok) return { error: 'POSTHOG_API_KEY is not configured' };
    const root = host(); if (!root) return { error: 'PostHog host must use https:// (loopback http:// allowed for local testing) without credentials' };
    return httpJson(root + p, { method: opts.method || 'GET', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json', accept: 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined, timeoutMs: opts.timeoutMs, redact: [tok] });
  }
  const qs = (obj) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? '?' + s : ''; };
  const pidPath = (a, suffix) => { const id = projectId(a); return id ? '/api/projects/' + encodeURIComponent(String(id)) + suffix : null; };
  const tools = [
    {
      name: 'posthog_projects', description: 'List PostHog projects accessible by the API key (id, name, timezone).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => { const r = await ph('/api/projects/'); if (r.error) return errResult(r.error); const list = r.body && r.body.results ? r.body.results : (Array.isArray(r.body) ? r.body : []); return jsonText({ ok: true, projects: list.map((p) => ({ id: p.id, name: p.name, timezone: p.timezone, created_at: p.created_at })) }); },
    },
    {
      name: 'posthog_query', description: 'Run a read-only HogQL query against a PostHog project (e.g. SELECT event, count() FROM events WHERE timestamp > now() - INTERVAL 7 DAY GROUP BY event ORDER BY count() DESC LIMIT 10).',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, projectId: { type: 'string' } }, required: ['query'] },
      handler: async (a) => {
        const p = pidPath(a, '/query/'); if (!p) return errResult('POSTHOG_PROJECT_ID or projectId is required');
        const sql = String((a && a.query) || '').trim(); if (!sql) return errResult('query is required');
        if (!/^\s*(select|with|explain)\b/i.test(sql)) return errResult('only read-only HogQL queries (select/with/explain) are allowed');
        if (/;\s*\S/.test(sql)) return errResult('HogQL query must be a single statement (no semicolon-separated queries)');
        const r = await ph(p, { method: 'POST', body: { query: { kind: 'HogQLQuery', query: sql } }, timeoutMs: 30000 });
        if (r.error) return errResult(r.error);
        return jsonText({ ok: true, columns: r.body.columns || [], results: r.body.results || [], types: r.body.types || [] });
      },
    },
    {
      name: 'posthog_feature_flags', description: 'List PostHog feature flags for a project (key, name, active, rollout, filters summary).',
      inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, limit: { type: 'number' }, active: { type: 'boolean' } } },
      handler: async (a) => {
        const p = pidPath(a, '/feature_flags/'); if (!p) return errResult('POSTHOG_PROJECT_ID or projectId is required');
        const r = await ph(p + qs({ limit: clamp(a && a.limit || 50, 1, 200) }));
        if (r.error) return errResult(r.error);
        let list = r.body.results || (Array.isArray(r.body) ? r.body : []);
        if (a && typeof a.active === 'boolean') list = list.filter((f) => !!f.active === a.active);
        return jsonText({ ok: true, count: list.length, hasMore: !!r.body.next, flags: list.map((f) => ({ id: f.id, key: f.key, name: f.name, active: f.active, rollout: f.filters && f.filters.groups ? f.filters.groups.length + ' group(s)' : undefined, created_at: f.created_at, updated_at: f.updated_at })) });
      },
    },
    {
      name: 'posthog_insights', description: 'List PostHog insights (saved trends/funnels/retention) for a project.',
      inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const p = pidPath(a, '/insights/'); if (!p) return errResult('POSTHOG_PROJECT_ID or projectId is required');
        const r = await ph(p + qs({ limit: clamp(a && a.limit || 25, 1, 100) }));
        if (r.error) return errResult(r.error);
        const list = r.body.results || (Array.isArray(r.body) ? r.body : []);
        return jsonText({ ok: true, count: list.length, insights: list.map((i) => ({ id: i.id, name: i.name, type: i.type || i.filters?.insight, description: i.description || i.derived_name, created_at: i.created_at, updated_at: i.updated_at, last_refresh: i.last_refresh })) });
      },
    },
    {
      name: 'posthog_event_definitions', description: 'List PostHog event definitions with recent volume metadata.',
      inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, limit: { type: 'number' }, search: { type: 'string' } } },
      handler: async (a) => {
        const p = pidPath(a, '/event_definitions/'); if (!p) return errResult('POSTHOG_PROJECT_ID or projectId is required');
        const r = await ph(p + qs({ limit: clamp(a && a.limit || 50, 1, 200), search: a && a.search }));
        if (r.error) return errResult(r.error);
        const list = r.body.results || (Array.isArray(r.body) ? r.body : []);
        return jsonText({ ok: true, count: list.length, events: list.map((e) => ({ name: e.name, description: e.description || '', volume_30_day: e.volume_30_day, last_seen_at: e.last_seen_at, verified: e.verified, tags: e.tags })) });
      },
    },
  ];
    function prompts() {
    return [{ name: "posthog_insights", description: "PostHog snapshot: projects, insights and feature flags (read-only)", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "posthog_insights") return null;
    const a0 = promptArg(args && args.task);
    const text = "Snapshot PostHog using Marina posthog-own tools (read-only):\n\n1. posthog_projects to confirm access.\n2. posthog_query for a small HogQL aggregate the user cares about (or recent events overview).\n3. Feature flags / insights lists as available.\nSummarize what you found; run no writes." + (a0 ? "" + a0 : "") + "";
    return { description: "PostHog snapshot: projects, insights and feature flags (read-only)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'posthog-own', tools, prompts, getPrompt };
}

module.exports = { createStripeOwnAdapter, createSentryOwnAdapter, createPosthogOwnAdapter, STRIPE_RESOURCES };
