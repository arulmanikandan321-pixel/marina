'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSemanticAdapter } = require('../src/own/semantic');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) {} }
function parse(res) { assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text); return JSON.parse(res.content[0].text); }

test('own code-depth tools: symbol context, call graph and type hierarchy without LSP/JetBrains', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p103-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'shapes.js'), [
      '/** Base shape. */',
      'export class Shape {',
      '  constructor(name) { this.name = name; }',
      '  area() { return 0; }',
      '  describe() { return this.name; }',
      '}',
      'export class Rectangle extends Shape {',
      '  constructor(w, h) { super("rect"); this.w = w; this.h = h; }',
      '  area() { return this.w * this.h; }',
      '}',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'src', 'service.js'), [
      "import { Shape, Rectangle } from './shapes.js';",
      'export class CanvasRenderer extends Shape {',
      '  draw(shape) { return shape.area(); }',
      '}',
      'export function makeRect(w, h) { return new Rectangle(w, h); }',
      'export function report(w, h) {',
      '  const r = makeRect(w, h);',
      '  return formatArea(r.area());',
      '}',
      'function formatArea(n) { return "area=" + n; }',
      'export function describeShape(s) { return s.describe(); }',
      '',
    ].join('\n'));
    const ad = createSemanticAdapter({ enabled: true, roots: [dir] }, { projectDir: dir });
    await ad.tools.find((t) => t.name === 'index_project').handler({ rebuild: true });
    const call = (name, args) => ad.tools.find((t) => t.name === name).handler(args);

    const ctx = parse(await call('symbol_context', { name: 'makeRect', path: 'service.js' }));
    assert.equal(ctx.ok, true);
    assert.equal(ctx.symbol.name, 'makeRect');
    assert.equal(ctx.symbol.path, 'src/service.js');
    assert.ok(ctx.references.total >= 1);
    assert.ok(ctx.references.items.some((r) => r.kind === 'call' && r.path.includes('service.js')));
    assert.ok(ctx.callers.some((c) => c.enclosing && c.enclosing.name === 'report'));
    assert.ok(ctx.callees.some((c) => c.name === 'Rectangle' && c.resolved));

    const ctxCls = parse(await call('symbol_context', { name: 'Shape' }));
    assert.equal(ctxCls.symbol.kind, 'class');
    assert.ok(ctxCls.signature.includes('class Shape'));
    const ctxMethod = parse(await call('symbol_context', { name: 'Shape.describe' }));
    assert.equal(ctxMethod.symbol.name, 'describe');
    assert.ok(ctxMethod.callees.length >= 0);

    const graph = parse(await call('call_graph', { name: 'makeRect', direction: 'callers', depth: 1 }));
    assert.equal(graph.ok, true);
    assert.ok(graph.edges.some((e) => e.type === 'calls'));
    assert.ok(graph.nodes.some((n) => n.name === 'report'));
    const graphBoth = parse(await call('call_graph', { name: 'report', direction: 'both', depth: 1 }));
    assert.ok(graphBoth.edges.some((e) => e.from && e.to));

    const th = parse(await call('type_hierarchy', { name: 'Shape', direction: 'both', depth: 2 }));
    assert.equal(th.ok, true);
    assert.ok(th.down.some((d) => d.name === 'Rectangle'));
    assert.ok(th.down.some((d) => d.name === 'CanvasRenderer'));
    assert.ok(th.members.some((m) => m.name === 'describe' && m.kind === 'method'));
    const thRect = parse(await call('type_hierarchy', { name: 'Rectangle', direction: 'up', depth: 2 }));
    assert.ok(thRect.up.some((u) => u.name === 'Shape' && u.resolved));

    const bad = await call('symbol_context', { name: 'doesNotExistXyz' });
    assert.equal(bad.isError, true);
    const badType = await call('type_hierarchy', { name: 'makeRect' });
    assert.equal(badType.isError, true);
  } finally { rmDir(dir); }
});
