'use strict';
const { spawn } = require('node:child_process');
const { text, errResult } = require('./filesystem');

function run(cmd, args, cwd, timeoutMs = 120000) {
  return new Promise((resolve) => {
    let out = ''; let err = ''; let done = false;
    let child;
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd)) {
      return resolve({ ok: false, code: -1, stdout: '', stderr: 'batch/cmd docker shims are not supported (use docker.exe)' });
    }
    try {
      child = spawn(cmd, args, { cwd, env: process.env, windowsHide: true, shell: false });
    } catch (e) { return resolve({ ok: false, code: -1, stdout: '', stderr: e.message }); }
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* ignore */ } if (!done) { done = true; resolve({ ok: false, code: -2, stdout: out, stderr: err + '\n[timeout after ' + timeoutMs + 'ms]' }); } }, timeoutMs);
    child.stdout.on('data', (d) => { out += String(d); if (out.length > 2000000) out = out.slice(0, 2000000); });
    child.stderr.on('data', (d) => { err += String(d); if (err.length > 1000000) err = err.slice(0, 1000000); });
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); resolve({ ok: false, code: -1, stdout: out, stderr: err + '\n' + e.message }); });
    child.on('close', (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ ok: code === 0, code, stdout: out, stderr: err }); });
  });
}
function cap(s, n = 40000) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }

/** Own replica of the Docker "run_command" tool (exec inside a compose service / container via docker CLI). */
function createDockerOwnAdapter(cfg, ctx) {
  cfg = cfg || {};
  const cwd = cfg.cwd ? String(cfg.cwd) : (ctx.projectDir || process.cwd());
  const dockerCmd = cfg.docker ? String(cfg.docker) : (process.platform === 'win32' ? 'docker.exe' : 'docker');
  const defaultService = cfg.service || cfg.defaultService || 'laravel_app';
  const allowedRaw = cfg.allowedContainers != null
    ? cfg.allowedContainers
    : (cfg.env && cfg.env.ALLOWED_CONTAINERS) || (ctx && ctx.env && ctx.env.ALLOWED_CONTAINERS) || process.env.ALLOWED_CONTAINERS || '';
  const allowed = (Array.isArray(allowedRaw) ? allowedRaw : String(allowedRaw).split(','))
    .map((s) => String(s).trim()).filter(Boolean);
  if (!allowed.length && (cfg.service || cfg.defaultService)) allowed.push(String(cfg.service || cfg.defaultService).trim());
  const tools = [
    {
      name: 'run_command',
      description: 'Execute a shell command inside a Docker Compose service container (or docker exec fallback). Configurable service/allowedContainers/docker path.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Command to execute in the container (run through sh -lc).' },
          service: { type: 'string', description: 'Docker Compose service/container name (default config.service / laravel_app).' },
          timeoutMs: { type: 'number' },
        },
        required: ['command'],
      },
      handler: async (a) => {
        const command = String((a && a.command) || '');
        if (!command.trim()) return errResult('command is required');
        const service = String((a && a.service) || defaultService).trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(service)) return errResult('invalid service/container name');
        if (!allowed.length) return errResult('no allowed containers configured (set adapters.docker-own.allowedContainers / ALLOWED_CONTAINERS, or configure a service)');
        if (!allowed.includes(service)) return errResult('service not allowed: ' + service + ' (allowed: ' + allowed.join(', ') + ')');
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 120000, 1000), 600000);
        let r = await run(dockerCmd, ['compose', 'exec', '-T', service, 'sh', '-lc', command], cwd, timeoutMs);
        if (!r.ok && /no configuration file|not a docker compose project|unknown shorthand flag/i.test(r.stderr || '')) {
          r = await run(dockerCmd, ['exec', service, 'sh', '-lc', command], cwd, timeoutMs);
        }
        const output = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
        if (!r.ok) return errResult(cap((output || '(no output)') + '\nexit=' + r.code));
        return text(cap(output || '(no output)'));
      },
    },
  ];
    function prompts() {
    return [{ name: "docker_status", description: "Docker status via the own run_command tool: containers and compose services (read-only)", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "docker_status") return null;
    const a0 = args && args.task ? String(args.task).trim() : '';
    const text = "Check Docker status using the Marina docker-own tool (read-only commands only):\n\n1. run_command with docker ps (and docker compose ps in the project if applicable).\n2. Report running/exited containers, images in use, and any compose service that is down.\nDo not start/stop/remove anything unless the user asks." + (a0 ? "" + a0 : "") + "";
    return { description: "Docker status via the own run_command tool: containers and compose services (read-only)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'docker-own', tools, prompts, getPrompt };
}

module.exports = { createDockerOwnAdapter };
