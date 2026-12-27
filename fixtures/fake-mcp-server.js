// Minimal MCP stdio server used only by Marina's tests (newline-delimited JSON-RPC).
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (_) { continue; }
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
    if (msg.method === 'initialize') reply({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0.0.1' } });
    else if (msg.method === 'tools/list') reply({ tools: [{ name: 'echo', description: 'echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] });
    else if (msg.method === 'tools/call') {
      const p = msg.params || {};
      if (p.name === 'echo') reply({ content: [{ type: 'text', text: 'echo:' + String((p.arguments || {}).text || '') }] });
      else reply({ content: [{ type: 'text', text: 'unknown tool' }], isError: true });
    } else if (msg.method === 'resources/list') {
      reply({ resources: [{ uri: 'fake://doc1', name: 'Doc 1', description: 'fake doc', mimeType: 'text/plain' }] });
    } else if (msg.method === 'resources/read') {
      const uri = (msg.params || {}).uri;
      reply({ contents: [{ uri, mimeType: 'text/plain', text: 'resource-content-for:' + uri }] });
    } else if (msg.method === 'prompts/list') {
      reply({ prompts: [{ name: 'hello', description: 'hello prompt', arguments: [{ name: 'who', required: true }] }] });
    } else if (msg.method === 'prompts/get') {
      const who = ((msg.params || {}).arguments || {}).who || 'world';
      reply({ description: 'hello prompt', messages: [{ role: 'user', content: { type: 'text', text: 'hello ' + who } }] });
    } else if (msg.id != null) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: ' + msg.method } }) + '\n');
    }
  }
});
