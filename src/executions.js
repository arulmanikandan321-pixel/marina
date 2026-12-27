'use strict';

/**
 * In-process execution tracker for Marina tool calls.
 * Tracks the currently running calls, a small recent history, the last execution and
 * per-tool usage counts. Marina executes calls immediately (there is no server-side
 * queue), so `queue` is empty unless a future caller explicitly queues work.
 */
function createExecutionTracker() {
  let seq = 0;
  const queue = [];
  const running = new Map();
  const startTimes = new Map();
  const history = [];
  const usage = new Map();
  let last = null;

  function fullName(adapter, toolName) {
    return (adapter ? adapter + '_' : '') + (toolName || '');
  }
  function bumpUsage(adapter, toolName) {
    const full = fullName(adapter, toolName);
    const cur = usage.get(full) || { tool: full, adapter: adapter || '', name: toolName || '', count: 0, errors: 0 };
    cur.count += 1;
    usage.set(full, cur);
  }
  function copy(entry) {
    if (!entry) return null;
    return { ...entry };
  }

  function begin(tool, adapter, toolName) {
    seq += 1;
    const now = new Date().toISOString();
    const id = '#' + String(Date.now()) + String(seq % 1000).padStart(3, '0');
    const name = toolName || tool || 'tool';
    const entry = {
      id,
      task: seq,
      taskLabel: 'Task-' + seq + ': ' + name,
      adapter: adapter || '',
      tool: fullName(adapter, toolName || tool || ''),
      toolName: name,
      status: 'running',
      startedAt: now,
      finishedAt: null,
      durationMs: null,
      error: null,
    };
    bumpUsage(adapter || '', name);
    running.set(id, entry);
    startTimes.set(id, Date.now());
    return entry;
  }

  function finish(id, result) {
    const entry = running.get(id);
    if (!entry) return null;
    running.delete(id);
    const started = startTimes.get(id) || Date.now();
    startTimes.delete(id);
    const failed = !!(result && (result.isError || result.error));
    entry.status = failed ? 'failed' : 'succeeded';
    entry.finishedAt = new Date().toISOString();
    entry.durationMs = Math.max(0, Date.now() - started);
    if (failed) {
      try {
        const txt = result && Array.isArray(result.content) && result.content[0] && result.content[0].text;
        entry.error = String(txt || (result && result.error) || 'failed').slice(0, 300);
      } catch (_) { entry.error = 'failed'; }
      const cur = usage.get(entry.tool);
      if (cur) { cur.errors += 1; cur.lastError = entry.error || null; cur.lastErrorAt = entry.finishedAt || null; }
    }
    last = copy(entry);
    history.push(copy(entry));
    if (history.length > 50) history.shift();
    return entry;
  }

  function usageList() {
    const tools = [...usage.values()]
      .map((u) => ({ ...u }))
      .sort((a, b) => b.count - a.count || String(a.tool).localeCompare(String(b.tool)));
    const total = tools.reduce((n, t) => n + t.count, 0);
    return {
      source: 'live',
      total,
      tools: tools.map((t) => ({
        tool: t.tool, adapter: t.adapter, name: t.name, count: t.count, errors: t.errors,
        lastError: t.lastError || null, lastErrorAt: t.lastErrorAt || null,
        avgDurationMs: null,
      })),
    };
  }

  function snapshot() {
    return {
      queue: queue.map(copy),
      running: [...running.values()].map(copy),
      last: copy(last),
      recent: history.slice(-10).map(copy),
      counts: { queued: queue.length, running: running.size, recorded: history.length },
      usage: usageList(),
    };
  }

  function resetUsage() {
    usage.clear();
    history.length = 0;
    last = null;
  }

  return { begin, finish, snapshot, usage: usageList, resetUsage };
}

module.exports = { createExecutionTracker };
