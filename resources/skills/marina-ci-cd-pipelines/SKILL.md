---
name: marina-ci-cd-pipelines
description: "Marina clean-room CI/CD skill. Use for build/test/release pipelines, workflow failures, caching, and deployment safety."
---

# CI/CD Pipelines (Marina)

## Goals
- Fast feedback, deterministic builds, safe deploys.

## Practices
- Cache dependencies/builds with correct keys.
- Run lint/typecheck/tests in sensible order; fail fast.
- Separate CI (validate) from CD (deploy) permissions.
- Pin tool/runtime versions.
- Store secrets in CI secret store, never in repo logs.
- Artifact/version traceability; rollback path documented.

## Debugging Failures
- Reproduce locally with same command/env.
- Check flaky tests, missing env, cache corruption, version drift.