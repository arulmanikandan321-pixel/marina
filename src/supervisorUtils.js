'use strict';
/**
 * Pure crash-loop policy for external adapters.
 * State: { attempts: number, firstCrashAt: number|null }
 * A crash inside WINDOW_MS increments attempts; reaching MAX_CRASHES quarantines the adapter.
 */
const MAX_CRASHES = 3;
const WINDOW_MS = 60000;

function recordCrash(state, now = Date.now()) {
  const s = state || { attempts: 0, firstCrashAt: null };
  let attempts = s.attempts || 0;
  let firstCrashAt = s.firstCrashAt;
  if (firstCrashAt == null || now - firstCrashAt > WINDOW_MS) {
    attempts = 0;
    firstCrashAt = now;
  }
  attempts += 1;
  const quarantined = attempts >= MAX_CRASHES;
  const delayMs = quarantined ? 0 : Math.min(10000, 500 * Math.pow(2, attempts - 1));
  return { attempts, firstCrashAt, quarantined, delayMs };
}

function healthyState() {
  return { attempts: 0, firstCrashAt: null };
}

module.exports = { recordCrash, healthyState, MAX_CRASHES, WINDOW_MS };
