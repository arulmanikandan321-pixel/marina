'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboard');

test('system health degradation details: issues panel, fix hints and action handlers present', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-health-details.js' }));
  for (const needle of [
    'id="healthIssues"', 'id="healthIssueList"', 'id="healthIssuesCount"', 'id="healthOpenAdapters"',
    'function healthHint(', 'function renderHealthIssues(', 'renderHealthIssues(ADAPTERS)',
    'Attention needed', 'Fix:', 'data-act="health-edit"', 'data-act="health-open-adapters"',
    'data-act="health-disable"', 'role="button"', 'Runtime health:', 'issue',
  ]) assert.ok(html.includes(needle), 'health details missing ' + needle);
  for (const hint of [
    'Authentication required', 'Missing credentials or environment variable',
    'Executable or package not found', 'Endpoint or dependency unreachable',
    'Adapter timed out', 'Port or address conflict', 'Adapter process stopped',
    'Adapter reported an error',
  ]) assert.ok(m[1].includes(hint), 'health hint missing ' + hint);
  for (const act of ['healthEdit', 'healthOpenAdapters', 'healthDisable']) {
    // handlers are wired through closest(button[data-act="health-..."]) strings
    const kebab = act === 'healthEdit' ? 'health-edit' : (act === 'healthOpenAdapters' ? 'health-open-adapters' : 'health-disable');
    assert.ok(m[1].includes('data-act="' + kebab + '"'), 'health action missing ' + kebab);
  }
});

test('system health degradation details CSS styles the alert, error block and actions', () => {
  const html = String(PAGE);
  for (const cls of ['.health-issues{', '.health-issues-head{', '.health-issue{', '.health-issue-head{', '.health-issue-error{', '.health-issue-fix{', '.health-issue-actions{', '#statusPill{cursor:pointer}']) {
    assert.ok(html.includes(cls), 'health details CSS missing ' + cls);
  }
});
