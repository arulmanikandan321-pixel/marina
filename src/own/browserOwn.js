'use strict';
/**
 * Browser automation & frontend diagnostics (Marina own, MIT, zero deps).
 * Drives an installed Chrome/Edge/Chromium over the Chrome DevTools Protocol
 * (headless by default) using Node's built-in WebSocket: navigate, evaluate,
 * DOM snapshot, click, type, screenshot, console and network capture.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dns = require('node:dns');
const { fileURLToPath } = require('node:url');
const { spawn } = require('node:child_process');
const { text, errResult, promptArg } = require('./filesystem');
const { getHome } = require('../config');
const { writeFileAtomicSync } = require('../atomicWrite');
const { insideAnyRoot } = require('./safeFs');
const { isLocalHost } = require('./web');

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function checkNavigationUrl(raw, cfg, projectDir) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { error: 'url is required' };
  let u; try { u = new URL(s); } catch (_) { return { error: 'invalid url' }; }
  const proto = u.protocol.toLowerCase();
  if (proto === 'http:' || proto === 'https:') {
    if (!(cfg && cfg.allowLocal === true)) {
      const host = u.hostname.toLowerCase();
      if (isLocalHost(host)) return { error: 'local/private browser target blocked (set adapters.browser-own.allowLocal=true to allow)' };
      const bare = host.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
      try {
        const addrs = await dns.promises.lookup(bare, { all: true, verbatim: true });
        if (!addrs.length || addrs.some((a) => isLocalHost(a.address))) return { error: 'local/private browser target blocked (set adapters.browser-own.allowLocal=true to allow)' };
      } catch (e) { return { error: 'DNS lookup failed for ' + bare + ': ' + (e && e.code ? e.code : (e && e.message ? e.message : String(e))) }; }
    }
    return { url: u.toString() };
  }
  if (proto === 'about:' && u.toString().toLowerCase() === 'about:blank') return { url: 'about:blank' };
  if (proto === 'data:') {
    if (cfg && cfg.allowDataUrls === true) return { url: s };
    return { error: 'data: URLs are disabled (set adapters.browser-own.allowDataUrls=true to allow)' };
  }
  if (proto === 'file:') {
    if (!(cfg && cfg.allowFileUrls === true)) return { error: 'file: URLs are disabled (set adapters.browser-own.allowFileUrls=true to allow)' };
    let fp; try { fp = fileURLToPath(u); } catch (_) { return { error: 'invalid file url' }; }
    if (!insideAnyRoot(fp, [projectDir])) return { error: 'file URL outside project directory: ' + fp };
    return { url: u.toString() };
  }
  return { error: 'unsupported URL scheme (allowed: http/https, about:blank; opt-in data:/file:)' };
}

function findBrowser(cfg) {
  const envs = [cfg && cfg.executable, process.env.MARINA_BROWSER_PATH, process.env.CHROME_PATH, process.env.BROWSER_PATH, process.env.EDGE_PATH].filter(Boolean);
  const cands = [...envs];
  if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const r of roots) {
      cands.push(path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      cands.push(path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      cands.push(path.join(r, 'Chromium', 'Application', 'chrome.exe'));
    }
    cands.push(path.join(os.homedir(), '.cache', 'ms-playwright', 'chromium-*', 'chrome-win', 'chrome.exe'));
  } else if (process.platform === 'darwin') {
    cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    cands.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  for (const c of cands) {
    if (c.includes('*')) continue;
    try { if (fs.existsSync(c) && fs.statSync(c).isFile()) return c; } catch (_) { /* ignore */ }
  }
  // Playwright cache glob fallback (Windows/Linux/macOS).
  try {
    const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
    for (const dir of fs.readdirSync(cache)) {
      if (!/^chromium/i.test(dir)) continue;
      for (const rel of ['chrome-win/chrome.exe', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const p = path.join(cache, dir, rel);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch (_) { /* ignore */ }
  return null;
}

function createCdp(ws) {
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch (_) { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result || {});
    } else if (msg.method) {
      for (const fn of listeners) { try { fn(msg.method, msg.params || {}); } catch (_) { /* ignore */ } }
    }
  });
  ws.addEventListener('close', () => { for (const p of pending.values()) p.reject(new Error('browser connection closed')); pending.clear(); });
  return {
    send(method, params = {}, timeoutMs = 20000) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const t = setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, timeoutMs);
        pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
        try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(t); pending.delete(id); reject(e); }
      });
    },
    on(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
  };
}

function createBrowserOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const projectDir = path.resolve(ctx.projectDir || process.cwd());
  const state = { proc: null, cdp: null, ws: null, port: null, executable: null, userDataDir: null, console: [], network: [], pageErrors: [], connected: false, lastNavigate: null };
  let closing = false;
  let launching = null;

  async function ensureBrowser() {
    if (state.cdp && state.connected && state.ws && state.ws.readyState === 1) return;
    if (launching) return launching;
    launching = (async () => {
      await closeBrowser();
      const exe = findBrowser(cfg);
      if (!exe) throw new Error('No Chrome/Edge/Chromium executable found. Set config.executable or CHROME_PATH/MARINA_BROWSER_PATH.');
      if (typeof WebSocket === 'undefined') throw new Error('browser-own needs the global WebSocket client (Node >= 22, or Node 20 with --experimental-websocket)');
      state.executable = exe;
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-browser-'));
      state.userDataDir = userDataDir;
      const args = [
        '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + userDataDir,
        '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
        '--disable-background-networking', '--disable-sync', '--metrics-recording-only',
        '--window-size=1440,960', 'about:blank',
      ];
      if (cfg.noSandbox === true) args.unshift('--no-sandbox');
      const proc = spawn(exe, args, { cwd: projectDir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      state.proc = proc; state.closing = false;
      let stderr = '';
      const port = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('browser launch timeout: ' + stderr.slice(-400))), 20000);
        const onData = (d) => {
          stderr += String(d);
          const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
          if (m) { clearTimeout(timer); resolve(Number(m[1])); }
        };
        proc.stderr.on('data', onData);
        proc.once('error', (e) => { clearTimeout(timer); reject(new Error('browser spawn failed: ' + e.message)); });
        proc.once('exit', (code) => { if (!state.connected) { clearTimeout(timer); reject(new Error('browser exited early (code ' + code + '): ' + stderr.slice(-400))); } });
      });
      state.port = port;
      // Wait for a page target.
      let wsUrl = null;
      for (let i = 0; i < 40 && !wsUrl; i++) {
        try {
          const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
          const page = (list || []).find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (page) wsUrl = page.webSocketDebuggerUrl;
        } catch (_) { /* retry */ }
        if (!wsUrl) await sleep(150);
      }
      if (!wsUrl) throw new Error('browser page target not found');
      const ws = new WebSocket(wsUrl);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('browser websocket connect timeout')), 10000);
        ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
        ws.addEventListener('error', (e) => { clearTimeout(t); reject(new Error('browser websocket error: ' + (e.message || 'connect failed'))); }, { once: true });
      });
      state.ws = ws;
      const cdp = createCdp(ws);
      state.cdp = cdp; state.connected = true;
      cdp.on((method, params) => {
        if (method === 'Runtime.consoleAPICalled') {
          const textVal = (params.args || []).map((x) => x.value !== undefined ? String(x.value) : (x.description || x.type || '')).join(' ');
          state.console.push({ type: params.type, text: textVal.slice(0, 2000), ts: new Date().toISOString() });
          if (state.console.length > 500) state.console.shift();
        } else if (method === 'Runtime.exceptionThrown') {
          const d = params.exceptionDetails || {};
          state.pageErrors.push({ text: d.text || (d.exception && d.exception.description) || 'exception', url: d.url || '', line: d.lineNumber, ts: new Date().toISOString() });
          if (state.pageErrors.length > 200) state.pageErrors.shift();
        } else if (method === 'Network.requestWillBeSent') {
          const r = params.request || {};
          state.network.push({ id: params.requestId, method: r.method, url: r.url, type: params.type || '', ts: new Date().toISOString(), status: null, failed: false });
          if (state.network.length > 800) state.network.shift();
        } else if (method === 'Network.responseReceived') {
          const it = state.network.find((x) => x.id === params.requestId);
          if (it) { it.status = params.response && params.response.status; it.type = params.type || it.type; }
        } else if (method === 'Network.loadingFailed') {
          const it = state.network.find((x) => x.id === params.requestId);
          if (it) { it.failed = true; it.error = params.errorText || 'failed'; }
        }
      });
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Network.enable');
    })();
    try { await launching; } finally { launching = null; }
  }

  async function closeBrowser() {
    try { if (state.ws) state.ws.close(); } catch (_) { /* ignore */ }
    try { if (state.proc && !state.proc.killed) state.proc.kill(); } catch (_) { /* ignore */ }
    if (state.userDataDir) { try { fs.rmSync(state.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_) { /* ignore */ } }
    state.proc = null; state.ws = null; state.cdp = null; state.connected = false; state.port = null; state.userDataDir = null;
  }
  async function evaluate(expression, awaitPromise = true) {
    const res = await state.cdp.send('Runtime.evaluate', { expression: String(expression), awaitPromise, returnByValue: true, userGesture: true }, 20000);
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('evaluate exception: ' + (d.text || '') + ' ' + (d.exception && d.exception.description || ''));
    }
    return res.result ? res.result.value : undefined;
  }
  function selectorExpr(sel, body) {
    const s = JSON.stringify(String(sel || ''));
    return '(()=>{const el=document.querySelector(' + s + ');if(!el)return {found:false};' + body + '})()';
  }
  async function waitForLoad(ms = 10000) {
    const deadline = Date.now() + ms;
    try {
      await evaluate('new Promise((resolve)=>{if(document.readyState==="complete")return resolve(true);window.addEventListener("load",()=>resolve(true),{once:true});setTimeout(()=>resolve(false),' + ms + ');})', true);
    } catch (_) { /* ignore */ }
    await sleep(120);
    while (Date.now() < deadline) {
      try { const rs = await evaluate('document.readyState'); if (rs === 'complete') break; } catch (_) { break; }
      await sleep(100);
    }
  }

  const tools = [
    {
      name: 'browser_status', description: 'Report installed Chrome/Edge/Chromium executable and the current CDP session state.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => jsonText({ ok: true, available: !!findBrowser(cfg), executable: state.executable || findBrowser(cfg), connected: state.connected, port: state.port, consoleEntries: state.console.length, networkEntries: state.network.length, pageErrors: state.pageErrors.length }),
    },
    {
      name: 'browser_launch', description: 'Launch (or reuse) a headless Chrome/Edge/Chromium session over CDP and return version/page info. Optional URL must be http(s) (local targets need allowLocal, data: needs allowDataUrls, file: inside project needs allowFileUrls).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
      handler: async (a) => {
        let navUrl = null;
        if (a && a.url) {
          navUrl = await checkNavigationUrl(a.url, cfg, projectDir);
          if (navUrl.error) return errResult(navUrl.error);
        }
        await ensureBrowser();
        if (navUrl) {
          await state.cdp.send('Page.navigate', { url: navUrl.url }); await waitForLoad(); state.lastNavigate = navUrl.url;
        }
        const ver = await state.cdp.send('Browser.getVersion').catch(() => ({}));
        const title = await evaluate('document.title').catch(() => '');
        const url = await evaluate('location.href').catch(() => '');
        return jsonText({ ok: true, connected: true, executable: state.executable, port: state.port, browser: ver.product || '', protocolVersion: ver.protocolVersion || '', title, url });
      },
    },
    {
      name: 'browser_goto', description: 'Navigate the browser to a URL and wait for the page load event. Allows http/https (local targets need allowLocal), about:blank, and opt-in data:/file: URLs.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, timeoutMs: { type: 'number' }, waitMs: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const checked = await checkNavigationUrl(a && a.url, cfg, projectDir);
        if (checked.error) return errResult(checked.error);
        const url = checked.url;
        await ensureBrowser();
        const nav = await state.cdp.send('Page.navigate', { url }, clamp(a.timeoutMs || 20000, 1000, 60000));
        await waitForLoad(clamp(a.timeoutMs || 10000, 500, 60000));
        if (a.waitMs) await sleep(clamp(a.waitMs, 0, 10000));
        state.lastNavigate = url;
        const info = await evaluate('({title:document.title,url:location.href,readyState:document.readyState,text:(document.body&&document.body.innerText||"").slice(0,500)})');
        return jsonText({ ok: !nav.errorText, ...info, errorText: nav.errorText || null });
      },
    },
    {
      name: 'browser_evaluate', description: 'Evaluate JavaScript in the page (awaitPromise supported) and return the JSON-serializable result (output capped at 60000 chars).',
      inputSchema: { type: 'object', properties: { expression: { type: 'string' }, awaitPromise: { type: 'boolean' } }, required: ['expression'] },
      handler: async (a) => {
        await ensureBrowser();
        try {
          const value = await evaluate(String(a.expression || ''), a.awaitPromise !== false);
          let full; try { full = JSON.stringify({ ok: true, value }, null, 2); } catch (e) { return errResult('evaluate result is not JSON-serializable: ' + (e && e.message ? e.message : String(e))); }
          if (full == null) full = '{"ok":true}';
          if (full.length > 60000) return text(JSON.stringify({ ok: true, truncated: true, totalChars: full.length, preview: full.slice(0, 60000) }, null, 2));
          return text(full);
        } catch (e) { return errResult(e.message); }
      },
    },
    {
      name: 'browser_wait_for', description: 'Wait until a CSS selector exists (and optionally contains text) or page text appears, polling until timeout.',
      inputSchema: { type: 'object', properties: { selector: { type: 'string', description: 'CSS selector to wait for' }, text: { type: 'string', description: 'Text that must be present (within selector element, or page body when no selector)' }, timeoutMs: { type: 'number', description: 'Max wait ms (default 10000, max 60000)' } } },
      handler: async (a) => {
        await ensureBrowser();
        const selector = a && a.selector ? String(a.selector) : '';
        const text = a && a.text ? String(a.text) : '';
        if (!selector && !text) return errResult('selector or text is required');
        const timeoutMs = clamp((a && a.timeoutMs) || 10000, 100, 60000);
        const expr = selector && text
          ? '(()=>{const el=document.querySelector(' + JSON.stringify(selector) + ');return el?String(el.innerText||el.textContent||"").includes(' + JSON.stringify(text) + '):false})()'
          : selector
            ? '!!document.querySelector(' + JSON.stringify(selector) + ')'
            : '(document.body?String(document.body.innerText||document.body.textContent||"").includes(' + JSON.stringify(text) + '):false)';
        const t0 = Date.now();
        let found = false;
        while (Date.now() - t0 <= timeoutMs) {
          try { found = await evaluate(expr, true); } catch (_) { found = false; }
          if (found) break;
          await sleep(200);
        }
        const waitedMs = Date.now() - t0;
        let title = ''; let url = '';
        try { title = await evaluate('document.title'); } catch (_) { /* ignore */ }
        try { url = await evaluate('location.href'); } catch (_) { /* ignore */ }
        return jsonText({ ok: true, found: !!found, waitedMs, selector: selector || null, text: text || null, title: title || '', url: url || '' });
      },
    },
    {
      name: 'browser_set_viewport', description: 'Set the page viewport size (Emulation.setDeviceMetricsOverride) and report the resulting inner dimensions.',
      inputSchema: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' }, deviceScaleFactor: { type: 'number' }, mobile: { type: 'boolean' } }, required: ['width', 'height'] },
      handler: async (a) => {
        await ensureBrowser();
        const width = clamp(a && a.width || 1280, 100, 10000);
        const height = clamp(a && a.height || 800, 100, 10000);
        const dsf = Math.min(Math.max(Number(a && a.deviceScaleFactor) || 1, 0.5), 4);
        const mobile = !!(a && a.mobile === true);
        await state.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile });
        let innerW = null; let innerH = null;
        try { const inner = await evaluate('({w:innerWidth,h:innerHeight})'); if (inner) { innerW = inner.w; innerH = inner.h; } } catch (_) { /* ignore */ }
        return jsonText({ ok: true, width, height, deviceScaleFactor: dsf, mobile, innerWidth: innerW, innerHeight: innerH });
      },
    },
    {
      name: 'browser_snapshot', description: 'Capture a compact DOM snapshot: title/url, headings, interactive elements (links/buttons/inputs) with selectors, text and bounding boxes, plus body text preview.',
      inputSchema: { type: 'object', properties: { maxElements: { type: 'number' }, includeText: { type: 'boolean' }, maxChars: { type: 'number' } } },
      handler: async (a) => {
        await ensureBrowser();
        const maxElements = clamp(a && a.maxElements || 120, 1, 500);
        const expr = '(()=>{' +
          'const clean=(s)=>String(s==null?"":s).replace(/\\s+/g," ").trim();' +
          'const sel=(el)=>{if(el.id)return "#"+el.id;const tag=el.tagName.toLowerCase();if(el.getAttribute("name"))return tag+"[name=\\""+el.getAttribute("name")+"\\"]";if(el.getAttribute("aria-label"))return tag+"[aria-label=\\""+el.getAttribute("aria-label")+"\\"]";return tag;};' +
          'const all=[...document.querySelectorAll("a,button,input,select,textarea,[role],h1,h2,h3,h4,form,img")].filter(el=>{const r=el.getBoundingClientRect();const st=getComputedStyle(el);return r.width>0&&r.height>0&&st.visibility!=="hidden"&&st.display!=="none";});' +
          'const els=all.slice(0,' + maxElements + ').map(el=>{const r=el.getBoundingClientRect();const tag=el.tagName.toLowerCase();return {tag,selector:sel(el),id:el.id||undefined,name:el.getAttribute("name")||undefined,type:el.getAttribute("type")||undefined,role:el.getAttribute("role")||undefined,text:clean(el.innerText||el.value||el.getAttribute("placeholder")||el.getAttribute("alt")||"").slice(0,160),href:tag==="a"?el.href:undefined,x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)};});' +
          'return {title:document.title,url:location.href,readyState:document.readyState,lang:document.documentElement.lang||"",viewport:{w:innerWidth,h:innerHeight,scrollX,scrollY,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight},totalElements:all.length,elements:els,bodyText:clean(document.body&&document.body.innerText).slice(0,' + clamp((a && a.maxChars) || 3000, 200, 20000) + ')};' +
          '})()';
        const snap = await evaluate(expr);
        if (a && a.includeText === false) delete snap.bodyText;
        return jsonText({ ok: true, ...snap });
      },
    },
    {
      name: 'browser_click', description: 'Click an element by CSS selector (scrolls into view and dispatches real mouse events at its center).',
      inputSchema: { type: 'object', properties: { selector: { type: 'string' }, waitMs: { type: 'number' } }, required: ['selector'] },
      handler: async (a) => {
        await ensureBrowser();
        const info = await evaluate(selectorExpr(a.selector, 'el.scrollIntoView({block:"center",inline:"center"});const r=el.getBoundingClientRect();return {found:true,x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,tag:el.tagName.toLowerCase(),text:(el.innerText||el.value||"").slice(0,120)};'));
        if (!info || !info.found) return errResult('element not found: ' + a.selector);
        if (info.w <= 0 || info.h <= 0) return errResult('element is not visible/clickable: ' + a.selector);
        await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
        await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
        await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
        if (a.waitMs !== 0) await sleep(clamp(a.waitMs || 250, 0, 10000));
        const url = await evaluate('location.href').catch(() => '');
        return jsonText({ ok: true, clicked: info, url });
      },
    },
    {
      name: 'browser_type', description: 'Focus an input/textarea/contenteditable by CSS selector, optionally clear it, insert text, and optionally press Enter.',
      inputSchema: { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' }, clear: { type: 'boolean' }, pressEnter: { type: 'boolean' }, waitMs: { type: 'number' } }, required: ['selector', 'text'] },
      handler: async (a) => {
        await ensureBrowser();
        const prep = await evaluate(selectorExpr(a.selector, 'el.scrollIntoView({block:"center"});el.focus();' + (a.clear === false ? '' : 'if("value" in el){el.value="";el.dispatchEvent(new Event("input",{bubbles:true}));}') + 'return {found:true,tag:el.tagName.toLowerCase()};'));
        if (!prep || !prep.found) return errResult('element not found: ' + a.selector);
        await state.cdp.send('Input.insertText', { text: String(a.text == null ? '' : a.text) });
        if (a.pressEnter) {
          for (const type of ['rawKeyDown', 'char', 'keyUp']) {
            await state.cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: type === 'char' ? '\r' : undefined });
          }
        }
        if (a.waitMs !== 0) await sleep(clamp(a.waitMs || 150, 0, 5000));
        return jsonText({ ok: true, typed: { selector: a.selector, chars: String(a.text || '').length, pressEnter: !!a.pressEnter } });
      },
    },
    {
      name: 'browser_screenshot', description: 'Capture a PNG screenshot of the current page and save it (default under $MARINA_HOME/screenshots, or explicit project-relative path). Writes are confined to the project directory and confirm-gated in interactive modes.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, fullPage: { type: 'boolean' }, quality: { type: 'number' } } },
      handler: async (a) => {
        let outPath;
        if (a && a.path) {
          outPath = path.resolve(projectDir, String(a.path));
          const rel = path.relative(projectDir, outPath);
          if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return errResult('screenshot path outside project directory: ' + String(a.path));
          if (fs.existsSync(projectDir)) {
            let realProj, realAncestor;
            try { realProj = fs.realpathSync(projectDir); } catch (_) { realProj = path.resolve(projectDir); }
            let cur = path.dirname(outPath);
            while (cur && !fs.existsSync(cur)) { const parent = path.dirname(cur); if (parent === cur) break; cur = parent; }
            try { realAncestor = fs.realpathSync(cur); } catch (_) { realAncestor = cur; }
            const relReal = path.relative(realProj, realAncestor);
            if (relReal.startsWith('..') || path.isAbsolute(relReal)) return errResult('screenshot path outside project directory: ' + String(a.path));
          }
        }
        await ensureBrowser();
        const params = { format: 'png', captureBeyondViewport: !!(a && a.fullPage) };
        const shot = await state.cdp.send('Page.captureScreenshot', params, 30000);
        const buf = Buffer.from(shot.data, 'base64');
        if (!outPath) outPath = path.join(getHome(), 'screenshots', 'shot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png');
        try {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          if (a && a.path) {
            const realProj = fs.realpathSync(projectDir);
            const realParent = fs.realpathSync(path.dirname(outPath));
            const relReal = path.relative(realProj, realParent);
            if (relReal.startsWith('..') || path.isAbsolute(relReal)) return errResult('screenshot path outside project directory: ' + String(a.path));
          }
          writeFileAtomicSync(outPath, buf, { encoding: 'utf8' });
        } catch (e) { return errResult('cannot write screenshot: ' + (e && e.message ? e.message : String(e))); }
        const dims = await evaluate('({url:location.href,title:document.title,viewport:{w:innerWidth,h:innerHeight}})').catch(() => ({}));
        return jsonText({ ok: true, path: outPath, bytes: buf.length, ...dims });
      },
    },
    {
      name: 'browser_console', description: 'Return captured console messages and uncaught page errors (with optional type filter and clear).',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' }, type: { type: 'string' }, clear: { type: 'boolean' } } },
      handler: async (a) => {
        await ensureBrowser();
        let logs = state.console.slice();
        if (a && a.type) logs = logs.filter((l) => l.type === a.type);
        const limit = clamp(a && a.limit || 100, 1, 500);
        const logsOut = logs.slice(-limit); const errors = state.pageErrors.slice(-limit);
        if (a && a.clear === true) { state.console.length = 0; state.pageErrors.length = 0; }
        return jsonText({ ok: true, total: logs.length, logs: logsOut, errors, errorTotal: state.pageErrors.length });
      },
    },
    {
      name: 'browser_network', description: 'Return captured network requests/responses with status and failures (optional failedOnly/filter/clear).',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' }, failedOnly: { type: 'boolean' }, filter: { type: 'string' }, clear: { type: 'boolean' } } },
      handler: async (a) => {
        await ensureBrowser();
        let reqs = state.network.slice();
        if (a && a.failedOnly) reqs = reqs.filter((r) => r.failed || (r.status && r.status >= 400));
        if (a && a.filter) { const q = String(a.filter).toLowerCase(); reqs = reqs.filter((r) => String(r.url).toLowerCase().includes(q)); }
        const limit = clamp(a && a.limit || 100, 1, 800);
        const out = reqs.slice(-limit); const total = reqs.length;
        if (a && a.clear === true) state.network.length = 0;
        return jsonText({ ok: true, total, requests: out });
      },
    },
    {
      name: 'browser_press_key', description: 'Dispatch a keyboard key (Enter, Tab, Escape, Backspace, Delete, arrows, Home/End, PageUp/PageDown, Space, F1-F12) with optional modifiers via CDP.',
      inputSchema: { type: 'object', properties: { key: { type: 'string' }, modifiers: { type: 'array', items: { type: 'string', enum: ['alt', 'ctrl', 'meta', 'shift'] } }, waitMs: { type: 'number' } }, required: ['key'] },
      handler: async (a) => {
        await ensureBrowser();
        const map = {
          Enter: ['Enter', 'Enter', 13, '\r'], Tab: ['Tab', 'Tab', 9], Escape: ['Escape', 'Escape', 27],
          Backspace: ['Backspace', 'Backspace', 8], Delete: ['Delete', 'Delete', 46],
          ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowDown: ['ArrowDown', 'ArrowDown', 40],
          ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowRight: ['ArrowRight', 'ArrowRight', 39],
          Home: ['Home', 'Home', 36], End: ['End', 'End', 35], PageUp: ['PageUp', 'PageUp', 33], PageDown: ['PageDown', 'PageDown', 34],
          Space: [' ', 'Space', 32, ' '],
        };
        const key = String((a && a.key) || '');
        const spec = map[key] || (/^F([1-9]|1[0-2])$/.test(key) ? [key, key, 111 + Number(key.slice(1))] : null);
        if (!spec) return errResult('unsupported key: ' + key);
        const mods = new Set(Array.isArray(a && a.modifiers) ? a.modifiers.map(String) : []);
        const bit = (mods.has('alt') ? 1 : 0) | (mods.has('ctrl') ? 2 : 0) | (mods.has('meta') ? 4 : 0) | (mods.has('shift') ? 8 : 0);
        const base = { key: spec[0], code: spec[1], windowsVirtualKeyCode: spec[2], nativeVirtualKeyCode: spec[2], modifiers: bit };
        await state.cdp.send('Input.dispatchKeyEvent', { ...base, type: 'rawKeyDown' });
        if (spec[3]) await state.cdp.send('Input.dispatchKeyEvent', { ...base, type: 'char', text: spec[3], unmodifiedText: spec[3] });
        await state.cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
        if (a && a.waitMs !== 0) await sleep(clamp((a && a.waitMs) || 100, 0, 5000));
        return jsonText({ ok: true, key, modifiers: [...mods], url: await evaluate('location.href').catch(() => '') });
      },
    },
    {
      name: 'browser_dom_html', description: 'Return bounded outerHTML for a CSS selector (or the whole document element). Read-only.',
      inputSchema: { type: 'object', properties: { selector: { type: 'string' }, maxChars: { type: 'number' } }, required: ['selector'] },
      handler: async (a) => {
        await ensureBrowser();
        const maxChars = clamp((a && a.maxChars) || 30000, 100, 200000);
        const selector = a && a.selector ? String(a.selector) : '';
        const expr = selector
          ? '(()=>{const el=document.querySelector(' + JSON.stringify(selector) + ');return el?{found:true,tag:el.tagName.toLowerCase(),html:el.outerHTML}:{found:false};})()'
          : '({found:true,tag:document.documentElement.tagName.toLowerCase(),html:document.documentElement.outerHTML})';
        const res = await evaluate(expr, true);
        if (!res || !res.found) return errResult('element not found: ' + selector);
        const html = String(res.html || '');
        return jsonText({ ok: true, selector: selector || null, tag: res.tag, bytes: html.length, truncated: html.length > maxChars, html: html.slice(0, maxChars) });
      },
    },
    {
      name: 'browser_scroll', description: 'Scroll to a CSS selector, a relative delta, or absolute x/y coordinates and report the resulting scroll position.',
      inputSchema: { type: 'object', properties: { selector: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, deltaX: { type: 'number' }, deltaY: { type: 'number' }, behavior: { type: 'string', enum: ['auto', 'smooth'] } }, },
      handler: async (a) => {
        await ensureBrowser();
        const behavior = (a && a.behavior) || 'auto';
        const selector = a && a.selector ? String(a.selector) : '';
        let expr;
        if (selector) {
          expr = '(()=>{const el=document.querySelector(' + JSON.stringify(selector) + ');if(!el)return {found:false};el.scrollIntoView({block:"center",inline:"nearest",behavior:' + JSON.stringify(behavior) + '});return {found:true,scrollX,scrollY,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight};})()';
        } else if (a && (a.deltaX != null || a.deltaY != null)) {
          expr = '(()=>{window.scrollBy({left:' + Number(a.deltaX || 0) + ',top:' + Number(a.deltaY || 0) + ',behavior:' + JSON.stringify(behavior) + '});return {found:true,scrollX,scrollY,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight};})()';
        } else {
          expr = '(()=>{window.scrollTo({left:' + Number((a && a.x) || 0) + ',top:' + Number((a && a.y) || 0) + ',behavior:' + JSON.stringify(behavior) + '});return {found:true,scrollX,scrollY,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight};})()';
        }
        const res = await evaluate(expr, true);
        if (res && res.found === false) return errResult('element not found: ' + selector);
        if (behavior === 'smooth') await sleep(350);
        const pos = await evaluate('({scrollX,scrollY,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight,innerWidth,innerHeight})');
        return jsonText({ ok: true, selector: selector || null, position: pos });
      },
    },
    {
      name: 'browser_select_option', description: 'Select an option in a <select> element by value, label or index and dispatch input/change events.',
      inputSchema: { type: 'object', properties: { selector: { type: 'string' }, value: { type: 'string' }, label: { type: 'string' }, index: { type: 'number' }, waitMs: { type: 'number' } }, required: ['selector'] },
      handler: async (a) => {
        await ensureBrowser();
        const selector = String((a && a.selector) || '');
        if (!selector) return errResult('selector is required');
        const by = a && a.value != null ? { value: String(a.value) } : (a && a.label != null ? { label: String(a.label) } : (a && a.index != null ? { index: Number(a.index) } : null));
        if (!by) return errResult('provide one of value, label or index');
        const expr = '(()=>{const el=document.querySelector(' + JSON.stringify(selector) + ');if(!el)return {found:false,reason:"element not found"};if(el.tagName.toLowerCase()!=="select")return {found:false,reason:"not a select element"};const by=' + JSON.stringify(by) + ';let target=null;if(by.value!=null){for(const o of el.options)if(o.value===by.value){target=o;break;}}else if(by.label!=null){for(const o of el.options)if(o.text.trim()===by.label||o.label.trim()===by.label){target=o;break;}}else{target=el.options[by.index]||null;}if(!target)return {found:false,reason:"option not found",options:Array.from(el.options).slice(0,50).map(o=>({value:o.value,label:o.text.trim()}))};el.value=target.value;el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));return {found:true,value:el.value,label:target.text.trim(),index:target.index,total:el.options.length};})()';
        const res = await evaluate(expr, true);
        if (!res || !res.found) return errResult(res && res.reason ? res.reason + ': ' + selector : 'element not found: ' + selector);
        if (a && a.waitMs !== 0) await sleep(clamp((a && a.waitMs) || 100, 0, 5000));
        return jsonText({ ok: true, selector, ...res });
      },
    },
    {
      name: 'browser_reload', description: 'Reload the current page (Page.reload), optionally ignoring cache.',
      inputSchema: { type: 'object', properties: { ignoreCache: { type: 'boolean' }, waitMs: { type: 'number' } } },
      handler: async (a) => {
        await ensureBrowser();
        await state.cdp.send('Page.reload', { ignoreCache: !!(a && a.ignoreCache) });
        await sleep(clamp((a && a.waitMs) || 500, 0, 10000));
        const meta = await evaluate('({url:location.href,title:document.title})').catch(() => ({}));
        return jsonText({ ok: true, ignoreCache: !!(a && a.ignoreCache), ...meta });
      },
    },
    {
      name: 'browser_close', description: 'Close the browser session and remove its temporary profile.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => { await closeBrowser(); return jsonText({ ok: true, closed: true }); },
    },
  ];
  function dispose() { closing = true; try { if (state.ws) state.ws.close(); } catch (_) { /* ignore */ } try { if (state.proc && !state.proc.killed) state.proc.kill(); } catch (_) { /* ignore */ } if (state.userDataDir) { try { fs.rmSync(state.userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (_) { /* ignore */ } } }
  function prompts() {
    return [{ name: 'smoke_test_page', description: 'Smoke-test a web page: open it, check console/page errors, inspect and screenshot', arguments: [{ name: 'url', description: 'URL to open', required: true }] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'smoke_test_page') return null;
    const url = promptArg(args && args.url, 500);
    const text = 'Smoke-test this web page with Marina browser tools' + (url ? ': ' + url : ' (ask the user for the URL)') + ':\n\n1. browser_launch, then browser_goto the URL.\n2. browser_console — report any console or page errors.\n3. browser_snapshot (or dom_html for a section) to verify the page rendered.\n4. browser_screenshot for evidence, then browser_close.\nReport pass/fail with the concrete evidence you saw.';
    return { description: 'Guided web page smoke test (open, console check, snapshot, screenshot)', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return { id: 'browser-own', tools, dispose, prompts, getPrompt };
}

module.exports = { createBrowserOwnAdapter, findBrowser };
