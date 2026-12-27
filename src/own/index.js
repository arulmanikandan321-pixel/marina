'use strict';
const { createFilesystemAdapter } = require('./filesystem');
const { createHttpAdapter } = require('./http');
const { createMemoryAdapter } = require('./memory');
const { createDevToolsAdapter } = require('./devtools');
const { createGitAdapter } = require('./git');
const { createSemanticAdapter } = require('./semantic');
const { createBugHunterAdapter } = require('./bugHunter');
const { createCodeReviewAdapter } = require('./codeReview');
const { createSkillsAdapter } = require('./skills');
const { createDockerOwnAdapter } = require('./dockerOwn');
const { createWorkspaceAdapter } = require('./workspace');
const { createMarinaMasterAdapter } = require('./marinaMaster');
const { createCodeMemoryAdapter } = require('./codeMemory');
const { createWebAdapter } = require('./web');
const { createDepsAuditAdapter } = require('./depsAudit');
const { createBrowserOwnAdapter } = require('./browserOwn');
const { createSqliteOwnAdapter, createRedisOwnAdapter } = require('./databases');
const { createWorkflowAdapter } = require('./workflow');
const { createFigmaOwnAdapter } = require('./figma');
const { createStripeOwnAdapter, createSentryOwnAdapter, createPosthogOwnAdapter } = require('./monitoring');
const { createK8sOwnAdapter } = require('./k8sOwn');
const { createGithubOwnAdapter } = require('./github');
const { createLspOwnAdapter } = require('./lsp');
const { createFastAnythingAdapter } = require('./fastAnything');
const { createSpecKitAdapter } = require('./specKit');
const {
  createPowershellAdapter, createFlutterAdapter, createDbQueryAdapter,
  createContextStatsAdapter, createFileToolsAdapter, createCodeToolsAdapter,
} = require('./extra');

const OWN_FACTORIES = {
  'filesystem': createFilesystemAdapter,
  'http-client': createHttpAdapter,
  'git-own': createGitAdapter,
  'memory': createMemoryAdapter,
  'dev-tools': createDevToolsAdapter,
  'powershell': createPowershellAdapter,
  'flutter': createFlutterAdapter,
  'db-query': createDbQueryAdapter,
  'context-stats': createContextStatsAdapter,
  'file-tools': createFileToolsAdapter,
  'code-tools': createCodeToolsAdapter,
  'semantic': createSemanticAdapter,
  'bug-hunter': createBugHunterAdapter,
  'code-review': createCodeReviewAdapter,
  'skills': createSkillsAdapter,
  'docker-own': createDockerOwnAdapter,
  'workspace': createWorkspaceAdapter,
  'marina': createMarinaMasterAdapter,
  'code-memory': createCodeMemoryAdapter,
  'web': createWebAdapter,
  'deps-audit': createDepsAuditAdapter,
  'browser-own': createBrowserOwnAdapter,
  'sqlite-own': createSqliteOwnAdapter,
  'redis-own': createRedisOwnAdapter,
  'workflow': createWorkflowAdapter,
  'figma-own': createFigmaOwnAdapter,
  'stripe-own': createStripeOwnAdapter,
  'sentry-own': createSentryOwnAdapter,
  'posthog-own': createPosthogOwnAdapter,
  'k8s-own': createK8sOwnAdapter,
  'github': createGithubOwnAdapter,
  'lsp': createLspOwnAdapter,
  'fast-anything': createFastAnythingAdapter,
  'spec-kit': createSpecKitAdapter,
};

function createOwnAdapter(id, cfg, ctx) {
  const f = OWN_FACTORIES[id];
  if (!f) return null;
  return f(cfg || {}, ctx || {});
}

module.exports = { createOwnAdapter, OWN_FACTORIES };
