"""Scans a repository and generates a compact AGENTS.md with high-signal guidance."""

import argparse
import json
import os
import re
import subprocess
import sys


def read_file(path):
    try:
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            return f.read()
    except (OSError, PermissionError) as e:
        print(f'  [warn] Could not read {path}: {e}', file=sys.stderr)
        return None


def safe_glob(pattern):
    import glob as glob_mod
    try:
        return glob_mod.glob(pattern, recursive=True)
    except Exception:
        return []


def investigate_repo(repo_path):
    """Scan a repo path and return structured findings."""
    findings = {'repo_path': os.path.abspath(repo_path), 'exists': os.path.isdir(repo_path), 'findings': {}}

    if not findings['exists']:
        return findings

    root = os.path.abspath(repo_path)

    # README
    for name in ('README.md', 'README', 'README.txt'):
        p = os.path.join(root, name)
        if os.path.isfile(p):
            findings['findings']['readme'] = {'path': p, 'size': os.path.getsize(p)}
            break

    # Root manifests
    for name in ('package.json', 'pubspec.yaml', 'Cargo.toml', 'CMakeLists.txt', 'go.mod', 'Gemfile', 'pyproject.toml', 'setup.py', 'composer.json'):
        p = os.path.join(root, name)
        if os.path.isfile(p):
            content = read_file(p)
            if content:
                findings['findings'][name] = {'path': p}
                if name == 'package.json':
                    try:
                        parsed = json.loads(content)
                        findings['findings']['package_scripts'] = list(parsed.get('scripts', {}).keys())
                        findings['findings']['package_deps'] = list(parsed.get('dependencies', {}).keys())
                        findings['findings']['package_devdeps'] = list(parsed.get('devDependencies', {}).keys())
                    except json.JSONDecodeError:
                        pass
                elif name == 'pubspec.yaml':
                    tasks_match = re.findall(r'^\s+(\w[\w-]+):\s+(.+)$', content, re.MULTILINE)
                    if tasks_match:
                        findings['findings']['pubspec_scripts'] = [t[0] for t in tasks_match]

    # Lint / typecheck config
    for pattern in ('analysis_options.yaml', '.eslintrc*', '.prettierrc*', 'tsconfig.json', 'rustfmt.toml', '.rubocop.yml', '.php_cs*', '.pylintrc', 'ruff.toml', '.flake8'):
        matches = safe_glob(os.path.join(root, pattern))
        for m in matches:
            findings['findings'].setdefault('lint_configs', []).append(os.path.relpath(m, root))

    # CI / task runner
    for pattern in ('.github/workflows/*.yml', '.github/workflows/*.yaml', '.gitlab-ci.yml', 'Jenkinsfile', '.circleci/config.yml', 'Makefile', 'justfile', 'Taskfile*', '.pre-commit-config.yaml'):
        matches = safe_glob(os.path.join(root, pattern))
        for m in matches:
            findings['findings'].setdefault('ci_files', []).append(os.path.relpath(m, root))

    # Existing instruction files
    for name in ('AGENTS.md', 'CLAUDE.md', '.cursorrules', '.github/copilot-instructions.md'):
        p = os.path.join(root, name)
        if os.path.isfile(p):
            findings['findings'].setdefault('instruction_files', []).append(name)
            findings['findings'][f'existing_{name}'] = {'size': os.path.getsize(p)}

    # OpenCode config
    for name in ('opencode.json', 'opencode.jsonc'):
        p = os.path.join(root, name)
        if os.path.isfile(p):
            findings['findings']['opencode_config'] = name

    # Docker / compose
    for name in ('docker-compose.yml', 'docker-compose.yaml', 'Dockerfile', 'Dockerfile.*'):
        matches = safe_glob(os.path.join(root, name))
        for m in matches:
            findings['findings'].setdefault('docker_files', []).append(os.path.relpath(m, root))

    # Lockfiles
    for name in ('package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Gemfile.lock', 'Cargo.lock', 'poetry.lock', 'pubspec.lock', 'composer.lock', 'go.sum'):
        p = os.path.join(root, name)
        if os.path.isfile(p):
            findings['findings'].setdefault('lockfiles', []).append(name)

    # Test configs
    for pattern in ('jest.config*', 'vitest.config*', '.mocharc*', 'karma.conf*', 'pytest.ini', 'setup.cfg', 'phpunit.xml*', '*.test.js', '*.test.ts', '*.spec.js', 'tests/', 'test/', '__tests__/'):
        pass
    test_dirs = []
    for d in ('tests', 'test', '__tests__', 'spec'):
        p = os.path.join(root, d)
        if os.path.isdir(p):
            test_dirs.append(d)
    if test_dirs:
        findings['findings']['test_dirs'] = test_dirs

    # .env / env configs
    for name in ('.env', '.env.example', '.env.sample', '.env.local'):
        p = os.path.join(root, name)
        if os.path.isfile(p):
            findings['findings'].setdefault('env_files', []).append(name)

    # .gitignore
    p = os.path.join(root, '.gitignore')
    if os.path.isfile(p):
        findings['findings']['has_gitignore'] = True

    # Detect languages/frameworks from files present
    languages = []
    frameworks = []
    if any(os.path.isfile(os.path.join(root, f)) for f in ('package.json', 'package-lock.json')):
        languages.append('JavaScript/Node.js')
        if os.path.isfile(os.path.join(root, 'tsconfig.json')):
            languages.append('TypeScript')
    if os.path.isfile(os.path.join(root, 'pubspec.yaml')):
        languages.append('Dart/Flutter')
        frameworks.append('Flutter')
    if os.path.isfile(os.path.join(root, 'Cargo.toml')):
        languages.append('Rust')
    if os.path.isfile(os.path.join(root, 'pyproject.toml')) or os.path.isfile(os.path.join(root, 'setup.py')):
        languages.append('Python')
    if os.path.isfile(os.path.join(root, 'go.mod')):
        languages.append('Go')
    if any(os.path.isfile(os.path.join(root, f)) for f in ('Gemfile', 'Gemfile.lock')):
        languages.append('Ruby')
    if any(os.path.isfile(os.path.join(root, f)) for f in ('CMakeLists.txt', '*.sln')):
        languages.append('C/C++')
    if os.path.isfile(os.path.join(root, 'composer.json')):
        languages.append('PHP')

    # Detect infra files
    if any(os.path.isfile(os.path.join(root, f)) for f in ('Dockerfile', 'docker-compose.yml')):
        frameworks.append('Docker')
    if os.path.isdir(os.path.join(root, 'terraform')) or any(os.path.isfile(os.path.join(root, f)) for f in ('main.tf', '*.tf')):
        frameworks.append('Terraform')
    if os.path.isdir(os.path.join(root, 'kubernetes')) or safe_glob(os.path.join(root, '*.yaml')):
        if any('k8s' in y.lower() or 'deployment' in y.lower() for y in os.listdir(root)):
            frameworks.append('Kubernetes')

    if languages:
        findings['findings']['languages'] = languages
    if frameworks:
        findings['findings']['frameworks'] = frameworks

    # Top-level subdirectory structure
    try:
        dirs = sorted([d for d in os.listdir(root) if os.path.isdir(os.path.join(root, d)) and not d.startswith('.')])
        findings['findings']['top_level_dirs'] = dirs
    except OSError:
        pass

    return findings


