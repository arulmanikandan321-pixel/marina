'use strict';
// Minimal deterministic LSP server fixture for Marina LSP orchestration tests.
// Speaks LSP JSON-RPC over stdio with Content-Length framing.
const fs = require('node:fs');
const recordInitArg = process.argv.find((a) => a.startsWith('--record-init='));
let buf = Buffer.alloc(0);
function send(msg) {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n');
  process.stdout.write(body);
}
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function sendNotification(method, params) { send({ jsonrpc: '2.0', method, params }); }
function publishedUri(uri) {
  const m = /^file:\/\/\/([A-Za-z]):\/(.*)$/.exec(String(uri || ''));
  return m ? ('file:///' + m[1].toLowerCase() + '%3A/' + m[2]) : uri;
}
const openDocs = new Map();
const savedDocs = new Map();
const registerDynamic = process.argv.includes('--register-capability');

function collectDiags(uri, text) {
  const diagnostics = [];
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('ERROR')) diagnostics.push({
      range: { start: { line: i, character: 0 }, end: { line: i, character: Math.max(1, lines[i].length) } },
      severity: 1, code: 'FAKE1', source: 'fake-lsp', message: 'Fake error on line ' + (i + 1),
    });
    else if (lines[i].includes('WARN')) diagnostics.push({
      range: { start: { line: i, character: 0 }, end: { line: i, character: 1 } },
      severity: 2, source: 'fake-lsp', message: 'Fake warning',
    });
    else if (lines[i].includes('DEPRECATED')) diagnostics.push({
      range: { start: { line: i, character: 0 }, end: { line: i, character: Math.min(10, lines[i].length) } },
      severity: 2, code: 'DEP1', source: 'fake-lsp', message: 'Deprecated API',
      codeDescription: { href: 'https://example.test/deprecated' }, tags: [2],
      relatedInformation: [{ location: { uri, range: { start: { line: i, character: 0 }, end: { line: i, character: 3 } } }, message: 'related deprecated usage' }],
    });
  }
  return diagnostics;
}

function dynamicActive() {
  for (const t of openDocs.values()) if (String(t).includes('// @dynamic-symbols')) return true;
  return false;
}
function parseDecls(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  const kindMap = { function: 12, class: 5, const: 14, let: 13, var: 13, type: 26, interface: 11 };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const m = /^(\s*)(?:export\s+)?(const|let|var|function|class|type|interface)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(line);
    if (!m) continue;
    const name = m[3];
    const kwStart = line.indexOf(m[2]);
    const idx = line.indexOf(name, kwStart + m[2].length);
    let endLine = i;
    let endChar = line.length;
    if (m[2] === 'function' || m[2] === 'class') {
      let depth = 0; let started = false;
      for (let j = i; j < lines.length; j += 1) {
        for (const ch of lines[j]) { if (ch === '{') { depth += 1; started = true; } else if (ch === '}') depth -= 1; }
        if (started && depth <= 0) { endLine = j; endChar = lines[j].length; break; }
      }
    }
    out.push({ name, kind: kindMap[m[2]] || 13, range: { start: { line: i, character: m[1].length }, end: { line: endLine, character: endChar } }, selectionRange: { start: { line: i, character: idx }, end: { line: i, character: idx + name.length } }, children: [] });
  }
  return out;
}
function identifierAt(lineText, character) {
  const isWord = (ch) => /[A-Za-z0-9_$]/.test(ch || '');
  let start = Math.min(character, lineText.length);
  let end = start;
  while (start > 0 && isWord(lineText[start - 1])) start -= 1;
  while (end < lineText.length && isWord(lineText[end])) end += 1;
  if (start === end && start > 0) { start -= 1; while (start > 0 && isWord(lineText[start - 1])) start -= 1; }
  return { name: lineText.slice(start, end), start, end };
}

