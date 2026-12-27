'use strict';
// Fake remote Streamable-HTTP MCP server for Marina tests. Returns JSON normally and SSE for tools/call.
const http = require('node:http');

function createFakeHttpMcp() {
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let msg; try { msg = JSON.parse(body || '{}'); } catch (_) { res.writeHead(400); res.end(); return; }
      if (msg.method === 'notifications/initialized') { res.writeHead(202, { 'mcp-session-id': 'sess-test-1' }); res.end(); return; }
      const reply = (result) => {
        const headers = { 'content-type': 'application/json', 'mcp-session-id': req.headers['mcp-session-id'] || 'sess-test-1' };
        res.writeHead(200, headers);
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
      };
      if (msg.method === 'initialize') return reply({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake-remote', version: '0.0.1' } });
      if (msg.method === 'tools/list') return reply({ tools: [{ name: 'ping', description: 'echo remote', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] });
      if (msg.method === 'tools/call') {
        // Reply as SSE to exercise the event-stream parser.
        const payload = { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'remote:' + String(((msg.params || {}).arguments || {}).text || '') + ':' + String(req.headers['mcp-session-id'] || '') }] } };
        res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': req.headers['mcp-session-id'] || 'sess-test-1' });
        res.write('event: message\ndata: ' + JSON.stringify(payload) + '\n\n');
        res.end();
        return;
      }
      const err = { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(err));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, url: 'http://127.0.0.1:' + port + '/mcp', close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

module.exports = { createFakeHttpMcp };
