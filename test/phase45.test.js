'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('Environment requirements removes duplicate connected badge; resource/prompt preview opens modal instead of inline card growth', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-env-preview-p45.js' }));
  const script = m[1];

  // Environment adapter cell must not render a second "connected" badge (status cell owns it).
  assert.ok(script.includes("const adapterCell='<b>'+esc(a.id)+'</b>';" ), 'adapter cell should not include connected badge (disabled rows skipped)');
  assert.ok(!script.includes("item.connected?' <span class=\"badge ok\""), 'duplicate connected badge in adapter cell found');
  assert.ok(script.includes('set value to override'), 'connected status subtext retained');

  // Resource/prompt preview must be modal-based; inline pre shells stay hidden and are not shown on click.
  assert.ok(script.includes('function openPreviewModal('));
  assert.ok(script.includes("openPreviewModal('Resource preview'"));
  assert.ok(script.includes("openPreviewModal('Prompt preview'"));
  assert.ok(script.includes('Copy resource') && script.includes('Copy prompt'));
  assert.ok(!script.includes("$('#resOut').classList.remove('hidden')"), 'resOut must not expand inline below table');
  assert.ok(!script.includes("$('#prOut').classList.remove('hidden')"), 'prOut must not expand inline below table');
  // Existing IDs preserved for compatibility.
  for (const id of ['resOut', 'prOut', 'resTable', 'prTable', 'modal', 'modalBody']) assert.ok(html.includes('id="' + id + '"'));
});
