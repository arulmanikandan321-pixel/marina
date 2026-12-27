'use strict';
/**
 * Shared filesystem boundary + safe write helpers for own adapters.
 *
 * - insideAnyRoot: lexical containment + realpath of the nearest existing
 *   ancestor (lstat-based so dangling symlinks are detected and refused).
 * - safeWriteText: refuses symlinks/hardlinks/directories at the target,
 *   re-validates the parent after mkdir, then writes via writeFileAtomicSync
 *   (rename replaces the directory entry instead of writing through it).
 * - createRegexMatcher: runs user regexes inside a vm context with a timeout so
 *   catastrophic backtracking is interrupted instead of hanging the event loop.
 */
const fs = require('node:fs');
const path = require('node:path');
const { writeFileAtomicSync } = require('../atomicWrite');

function pathKey(p) {
  const v = path.resolve(String(p));
  return (process.platform === 'win32' || process.platform === 'darwin') ? v.toLowerCase() : v;
}
function isUnder(candidate, root) {
  const c = pathKey(candidate);
  const r = pathKey(root).replace(/[\\/]+$/, '');
  return c === r || c.startsWith(r + path.sep);
}
/** Nearest existing path component using lstat (a dangling symlink counts as existing). */
function nearestExisting(p) {
  let cur = path.resolve(String(p));
  for (;;) {
    try { fs.lstatSync(cur); return cur; } catch (_) { /* keep walking up */ }
    const parent = path.dirname(cur);
    if (parent === cur) return cur;
    cur = parent;
  }
}
function insideAnyRoot(p, roots) {
  const abs = path.resolve(String(p));
  const lexicalRoot = roots.find((root) => isUnder(abs, root));
  if (!lexicalRoot) return false;
  try {
    const realTarget = fs.realpathSync(nearestExisting(abs));
    return roots.some((root) => {
      let realRoot;
      try { realRoot = fs.realpathSync(root); } catch (_) { realRoot = path.resolve(String(root)); }
      return isUnder(realTarget, realRoot);
    });
  } catch (_) { return false; }
}
function checkWritableTarget(abs, roots) {
  if (!insideAnyRoot(abs, roots)) return 'path outside allowed roots: ' + abs;
  let lst;
  try { lst = fs.lstatSync(abs); } catch (_) { lst = null; }
  if (lst) {
    if (lst.isSymbolicLink()) return 'refusing to write through a symlink: ' + abs;
    if (lst.isDirectory()) return 'refusing to write to a directory: ' + abs;
    if (lst.isFile() && lst.nlink > 1) return 'refusing to write to a hardlinked file: ' + abs;
  }
  return null;
}
function checkReadableTarget(abs, roots) {
  if (!insideAnyRoot(abs, roots)) return 'path outside allowed roots: ' + abs;
  let lst;
  try { lst = fs.lstatSync(abs); } catch (_) { lst = null; }
  if (lst) {
    if (lst.isFile() && lst.nlink > 1) return 'refusing to read a hardlinked file: ' + abs;
    if (lst.isSymbolicLink()) {
      try {
        const st = fs.statSync(abs);
        if (st.isFile() && st.nlink > 1) return 'refusing to read a hardlinked file: ' + abs;
      } catch (_) { /* dangling symlink already rejected by insideAnyRoot */ }
    }
  }
  return null;
}
function safeWriteText(abs, data, roots) {
  const err = checkWritableTarget(abs, roots);
  if (err) throw new Error(err);
  const parent = path.dirname(abs);
  fs.mkdirSync(parent, { recursive: true });
  if (!insideAnyRoot(parent, roots)) throw new Error('path outside allowed roots: ' + abs);
  const err2 = checkWritableTarget(abs, roots);
  if (err2) throw new Error(err2);
  writeFileAtomicSync(abs, data, { encoding: 'utf8' });
  return true;
}

/**
 * Regex matcher executed inside a vm context with a timeout, so catastrophic
 * backtracking is interrupted instead of hanging the event loop. Ordinary
 * patterns (groups, alternation, quantifiers) are allowed.
 */
const vm = require('node:vm');
function createRegexMatcher(pattern, flags = '', timeoutMs = 400) {
  const pat = String(pattern == null ? '' : pattern);
  const fl = String(flags == null ? '' : flags);
  if (pat.length > 2000) throw new Error('regex pattern too long (max 2000 chars)');
  if (/[gy]/.test(fl)) throw new Error('stateful regex flags (g/y) are not supported');
  new RegExp(pat, fl); // syntax validation (throws SyntaxError)
  const script = new vm.Script('(function(lines){var re=new RegExp(' + JSON.stringify(pat) + ',' + JSON.stringify(fl) + ');var out=[];for(var i=0;i<lines.length;i++){if(re.test(lines[i]))out.push(i);}return out;})(__lines)');
  const ctx = vm.createContext({ __lines: [] });
  return function matchLines(lines) {
    ctx.__lines = lines;
    try { return script.runInContext(ctx, { timeout: timeoutMs }); }
    catch (e) {
      if (e && e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        const err = new Error('regex search timed out after ' + timeoutMs + 'ms (possible catastrophic backtracking); use a simpler pattern');
        err.code = 'REGEX_TIMEOUT';
        throw err;
      }
      throw e;
    }
  };
}

module.exports = { pathKey, isUnder, nearestExisting, insideAnyRoot, checkWritableTarget, checkReadableTarget, safeWriteText, createRegexMatcher };
