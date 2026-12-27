'use strict';
/**
 * Shared atomic file writer for Marina state files.
 *
 * Each write creates a private temp directory next to the target (mkdtemp:
 * unpredictable name, created atomically, user-only permissions), writes the
 * file inside it, then renames the file onto the target. Nothing can be
 * pre-planted or raced in front of the temp file path — a plain 'wx' temp file
 * is not enough on Windows, where writeFileSync follows a dangling symlink —
 * and rename replaces a destination link rather than writing through it.
 */
const fs = require('node:fs');
const path = require('node:path');

function writeFileAtomicSync(target, data, opts = {}) {
  const encoding = opts.encoding || 'utf8';
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  // Preserve an existing file's permission bits on POSIX when no explicit mode
  // is given (avoids widening 0600 config/secret files on replacement).
  let mode = opts.mode;
  if (mode == null && process.platform !== 'win32') {
    // New files are private by default (0600): state/config/audit files can hold
    // secrets or sensitive arguments and must not be world-readable via umask.
    mode = 0o600;
    // Follow a symlinked target so the replacement keeps the real file's mode.
    try { const st = fs.statSync(target); if (st.isFile()) mode = st.mode & 0o777; } catch (_) { /* new file: keep 0600 */ }
  }
  const tmpDir = fs.mkdtempSync(path.join(dir, '.marina-tmp-'));
  // Only clean up paths that were validated as our own temp dir; never touch a
  // path reached through a swapped/symlinked temp directory.
  let ownTmpDir = false;
  try {
    // Defense in depth: the temp dir must be a real directory and the temp path
    // must not pre-exist (a dangling symlink there would be followed by 'wx' on
    // Windows); after writing, the temp file must be our own regular file.
    const dirLst = fs.lstatSync(tmpDir);
    if (!dirLst.isDirectory() || dirLst.isSymbolicLink()) throw new Error('unsafe temp directory');
    ownTmpDir = true;
    const tmp = path.join(tmpDir, 'out');
    let pre = null;
    try { pre = fs.lstatSync(tmp); } catch (_) { pre = null; }
    if (pre) throw new Error('temp path already exists');
    fs.writeFileSync(tmp, data, { encoding, flag: 'wx' });
    const post = fs.lstatSync(tmp);
    if (!post.isFile() || post.isSymbolicLink() || post.nlink !== 1) throw new Error('unsafe temp file');
    if (mode != null) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    return true;
  } catch (e) {
    // rmSync removes a symlinked dir path itself (never its target's contents).
    if (ownTmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
    throw e;
  }
}

module.exports = { writeFileAtomicSync };
