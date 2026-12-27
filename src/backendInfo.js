'use strict';

/**
 * Own-first backend metadata: every external adapter is compared against an own replica
 * where one exists; otherwise the dashboard exposes an on/off toggle for the external MCP.
 */
const REPLICAS = {
  git: { adapter: 'git-own', complete: true, note: 'All 12 git tools (status/diff/staged/unstaged/commit/add/reset/log/branch/create/checkout/show) reimplemented in own git-own.' },
  'filesystem-upstream': { adapter: 'filesystem', complete: true, note: 'All 14 upstream filesystem tool names implemented in own filesystem (plus own helpers).' },
  postgres: { adapter: 'db-query', complete: true, note: 'query / list-schemas / describe-schema replicated in own db-query alongside db_query and Prisma wrappers.' },
  docker: { adapter: 'docker-own', complete: true, note: 'run_command replicated in own docker-own (docker compose exec / docker exec fallback).' },
  github: { adapter: 'github', complete: true, note: 'GitHub is now an own Marina REST adapter (59 tools + repo/docs MCP resources); external upstream package was deprecated.' },
  playwright: { adapter: null, complete: false, note: 'Browser automation engine — keep external MCP toggle (optional fallback).' },
  context7: { adapter: null, complete: false, note: 'Hosted Context7 docs service — no local replica; external toggle only.' },
  catalyst: { adapter: null, complete: false, note: 'Hosted Zoho Catalyst service (OAuth/API auth required) — external toggle only.' },
  serena: { adapter: 'marina', complete: true, note: 'All 53 capabilities replicated clean-room in Marina own adapters, with a 53-tool independent Marina master adapter (marina_*; legacy marina__* accepted) — no external backend required; optional upstream adapter is disabled by default (GPL, never bundled into Marina source/tarball/image; enable per project if wanted).' },
};
const DEFAULT_NOTE = 'No complete own replica yet — keep external MCP toggle.';

function replicaFor(id) {
  return REPLICAS[id] || { adapter: null, complete: false, note: DEFAULT_NOTE };
}

function buildExternalInfo(marina) {
  const adapters = typeof marina.status === 'function' ? marina.status() : [];
  const cfgAdapters = (marina.config && marina.config.adapters) || {};
  const manifests = marina.manifests || new Map();
  const external = [];
  let ownCount = 0; let ownReady = 0;
  for (const a of adapters) {
    const manifest = manifests.get(a.id);
    if (!manifest) continue;
    if (manifest.type === 'own') {
      ownCount += 1;
      if (a.status === 'ready') ownReady += 1;
      continue;
    }
    if (manifest.type === 'local-custom') continue; // user config local script (own-ish)
    const cfg = cfgAdapters[a.id] || {};
    const enabled = cfg.enabled !== false && a.status !== 'disabled';
    const rep = replicaFor(a.id);
    external.push({
      id: a.id,
      name: manifest.name || a.id,
      type: manifest.type || 'external',
      license: (manifest.source && manifest.source.license) || null,
      enabled,
      status: a.status,
      tools: a.tools || 0,
      replica: rep.adapter,
      replicaComplete: !!rep.complete,
      note: rep.note,
      toggleEndpoint: '/api/adapters/' + a.id,
    });
  }
  return {
    backend: 'mcp',
    backendMode: 'own-first',
    backendLabel: 'MCP (own)',
    ownAdapters: ownCount,
    ownReady,
    externalAdapters: external,
    externalEnabled: external.filter((e) => e.enabled).length,
    externalDisabled: external.filter((e) => !e.enabled).length,
    replicatedExternal: external.filter((e) => e.replicaComplete).length,
  };
}

module.exports = { REPLICAS, replicaFor, buildExternalInfo };
