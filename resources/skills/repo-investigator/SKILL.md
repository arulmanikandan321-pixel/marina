---
name: repo-investigator
description: >-
  Scans a repository's configs, manifests, and source code to generate
  a compact AGENTS.md with high-signal guidance for future agent sessions.
---

# Repo Investigator

## Overview

Scans a repository to extract build commands, test setup, architectural
boundaries, framework choices, and other context an agent would otherwise
need to discover by trial and error. Writes everything to a compact AGENTS.md.

## Dependencies

None. Operates entirely on the local filesystem — no external APIs, no
network access, no installed packages beyond Python stdlib.

## Quick Start

```bash
# One-step: scan repo and generate AGENTS.md
uv run scripts/repo_investigator.py run /path/to/repo --output AGENTS.md
```

## Utility Scripts

### `investigate`

Scans a repository and saves structured findings as JSON for later use.

```bash
uv run scripts/repo_investigator.py investigate /path/to/repo --output findings.json
```

**Output:** JSON file containing detected languages, frameworks, test dirs,
CI configs, lockfiles, package scripts, and directory structure.

### `generate`

Converts a findings JSON file into AGENTS.md. Optionally merges with an
existing AGENTS.md.

```bash
# Fresh generation
uv run scripts/repo_investigator.py generate findings.json --output AGENTS.md

# Merge with existing (preserves current content, appends auto-detected sections)
uv run scripts/repo_investigator.py generate findings.json --output AGENTS.md --merge existing.md
```

### `run`

Combines `investigate` + `generate` in one step. If an `AGENTS.md` already
exists in the repo, it's merged rather than overwritten.

```bash
uv run scripts/repo_investigator.py run /path/to/repo --output AGENTS.md
```

## What It Detects

| Category | Examples |
|----------|----------|
| Languages | Node.js, Dart/Flutter, Python, Rust, Go, Ruby, PHP, C/C++ |
| Frameworks | Flutter, Docker, Terraform, Kubernetes |
| Test dirs | `tests/`, `test/`, `__tests__/`, `spec/` |
| CI configs | GitHub Actions, GitLab CI, CircleCI, Jenkins, Makefile, pre-commit |
| Lint/typecheck | analysis_options.yaml, ESLint, Prettier, tsconfig, ruff, pylint |
| Package scripts | Reads `scripts` from `package.json` and `pubspec.yaml` |
| Infrastructure | Dockerfile, docker-compose, Terraform, K8s |
| Agent instructions | AGENTS.md, CLAUDE.md, .cursorrules, copilot-instructions.md |
| OpenCode config | opencode.json, opencode.jsonc |
| Env files | .env, .env.example |

## Common Mistakes

- Running on a subdirectory instead of the repo root — always point at the
  root of the repository (where `.git/` lives) for best results.
- Confusing `investigate` output (JSON) with `generate` output (Markdown).
  Use `run` for a single-step workflow.
- The tool only detects what files exist — it does not execute any build or
  test commands. Always verify detected scripts against actual behavior.