def generate_agents_md(findings, output_path, existing_content=None):
    """Convert findings to AGENTS.md content."""
    lines = []
    f = findings.get('findings', {})
    repo_path = findings.get('repo_path', '')

    lines.append(f'# {os.path.basename(repo_path) or "Project"} — Agent Guide')
    lines.append('')

    # Languages and frameworks
    langs = f.get('languages', [])
    frameworks = f.get('frameworks', [])
    if langs or frameworks:
        lines.append('## Stack')
        lines.append('')
        for lang in langs:
            lines.append(f'- **{lang}**')
        for fw in frameworks:
            lines.append(f'- **{fw}**')
        lines.append('')

    # Commands from package.json
    scripts = f.get('package_scripts', [])
    if scripts:
        lines.append('## Available Commands')
        lines.append('')
        lines.append('| Command | Action |')
        lines.append('|---------|--------|')
        for s in scripts:
            lines.append(f'| `npm run {s}` | See `package.json` |')
        lines.append('')

    # Test dirs
    test_dirs = f.get('test_dirs', [])
    if test_dirs:
        lines.append('## Test Directories')
        lines.append('')
        for d in test_dirs:
            lines.append(f'- `{d}/`')
        lines.append('')

    # Infra
    docker = f.get('docker_files', [])
    if docker:
        lines.append('## Infrastructure')
        lines.append('')
        for d in docker:
            lines.append(f'- `{d}`')
        lines.append('')

    # Lint configs
    lints = f.get('lint_configs', [])
    if lints:
        lines.append('## Lint / Typecheck Config')
        lines.append('')
        for l in lints:
            lines.append(f'- `{l}`')
        lines.append('')

    # CI
    ci = f.get('ci_files', [])
    if ci:
        lines.append('## CI')
        lines.append('')
        for c in ci:
            lines.append(f'- `{c}`')
        lines.append('')

    # Existing instruction files
    instr = f.get('instruction_files', [])
    if instr:
        lines.append('## Existing Agent Instructions')
        lines.append('')
        for i in instr:
            lines.append(f'- `{i}`')
        lines.append('')

    # Top-level structure
    dirs = f.get('top_level_dirs', [])
    if dirs:
        lines.append('## Top-Level Directories')
        lines.append('')
        for d in dirs:
            lines.append(f'- `{d}/`')
        lines.append('')

    content = '\n'.join(lines)

    # If existing content, try to reconcile
    if existing_content:
        combined = f'{existing_content.rstrip()}\n\n---\n\n# Auto-detected additions\n\n{content}'
        content = combined

    try:
        with open(output_path, 'w', encoding='utf-8') as out:
            out.write(content)
        print(f'Success! AGENTS.md written to: {output_path}')
    except OSError as e:
        print(f'Error writing to {output_path}: {e}', file=sys.stderr)
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description='Repository Investigator — generates AGENTS.md from repo scan')
    subparsers = parser.add_subparsers(dest='command', required=True)

    # --- investigate ---
    p_inv = subparsers.add_parser('investigate', help='Scan a repository and output findings as JSON')
    p_inv.add_argument('path', help='Path to the repository')
    p_inv.add_argument('--output', required=True, help='Output JSON file path')

    # --- generate ---
    p_gen = subparsers.add_parser('generate', help='Generate AGENTS.md from a findings JSON file')
    p_gen.add_argument('findings', help='Path to findings JSON file (from investigate)')
    p_gen.add_argument('--output', required=True, help='Output AGENTS.md file path')
    p_gen.add_argument('--merge', help='Path to existing AGENTS.md to merge with', default=None)

    # --- run ---
    p_run = subparsers.add_parser('run', help='Investigate and generate in one step')
    p_run.add_argument('path', help='Path to the repository')
    p_run.add_argument('--output', required=True, help='Output AGENTS.md file path')

    args = parser.parse_args()

    if args.command == 'investigate':
        findings = investigate_repo(args.path)
        try:
            with open(args.output, 'w', encoding='utf-8') as f:
                json.dump(findings, f, indent=2)
            print(f'Success! Findings written to: {args.output}')
        except OSError as e:
            print(f'Error writing to {args.output}: {e}', file=sys.stderr)
            sys.exit(1)

    elif args.command == 'generate':
        try:
            with open(args.findings, 'r', encoding='utf-8') as f:
                findings = json.load(f)
        except (OSError, json.JSONDecodeError) as e:
            print(f'Error reading findings file {args.findings}: {e}', file=sys.stderr)
            sys.exit(1)
        existing = read_file(args.merge) if args.merge else None
        generate_agents_md(findings, args.output, existing_content=existing)

    elif args.command == 'run':
        findings = investigate_repo(args.path)
        existing = None
        agents_path = os.path.join(os.path.abspath(args.path), 'AGENTS.md')
        if os.path.isfile(agents_path):
            existing = read_file(agents_path)
        generate_agents_md(findings, args.output, existing_content=existing)


if __name__ == '__main__':
    main()