function handle(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.id != null && msg.method == null) return; // client response to our request (none)
  const { id, method, params } = msg;
  if (method === 'initialize') {
    if (recordInitArg) { try { fs.writeFileSync(recordInitArg.slice('--record-init='.length), JSON.stringify(params || {}, null, 2), 'utf8'); } catch (_) { /* ignore */ } }
    return reply(id, {
      capabilities: {
        textDocumentSync: { openClose: true, change: 2, save: { includeText: false } },
        definitionProvider: true,
        declarationProvider: true,
        typeDefinitionProvider: true,
        referencesProvider: true,
        hoverProvider: true,
        documentSymbolProvider: true,
        workspaceSymbolProvider: { resolveProvider: true },
        implementationProvider: true,
        renameProvider: { prepareProvider: true },
        completionProvider: { triggerCharacters: ['.'], resolveProvider: true },
        signatureHelpProvider: { triggerCharacters: ['('] },
        codeActionProvider: { resolveProvider: true },
        documentFormattingProvider: true,
        diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: true },
        documentRangeFormattingProvider: true,
        documentOnTypeFormattingProvider: { firstTriggerCharacter: ';', moreTriggerCharacter: ['}', ')'] },
        callHierarchyProvider: true,
        typeHierarchyProvider: true,
        inlayHintProvider: { resolveProvider: true },
        codeLensProvider: { resolveProvider: true },
        foldingRangeProvider: true,
        documentLinkProvider: { resolveProvider: true },
        documentHighlightProvider: true,
        selectionRangeProvider: true,
        colorProvider: true,
        linkedEditingRangeProvider: true,
        inlineValueProvider: true,
        monikerProvider: true,
        semanticTokensProvider: { legend: { tokenTypes: ['keyword', 'function', 'variable', 'type', 'string'], tokenModifiers: ['declaration', 'definition', 'readonly', 'static', 'deprecated', 'async'] }, full: { delta: true }, range: true },
        workspace: { fileOperations: { willRename: { filters: [{ scheme: 'file' }] }, didRename: { filters: [{ scheme: 'file' }] }, willCreate: { filters: [{ scheme: 'file' }] }, didCreate: { filters: [{ scheme: 'file' }] }, willDelete: { filters: [{ scheme: 'file' }] }, didDelete: { filters: [{ scheme: 'file' }] } } },
      },
      serverInfo: { name: 'marina-fake-lsp', version: '0.0.1' },
    });
  }
  if (method === 'initialized') {
    if (registerDynamic) send({ jsonrpc: '2.0', id: 'srv-reg-1', method: 'client/registerCapability', params: { registrations: [{ id: 'reg-will-rename', method: 'workspace/willRenameFiles', registerOptions: { documentSelector: null } }] } });
    return;
  }
  if (method === 'shutdown') return reply(id, null);
  if (method === 'exit') { process.exit(0); return; }
  if (method === 'textDocument/didOpen') {
    const td = params.textDocument;
    openDocs.set(td.uri, td.text || '');
    const text = String(td.text || '');
    const diagnostics = collectDiags(td.uri, text);
    setTimeout(() => sendNotification('textDocument/publishDiagnostics', { uri: publishedUri(td.uri), version: td.version, diagnostics }), 10);
    return;
  }
  if (method === 'textDocument/didClose') { const u = params.textDocument.uri; openDocs.delete(u); return; }
  if (method === 'textDocument/didSave') { savedDocs.set(params.textDocument.uri, params.text !== undefined ? String(params.text) : null); return; }
  if (method === 'textDocument/didChange') {
    const td = params.textDocument;
    let text = openDocs.get(td.uri) || '';
    for (const change of (params.contentChanges || [])) {
      if (change.range && change.range.start && change.range.end) {
        const lines = text.split(/\r?\n/);
        const start = change.range.start, end = change.range.end;
        const startLineText = lines[start.line] || '';
        const endLineText = lines[end.line] || '';
        const replaced = startLineText.slice(0, start.character) + (change.text || '') + endLineText.slice(end.character);
        lines.splice(start.line, end.line - start.line + 1, ...replaced.split('\n'));
        text = lines.join('\n');
      } else if (typeof change.text === 'string') {
        text = change.text;
      }
    }
    openDocs.set(td.uri, text);
    const diagnostics = collectDiags(td.uri, text);
    setTimeout(() => sendNotification('textDocument/publishDiagnostics', { uri: publishedUri(td.uri), version: td.version, diagnostics }), 10);
    return;
  }
  if (method === 'textDocument/declaration') {
    const uri = params.textDocument.uri;
    return reply(id, [{ uri, range: { start: { line: 2, character: 0 }, end: { line: 2, character: 5 } } }]);
  }
  if (method === 'textDocument/typeDefinition') {
    const uri = params.textDocument.uri;
    return reply(id, [{ uri, range: { start: { line: 3, character: 0 }, end: { line: 3, character: 6 } } }]);
  }
  if (method === 'textDocument/definition') {
    const uri = params.textDocument.uri;
    const line = (params.position && params.position.line) || 0;
    return reply(id, [{ uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } }]);
  }
  if (method === 'textDocument/references' && dynamicActive()) {
    const uri = params.textDocument.uri;
    const text = openDocs.get(uri) || '';
    const lines0 = text.split(/\r?\n/);
    const pos0 = (params.position || { line: 0, character: 0 });
    const ident = identifierAt(lines0[pos0.line] || '', pos0.character || 0);
    const refs = [];
    if (ident.name) {
      for (const [docUri, docText] of openDocs.entries()) {
        const ls = String(docText).split(/\r?\n/);
        for (let li = 0; li < ls.length; li += 1) {
          const re = new RegExp('(^|[^A-Za-z0-9_$])(' + ident.name.replace(/[$]/g, '\\$&') + ')(?![A-Za-z0-9_$])', 'g');
          let mm;
          while ((mm = re.exec(ls[li]))) {
            const startCh = mm.index + mm[1].length;
            refs.push({ uri: docUri, range: { start: { line: li, character: startCh }, end: { line: li, character: startCh + mm[2].length } } });
          }
        }
      }
    }
    return reply(id, refs);
  }
  if (method === 'textDocument/references') {
    const uri = params.textDocument.uri;
    const line = (params.position && params.position.line) || 0;
    return reply(id, [
      { uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } },
      { uri, range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } } },
    ]);
  }
  if (method === 'textDocument/hover') {
    const uri = params.textDocument && params.textDocument.uri;
    const hasSaved = savedDocs.has(uri);
    const mark = !hasSaved ? '' : (savedDocs.get(uri) === null ? ' (saved)' : ' (saved+text)');
    return reply(id, { contents: { kind: 'markdown', value: '**fake hover** for line ' + (((params.position && params.position.line) || 0) + 1) + mark }, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } });
  }
  if (method === 'textDocument/documentSymbol') {
    if (dynamicActive()) return reply(id, parseDecls(openDocs.get(params.textDocument.uri) || ''));
    return reply(id, [
      { name: 'demo', kind: 12, range: { start: { line: 0, character: 0 }, end: { line: 2, character: 0 } }, selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, children: [{ name: 'helper', kind: 12, range: { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } }, selectionRange: { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } } }] },
    ]);
  }
  if (method === 'textDocument/implementation') {
    const uri = params.textDocument.uri;
    return reply(id, [{ uri, range: { start: { line: 1, character: 0 }, end: { line: 1, character: 6 } } }]);
  }
  if (method === 'textDocument/completion') {
    return reply(id, { isIncomplete: false, items: [
      { label: 'demo', kind: 3, detail: 'function demo()', documentation: 'Demo function' },
      { label: 'helper', kind: 3, detail: 'helper()' },
      { label: 'extra', kind: 6, detail: 'variable' },
    ] });
  }
  if (method === 'textDocument/signatureHelp') {
    const ctx = params.context || null;
    return reply(id, { activeSignature: 0, activeParameter: 0, signatures: [{ label: 'demo(x: number): number', documentation: 'Demo signature' + (ctx && ctx.triggerCharacter ? ' [trigger:' + ctx.triggerCharacter + ']' : ''), parameters: [{ label: 'x: number', documentation: 'value' }] }] });
  }
  if (method === 'textDocument/codeAction') {
    const rr = params.range || { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    const only = (params.context && Array.isArray(params.context.only)) ? params.context.only : [];
    if (only.includes('source.organizeImports')) {
      return reply(id, [{ title: 'Organize imports', kind: 'source.organizeImports', edit: { changes: { [params.textDocument.uri]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// organized\n' }] } } }]);
    }
    if (only.includes('source.fixAll')) {
      return reply(id, [
        { title: 'Fix all A', kind: 'source.fixAll', edit: { changes: { [params.textDocument.uri]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// fixA\n' }] } } },
        { title: 'Fix all B', kind: 'source.fixAll', edit: { changes: { [params.textDocument.uri]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// fixB\n' }] } } },
      ]);
    }
    const multi = rr.end.line > rr.start.line || (rr.end.line === rr.start.line && rr.end.character > rr.start.character);
    if (multi) return reply(id, [{ title: 'Extract function (resolved)', kind: 'refactor.extract', data: { uri: params.textDocument.uri, range: rr } }]);
    return reply(id, [{ title: 'Fix fake error', kind: 'quickfix', isPreferred: true, edit: { changes: { [params.textDocument.uri]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: 'X' }] } } }]);
  }
  if (method === 'textDocument/prepareRename') {
    if (((params.position || {}).line) === 99) return reply(id, null);
    return reply(id, { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, placeholder: 'demo' });
  }
  if (method === 'textDocument/rename') {
    const uri = params.textDocument.uri;
    return reply(id, { changes: { [uri]: [
      { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, newText: params.newName },
      { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } }, newText: params.newName },
    ] } });
  }
  if (method === 'textDocument/formatting') {
    const uri = params.textDocument.uri;
    const text = openDocs.get(uri) || '';
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// formatted\n' + (text ? '' : '') }]);
  }
  if (method === 'textDocument/rangeFormatting') {
    const r = params.range || { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    return reply(id, [{ range: r.end ? { start: r.end, end: r.end } : { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: ' // ranged\n' }]);
  }
  if (method === 'textDocument/onTypeFormatting') {
    const p = params.position || { line: 0, character: 0 };
    return reply(id, [{ range: { start: p, end: p }, newText: ' ' }]);
  }
  if (method === 'workspace/symbol') {
    const q = String((params && params.query) || '').toLowerCase();
    const all = [
      { name: 'demo', kind: 12, containerName: 'a.ts', location: { uri: 'file:///tmp/demo.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } } },
      { name: 'helper', kind: 12, containerName: 'a.ts', location: { uri: 'file:///tmp/demo.ts', range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } } } },
      { name: 'unrelated', kind: 13, containerName: 'b.ts', location: { uri: 'file:///tmp/b.ts', range: { start: { line: 2, character: 0 }, end: { line: 2, character: 4 } } } },
    ];
    return reply(id, all.filter((s) => !q || s.name.toLowerCase().includes(q)));
  }
  if (method === 'textDocument/prepareCallHierarchy') {
    const uri = params.textDocument.uri;
    const p0 = params.position || { line: 0, character: 0 };
    return reply(id, [{ name: 'demo', kind: 12, detail: 'function', uri, range: { start: { line: 0, character: 0 }, end: { line: 2, character: 0 } }, selectionRange: { start: { line: p0.line, character: p0.character }, end: { line: p0.line, character: p0.character + 4 } } }]);
  }
  if (method === 'callHierarchy/incomingCalls') {
    const item = params.item;
    if (!item || item.name === 'caller') return reply(id, []);
    return reply(id, [{ from: { name: 'caller', kind: 12, detail: 'function', uri: item.uri, range: { start: { line: 3, character: 0 }, end: { line: 5, character: 0 } }, selectionRange: { start: { line: 3, character: 9 }, end: { line: 3, character: 15 } } }, fromRanges: [{ start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }] }]);
  }
  if (method === 'callHierarchy/outgoingCalls') {
    const item = params.item;
    if (!item || item.name === 'callee') return reply(id, []);
    return reply(id, [{ to: { name: 'callee', kind: 12, detail: 'function', uri: item.uri, range: { start: { line: 6, character: 0 }, end: { line: 8, character: 0 } }, selectionRange: { start: { line: 6, character: 9 }, end: { line: 6, character: 15 } } }, fromRanges: [{ start: { line: 1, character: 2 }, end: { line: 1, character: 6 } }] }]);
  }
  if (method === 'textDocument/prepareTypeHierarchy') {
    const uri = params.textDocument.uri;
    const p0 = params.position || { line: 0, character: 0 };
    return reply(id, [{ name: 'DemoType', kind: 5, detail: 'class', uri, range: { start: { line: 0, character: 0 }, end: { line: 4, character: 0 } }, selectionRange: { start: { line: p0.line, character: p0.character }, end: { line: p0.line, character: p0.character + 8 } } }]);
  }
  if (method === 'typeHierarchy/supertypes') {
    const item = params.item;
    if (!item || item.name === 'Base') return reply(id, []);
    return reply(id, [{ name: 'Base', kind: 5, detail: 'class', uri: item.uri, range: { start: { line: 5, character: 0 }, end: { line: 6, character: 0 } }, selectionRange: { start: { line: 5, character: 6 }, end: { line: 5, character: 10 } } }]);
  }
  if (method === 'typeHierarchy/subtypes') {
    const item = params.item;
    if (!item || item.name === 'Child') return reply(id, []);
    return reply(id, [{ name: 'Child', kind: 5, detail: 'class', uri: item.uri, range: { start: { line: 7, character: 0 }, end: { line: 8, character: 0 } }, selectionRange: { start: { line: 7, character: 6 }, end: { line: 7, character: 11 } } }]);
  }
  if (method === 'textDocument/inlayHint') {
    return reply(id, [{ position: { line: 0, character: 5 }, label: [{ value: 'x' }, { value: ': number' }], kind: 1, paddingLeft: true, tooltip: { kind: 'markdown', value: '**inferred** type' } }, { position: { line: 1, character: 0 }, label: 'param', kind: 2 }]);
  }
  if (method === 'textDocument/codeLens') {
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, command: { title: '1 reference', command: 'fake.refs', arguments: ['demo'] } }, { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } }, data: { id: 1 } }]);
  }
  if (method === 'textDocument/foldingRange') {
    return reply(id, [{ startLine: 0, endLine: 2, kind: 'region' }, { startLine: 4, endLine: 5 }, { startLine: 7, character: 1, endLine: 7, endCharacter: 2 }]);
  }
  if (method === 'completionItem/resolve') {
    return reply(id, { ...params, detail: 'resolved detail', documentation: { kind: 'markdown', value: 'Resolved docs' }, insertText: String((params && params.label) || 'x') + '()' });
  }
  if (method === 'codeAction/resolve') {
    if (params && params.data && params.data.uri) {
      const rr = params.data.range || { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
      return reply(id, { ...params, isPreferred: true, edit: { changes: { [params.data.uri]: [{ range: { start: rr.start, end: rr.end }, newText: '/*extracted*/' }] } } });
    }
    return reply(id, { ...params, isPreferred: true, command: { title: 'Run fix', command: 'fake.fix', arguments: ['demo'] }, edit: { changes: { 'file:///tmp/demo.ts': [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: 'X' }] } } });
  }
  if (method === 'codeLens/resolve') {
    return reply(id, { range: (params && params.range) || { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, command: { title: '1 reference (resolved)', command: 'fake.refs', arguments: ['demo'] }, data: { id: 1, resolved: true } });
  }
  if (method === 'inlayHint/resolve') {
    const h = params || {};
    return reply(id, { position: h.position || { line: 0, character: 0 }, label: 'demo: number', kind: 1, paddingLeft: true, tooltip: { kind: 'markdown', value: 'resolved type' }, textEdits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, newText: 'demo: number' }] });
  }
  if (method === 'workspaceSymbol/resolve') {
    const it = params || {};
    return reply(id, { name: it.name || 'demo', kind: it.kind == null ? 12 : it.kind, containerName: 'demo.ts', detail: 'function demo()', location: it.location || { uri: 'file:///tmp/demo.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } }, range: { start: { line: 0, character: 0 }, end: { line: 2, character: 0 } }, selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, children: [{ name: 'child', kind: 12 }] });
  }
  if (method === 'textDocument/diagnostic') {
    if (params && params.previousResultId === 'dr-1') return reply(id, { kind: 'unchanged', resultId: 'dr-1' });
    const uri = params.textDocument.uri;
    const text = openDocs.get(uri) || '';
    return reply(id, { kind: 'full', resultId: 'dr-1', items: collectDiags(uri, text) });
  }
  if (method === 'workspace/diagnostic') {
    return reply(id, { resultId: 'wdr-1', items: [{ uri: 'file:///tmp/demo.ts', kind: 'full', resultId: 'dr-0', items: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, severity: 1, code: 'FAKE1', source: 'fake-lsp', message: 'Fake pull error' }, { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }, severity: 2, message: 'Fake pull warning' }] }, { uri: 'file:///tmp/clean.ts', kind: 'full', items: [] }] });
  }
  if (method === 'workspace/willRenameFiles') {
    function uriPath(u) {
      const raw = String(u || '');
      if (!raw.startsWith('file://')) return raw;
      let p = raw.slice('file://'.length);
      if (p.startsWith('/') && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
      try { p = decodeURIComponent(p); } catch (_) {}
      return p.replace(/\\/g, '/');
    }
    const files = (params && Array.isArray(params.files)) ? params.files : [];
    const f0 = files[0] || {};
    const oldP = uriPath(f0.oldUri), newP = uriPath(f0.newUri);
    const oldBase = oldP.split('/').pop(), newBase = newP.split('/').pop();
    const changes = {};
    if (oldBase && newBase && oldBase !== newBase) {
      for (const [docUri, docText] of openDocs.entries()) {
        if (docUri === f0.oldUri || docUri === f0.newUri) continue;
        const lines = String(docText).split(/\r?\n/);
        const edits = [];
        const oldStem = oldBase.replace(/\.[^.]+$/, '');
        const newStem = newBase.replace(/\.[^.]+$/, '');
        const pairs = [[oldBase, newBase], ['./' + oldStem, './' + newStem], ['../' + oldStem, '../' + newStem]].filter(([a, b]) => a && b && a !== b);
        lines.forEach((line, li) => {
          for (const [needle, replacement] of pairs) {
            if (!needle) continue;
            let idx = line.indexOf(needle);
            while (idx >= 0) {
              // avoid suffix match inside a longer path segment for module specifiers
              const after = line[idx + needle.length] || '';
              if (!/[A-Za-z0-9_$.-]/.test(after) || needle === oldBase) {
                edits.push({ range: { start: { line: li, character: idx }, end: { line: li, character: idx + needle.length } }, newText: replacement });
              }
              idx = line.indexOf(needle, idx + needle.length);
            }
          }
        });
        if (edits.length) changes[docUri] = edits;
      }
    }
    return reply(id, { changes });
  }
  if (method === 'workspace/didRenameFiles' || method === 'workspace/didCreateFiles' || method === 'workspace/didDeleteFiles') return;
  if (method === 'workspace/willCreateFiles' || method === 'workspace/willDeleteFiles') return reply(id, { changes: {} });
  if (method === 'textDocument/willSaveWaitUntil') {
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// will-save\n' }]);
  }
  if (method === 'textDocument/linkedEditingRange') {
    return reply(id, { ranges: [{ start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } }], wordRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } });
  }
  if (method === 'textDocument/inlineValue') {
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, variableName: 'x', text: '1' }, { range: { start: { line: 1, character: 2 }, end: { line: 1, character: 6 } }, innerText: 'y + 1' }]);
  }
  if (method === 'textDocument/moniker') {
    return reply(id, [{ name: 'demo', kind: 'tag', uri: params.textDocument.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } }, { name: 'demo-type', kind: 'type' }]);
  }
  if (method === 'textDocument/documentHighlight') {
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, kind: 3 }, { range: { start: { line: 1, character: 2 }, end: { line: 1, character: 6 } }, kind: 2 }, { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 4 } } }]);
  }
  if (method === 'textDocument/selectionRange') {
    const first = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } };
    first.parent = { range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } }, parent: { range: { start: { line: 0, character: 0 }, end: { line: 4, character: 0 } } } };
    return reply(id, [first]);
  }
  if (method === 'textDocument/semanticTokens/full' || method === 'textDocument/semanticTokens/range') {
    return reply(id, { resultId: 'fake-1', data: [
      0, 0, 6, 0, 0,
      0, 7, 4, 1, 3,
      1, 2, 5, 2, 4,
      1, 0, 3, 3, 1,
      0, 4, 6, 4, 0,
    ] });
  }
  if (method === 'textDocument/semanticTokens/full/delta') {
    if (params && params.previousResultId === 'fake-1') {
      return reply(id, { resultId: 'fake-2', edits: [{ start: 5, deleteCount: 5, data: [1, 2, 5, 2, 4] }] });
    }
    return reply(id, { resultId: 'fake-2', data: [
      0, 0, 6, 0, 0,
      0, 7, 4, 1, 3,
      1, 2, 5, 2, 4,
      1, 0, 3, 3, 1,
      0, 4, 6, 4, 0,
    ] });
  }
  if (method === 'textDocument/documentColor') {
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 7 } }, color: { red: 1, green: 0, blue: 0, alpha: 1 } }, { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } }, color: { red: 0, green: 0.5, blue: 1, alpha: 0.5 } }]);
  }
  if (method === 'textDocument/colorPresentation') {
    const r = params.range || { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    return reply(id, [{ label: '#ff0000', textEdit: { range: r, newText: '#ff0000' } }, { label: 'rgb(255, 0, 0)' }]);
  }
  if (method === 'textDocument/documentLink') {
    return reply(id, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, target: 'file:///C:/tmp/other.ts', tooltip: 'Open other', data: { resolvedTarget: 'file:///C:/tmp/resolved.ts' } }, { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } }, target: 'https://example.com/docs' }]);
  }
  if (method === 'documentLink/resolve') {
    const link = params || {};
    const tgt = link.data && link.data.resolvedTarget ? link.data.resolvedTarget : 'file:///C:/tmp/resolved.ts';
    return reply(id, { ...link, target: tgt, tooltip: 'Resolved link' });
  }
  if (id != null) reply(id, null);
}

process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    let sep = buf.indexOf('\r\n\r\n');
    let sepLen = 4;
    const lf = buf.indexOf('\n\n');
    if (lf >= 0 && (sep < 0 || lf < sep)) { sep = lf; sepLen = 2; }
    if (sep < 0) break;
    const header = buf.slice(0, sep).toString('ascii');
    const m = /content-length\s*:\s*(\d+)/i.exec(header);
    if (!m) { buf = buf.slice(sep + sepLen); continue; }
    const len = Number(m[1]);
    const start = sep + sepLen;
    if (buf.length < start + len) break;
    const body = buf.slice(start, start + len).toString('utf8');
    buf = buf.slice(start + len);
    let msg; try { msg = JSON.parse(body); } catch (_) { continue; }
    handle(msg);
  }
});
process.stdin.on('end', () => process.exit(0));
