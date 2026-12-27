'use strict';
/**
 * Kubernetes diagnostics adapter (Marina own, MIT, zero deps).
 * Read-only kubectl wrapper: contexts, get, describe, logs, events, top and
 * rollout status. No apply/delete/exec; safe for cluster debugging.
 */
const { execFile } = require('node:child_process');
const { text, errResult } = require('./filesystem');

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function runKubectl(exe, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(exe, args, { cwd: opts.cwd, timeout: opts.timeoutMs || 20000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0), stdout: String(stdout || ''), stderr: String(stderr || ''), error: err && err.message ? err.message : null });
    });
  });
}
function cap(s, n = 60000) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }
function validRes(v) { return /^[a-z][a-z0-9.-]*(?:\.[a-z0-9.-]+)?$/i.test(String(v || '')); }
function validName(v) { return /^[a-z0-9][a-z0-9.-]*$/i.test(String(v || '')); }
function validNs(v) { return /^[a-z0-9][a-z0-9.-]*$/i.test(String(v || '')); }

function createK8sOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const exe = cfg.kubectl || 'kubectl';
  const cwd = cfg.cwd || ctx.projectDir || process.cwd();
  const timeoutMs = clamp(cfg.timeoutMs || 20000, 1000, 120000);
  function k(args, timeout) { return runKubectl(exe, args, { cwd, timeoutMs: timeout || timeoutMs }); }
  function out(r) {
    if (r.ok) return text(cap(r.stdout || '(no output)'));
    const msg = [r.stderr, r.stdout].filter(Boolean).join('\n').trim();
    if (/ENOENT|not recognized|not found/i.test(r.error || '') && /kubectl/i.test(exe)) return errResult('kubectl executable not found (install kubectl or set adapters.k8s-own.kubectl)');
    return errResult(cap(msg || r.error || 'kubectl failed'));
  }
  const nsArgs = (a) => (a && a.namespace && validNs(a.namespace) ? ['-n', a.namespace] : []);
  const SENSITIVE_K8S = /^(secrets?|serviceaccounts?|tokenreviews?|selfsubjectrulesreviews?|validatingwebhookconfigurations?|mutatingwebhookconfigurations?)$/i;
  const tools = [
    {
      name: 'k8s_context', description: 'Show current kubeconfig context and cluster connection info.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const cur = await k(['config', 'current-context']);
        if (!cur.ok) return out(cur);
        const ctxName = cur.stdout.trim();
        const cluster = await k(['config', 'view', '--minify', '-o', 'json']);
        let info = null;
        try { const j = JSON.parse(cluster.stdout); const c = j.contexts && j.contexts[0] || {}; info = { name: c.name, cluster: c.context && c.context.cluster, user: c.context && c.context.user, namespace: c.context && c.context.namespace, server: j.clusters && j.clusters[0] && j.clusters[0].cluster && j.clusters[0].cluster.server }; } catch (_) { /* ignore */ }
        return jsonText({ ok: true, context: ctxName, minify: info, kubectl: exe });
      },
    },
    {
      name: 'k8s_get', description: 'Run read-only kubectl get for a resource type (pods, deployments, services, nodes, events, configmaps, ...). Optional name/namespace/allNamespaces/selector/output.',
      inputSchema: { type: 'object', properties: { resource: { type: 'string' }, name: { type: 'string' }, namespace: { type: 'string' }, allNamespaces: { type: 'boolean' }, selector: { type: 'string' }, output: { type: 'string', enum: ['wide', 'json', 'yaml', 'name'] }, limit: { type: 'number' } }, required: ['resource'] },
      handler: async (a) => {
        const res = String((a && a.resource) || '').trim(); if (!validRes(res)) return errResult('invalid resource type');
        if (SENSITIVE_K8S.test(res)) return errResult('resource not allowed by read-only k8s policy: ' + res);
        const args = ['get', res];
        if (a.name) { if (!validName(a.name)) return errResult('invalid resource name'); args.push(a.name); }
        if (a.allNamespaces) args.push('-A'); else if (a.namespace) { if (!validNs(a.namespace)) return errResult('invalid namespace'); args.push('-n', a.namespace); }
        if (a.selector) { if (!/^[A-Za-z0-9_.\/=,!()-]+$/.test(a.selector)) return errResult('invalid label selector'); args.push('-l', a.selector); }
        const o = ['wide', 'json', 'yaml', 'name'].includes(String(a.output || '')) ? String(a.output) : 'wide'; args.push('-o', o);
        const r = await k(args);
        if (!r.ok) return out(r);
        if (a.limit) {
          const lim = clamp(a.limit, 1, 5000);
          const lines = String(r.stdout || '').split(/\r?\n/);
          return text(cap(lines.slice(0, lim + 1).join('\n') || '(no output)'));
        }
        return out(r);
      },
    },
    {
      name: 'k8s_describe', description: 'Run kubectl describe for a resource type/name (default namespace optional).',
      inputSchema: { type: 'object', properties: { resource: { type: 'string' }, name: { type: 'string' }, namespace: { type: 'string' } }, required: ['resource', 'name'] },
      handler: async (a) => {
        const res = String((a && a.resource) || '').trim(); const name = String((a && a.name) || '').trim();
        if (!validRes(res) || !validName(name)) return errResult('invalid resource or name');
        if (SENSITIVE_K8S.test(res)) return errResult('resource not allowed by read-only k8s policy: ' + res);
        if (a.namespace && !validNs(a.namespace)) return errResult('invalid namespace');
        return out(await k(['describe', res, name, ...nsArgs(a)]));
      },
    },
    {
      name: 'k8s_logs', description: 'Fetch pod container logs (tailLines, optional container/previous/since).',
      inputSchema: { type: 'object', properties: { pod: { type: 'string' }, container: { type: 'string' }, namespace: { type: 'string' }, tailLines: { type: 'number' }, previous: { type: 'boolean' }, timestamps: { type: 'boolean' } }, required: ['pod'] },
      handler: async (a) => {
        const pod = String((a && a.pod) || '').trim(); if (!validName(pod)) return errResult('invalid pod name');
        if (a.namespace && !validNs(a.namespace)) return errResult('invalid namespace');
        const args = ['logs', pod, ...nsArgs(a), '--tail=' + clamp(a.tailLines || 200, 1, 5000)];
        if (a.container) { if (!validName(a.container)) return errResult('invalid container name'); args.push('-c', a.container); }
        if (a.previous) args.push('-p');
        if (a.timestamps) args.push('--timestamps');
        return out(await k(args, 30000));
      },
    },
    {
      name: 'k8s_events', description: 'List recent Kubernetes events in a namespace (or all namespaces) sorted by last timestamp.',
      inputSchema: { type: 'object', properties: { namespace: { type: 'string' }, allNamespaces: { type: 'boolean' }, fieldSelector: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        if (a.namespace && !validNs(a.namespace)) return errResult('invalid namespace');
        const args = ['get', 'events'];
        if (a.allNamespaces) args.push('-A'); else if (a.namespace) args.push('-n', a.namespace);
        if (a.fieldSelector) { if (!/^[A-Za-z0-9_.\/=,!()-]+$/.test(a.fieldSelector)) return errResult('invalid fieldSelector'); args.push('--field-selector', a.fieldSelector); }
        args.push('-o', 'wide', '--sort-by=.lastTimestamp');
        const r = await k(args);
        if (!r.ok) return out(r);
        const lines = r.stdout.split(/\r?\n/);
        const limit = clamp(a.limit || 80, 1, 500);
        return text(cap(lines.slice(0, limit + 1).join('\n') || '(no events)'));
      },
    },
    {
      name: 'k8s_top', description: 'Show resource usage (kubectl top pods or nodes).',
      inputSchema: { type: 'object', properties: { resource: { type: 'string', enum: ['pods', 'nodes'] }, namespace: { type: 'string' }, allNamespaces: { type: 'boolean' }, containers: { type: 'boolean' } } },
      handler: async (a) => {
        const res = a && a.resource === 'nodes' ? 'nodes' : 'pods';
        const args = ['top', res];
        if (res === 'pods') { if (a && a.allNamespaces) args.push('-A'); else if (a && a.namespace) { if (!validNs(a.namespace)) return errResult('invalid namespace'); args.push('-n', a.namespace); } if (a && a.containers) args.push('--containers'); }
        return out(await k(args, 30000));
      },
    },
    {
      name: 'k8s_rollout_status', description: 'Check rollout status for deployment/statefulset/daemonset.',
      inputSchema: { type: 'object', properties: { resource: { type: 'string' }, name: { type: 'string' }, namespace: { type: 'string' } }, required: ['name'] },
      handler: async (a) => {
        const res = ['deployment', 'statefulset', 'daemonset', 'deploy', 'sts', 'ds'].includes(String((a && a.resource) || 'deployment')) ? String((a && a.resource) || 'deployment') : 'deployment';
        const name = String((a && a.name) || '').trim(); if (!validName(name)) return errResult('invalid name');
        if (a.namespace && !validNs(a.namespace)) return errResult('invalid namespace');
        return out(await k(['rollout', 'status', res + '/' + name, ...nsArgs(a)], 30000));
      },
    },
  ];
    function prompts() {
    return [{ name: "cluster_status", description: "Kubernetes status snapshot: current context, pods and recent events (read-only)", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "cluster_status") return null;
    const a0 = args && args.task ? String(args.task).trim() : '';
    const text = "Snapshot the Kubernetes cluster using Marina k8s-own tools (read-only):\n\n1. k8s_own_context to confirm cluster/namespace.\n2. k8s_own_get for pods/services health, k8s_own_events for warnings.\n3. k8s_own_top only for a quick resource sanity check.\nReport unhealthy workloads first; never apply/delete anything in a status task." + (a0 ? "" + a0 : "") + "";
    return { description: "Kubernetes status snapshot: current context, pods and recent events (read-only)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'k8s-own', tools, prompts, getPrompt };
}

module.exports = { createK8sOwnAdapter };
