'use strict';
/**
 * Runs a Marina-curated LSP guide command on the detected local OS.
 * Commands are never arbitrary client text: callers must validate the command
 * against the recipe guide before calling this helper.
 *
 * Runs in a dedicated Marina work directory (never inside the active project),
 * captures bounded stdout/stderr and kills the process tree on timeout.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

function cleanOutput(value, max = 20000) {
  return String(value == null ? '' : value).replace(/\r/g, '').trim().slice(-max);
}

function defaultWorkDir(env = process.env) {
  const home = (env && env.MARINA_HOME) ? env.MARINA_HOME : path.join(os.homedir(), '.marina');
  return path.join(home, 'lsp-install-work');
}

function killTree(child) {
  try { child.kill(); } catch (_) { /* ignore */ }
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    }
  } catch (_) { /* ignore */ }
}

/**
 * opts: { cwd?: string, env?: object, timeoutMs?: number }
 * resolves { ok, status, exitCode, stdout, stderr, command, durationMs, timedOut?, error? }
 */
function runShellCommand(command, opts = {}) {
  const cmd = String(command == null ? '' : command).trim();
  const env = opts.env || process.env;
  const workDir = opts.cwd ? path.resolve(String(opts.cwd)) : defaultWorkDir(env);
  const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 300000, 1000), 900000);
  const started = Date.now();
  return new Promise((resolve) => {
    if (!cmd) { resolve({ ok: false, error: 'empty command', command: '', stdout: '', stderr: '', durationMs: 0 }); return; }
    try { fs.mkdirSync(workDir, { recursive: true }); }
    catch (e) { resolve({ ok: false, error: 'cannot create work directory: ' + e.message, command: cmd, stdout: '', stderr: '', durationMs: Date.now() - started }); return; }
    const isWin = process.platform === 'win32';
    let child;
    try {
      child = spawn(cmd, {
        cwd: workDir,
        env,
        shell: isWin ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ ok: false, error: e.message, command: cmd, stdout: '', stderr: '', durationMs: Date.now() - started });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      killTree(child);
      finish({
        ok: false, timedOut: true, error: 'command timed out after ' + timeoutMs + 'ms', command: cmd,
        stdout: cleanOutput(stdout), stderr: cleanOutput(stderr), durationMs: Date.now() - started,
      });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    child.stdout.on('data', (d) => { stdout = (stdout + d.toString('utf8')).slice(-80000); });
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString('utf8')).slice(-80000); });
    child.on('error', (e) => {
      finish({ ok: false, error: e && e.message ? e.message : String(e), command: cmd, stdout: cleanOutput(stdout), stderr: cleanOutput(stderr), durationMs: Date.now() - started });
    });
    child.on('close', (code) => {
      finish({
        ok: code === 0,
        status: code,
        exitCode: code,
        command: cmd,
        stdout: cleanOutput(stdout),
        stderr: cleanOutput(stderr),
        durationMs: Date.now() - started,
      });
    });
  });
}

module.exports = { runShellCommand, defaultWorkDir };
