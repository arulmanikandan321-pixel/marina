'use strict';
/**
 * Spec Kit project cleanup (MIT, clean-room).
 *
 * When a registered project is removed from Marina, its `.specify` planning
 * folder (features, bugfix dossiers and idea assessments) is removed with it.
 * No other files in the project folder are touched.
 */
const fs = require('node:fs');
const path = require('node:path');

function removeProjectSpecKit(projectPath) {
  const root = path.resolve(String(projectPath || ''));
  const target = path.join(root, '.specify');
  if (!projectPath || !fs.existsSync(root)) return { removed: false, path: target, reason: 'project folder not found' };
  let pst;
  try { pst = fs.statSync(root); } catch (e) { return { removed: false, path: target, reason: 'cannot access project folder: ' + (e && e.message ? e.message : String(e)) }; }
  if (!pst.isDirectory()) return { removed: false, path: target, reason: 'project path is not a folder' };
  let lst = null;
  try { lst = fs.lstatSync(target); } catch (e) {
    if (e && e.code === 'ENOENT') return { removed: false, path: target, reason: 'no .specify planning folder' };
    return { removed: false, path: target, reason: 'cannot inspect .specify: ' + (e && e.message ? e.message : String(e)) };
  }
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    return { removed: false, path: target, reason: '.specify is not a regular folder (left untouched)' };
  }
  let realRoot; let realTarget;
  try { realRoot = fs.realpathSync(root); realTarget = fs.realpathSync(target); }
  catch (e) { return { removed: false, path: target, reason: 'cannot resolve paths: ' + (e && e.message ? e.message : String(e)) }; }
  const norm = (p) => ((process.platform === 'win32' || process.platform === 'darwin') ? p.toLowerCase() : p);
  const expected = norm(path.join(realRoot, '.specify'));
  if (norm(realTarget) !== expected) {
    return { removed: false, path: target, reason: '.specify resolves outside the project folder (left untouched)' };
  }
  try {
    fs.rmSync(realTarget, { recursive: true, force: true });
    return { removed: true, path: target };
  } catch (e) {
    return { removed: false, path: target, reason: 'delete failed: ' + (e && e.message ? e.message : String(e)) };
  }
}

module.exports = { removeProjectSpecKit };
