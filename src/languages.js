'use strict';
/**
 * Auto-detection of language server / analyzer references from project file types.
 * Pure local filesystem scan (no downloads, no external LSP spawned). Used by
 * Marina to keep `config.languageServers` synchronized with the active project.
 */
const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', '.vscode', 'coverage',
  '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.serena', '.marina', 'target', 'bin', 'obj', '.terraform', '.gradle', '.tox', '.cache',
]);

const EXT_LANGUAGE = {
  '.dart': 'dart',
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.js': 'typescript', '.jsx': 'typescript', '.mjs': 'typescript', '.cjs': 'typescript',
  '.json': 'json', '.jsonc': 'json',
  '.yml': 'yaml', '.yaml': 'yaml',
  '.md': 'markdown', '.mdx': 'markdown',
  '.html': 'html', '.htm': 'html', '.vue': 'html', '.svelte': 'html',
  '.sh': 'bash', '.bash': 'bash', '.zsh': 'bash',
  '.py': 'python',
  '.ps1': 'powershell', '.psm1': 'powershell', '.psd1': 'powershell',
  '.sql': 'sql',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.kt': 'kotlin', '.kts': 'kotlin',
  '.rb': 'ruby',
  '.php': 'php',
  '.cs': 'csharp',
  '.c': 'c', '.h': 'c',
  '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp',
  '.swift': 'swift',
  '.scala': 'scala',
  '.lua': 'lua',
  '.ex': 'elixir', '.exs': 'elixir',
  '.clj': 'clojure', '.cljs': 'clojure', '.cljc': 'clojure',
  '.zig': 'zig',
  '.tf': 'terraform', '.tfvars': 'terraform',
  '.graphql': 'graphql', '.gql': 'graphql',
};

function languageForFile(name) {
  const lower = String(name || '').toLowerCase();
  if (lower === 'dockerfile') return 'dockerfile';
  if (lower === 'makefile') return 'makefile';
  return EXT_LANGUAGE[path.extname(lower)] || null;
}

/**
 * Scan projectDir (bounded) and return detected language names ordered by file count desc then name.
 * opts: { maxFiles, maxDepth, maxEntries }
 */
function detectProjectLanguages(projectDir, opts = {}) {
  const root = path.resolve(String(projectDir || process.cwd()));
  const maxFiles = Math.min(Math.max(Number(opts.maxFiles) || 4000, 1), 20000);
  const maxDepth = Math.min(Math.max(Number(opts.maxDepth) || 8, 1), 20);
  const maxEntries = Math.min(Math.max(Number(opts.maxEntries) || 20000, 1), 100000);
  const counts = {};
  let filesScanned = 0; let entriesRead = 0;
  function walk(dir, depth) {
    if (filesScanned >= maxFiles || entriesRead >= maxEntries || depth > maxDepth) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of ents) {
      if (filesScanned >= maxFiles || entriesRead >= maxEntries) return;
      entriesRead += 1;
      if (ent.name === '.' || ent.name === '..') continue;
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full, depth + 1); continue; }
      if (!ent.isFile()) continue;
      let st; try { st = fs.statSync(full); } catch (_) { continue; }
      if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
      filesScanned += 1;
      const lang = languageForFile(ent.name);
      if (lang) counts[lang] = (counts[lang] || 0) + 1;
    }
  }
  walk(root, 0);
  const languages = Object.keys(counts).sort((a, b) => (counts[b] - counts[a]) || a.localeCompare(b));
  return { projectDir: root, languages, counts, filesScanned, entriesRead };
}

module.exports = { detectProjectLanguages, languageForFile, EXT_LANGUAGE, SKIP_DIRS };
