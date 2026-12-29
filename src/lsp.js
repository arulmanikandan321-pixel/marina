'use strict';
/**
 * Marina clean-room LSP orchestration (MIT, zero dependencies).
 *
 * - Lazily starts installed language servers over stdio (JSON-RPC 2.0 + Content-Length framing)
 * - Exposes read-only queries: status, diagnostics, definition, references, hover,
 *   document symbols and workspace symbols
 * - Never applies workspace edits and never downloads language servers
 * - Gracefully reports unavailable servers with install hints
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { fileURLToPath, pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const { EXTRA_RECIPES } = require('./lspCatalogExtra');
const PKG_VERSION = require('../package.json').version;
const { getManualGuide, buildInstallGuide, annotateGuide } = require('./lspManualGuides');
const { RELEASE_SPECS } = require('./lspReleases');
const { settingsForRecipe } = require('./lspSettings');
const os = require('node:os');
const { writeFileAtomicSync } = require('./atomicWrite');

const LSP_INSTALL_PROVIDERS = ['npm', 'go', 'rustup', 'pip', 'gem', 'cargo', 'dotnet', 'composer', 'release'];

const IS_WIN = process.platform === 'win32';
const MAX_BUFFER = 24 * 1024 * 1024;
const MAX_MESSAGE = 16 * 1024 * 1024;
const MAX_RESULTS = 200;
const MAX_OPEN_DOCS = 200;
const MAX_DIAG_URIS = 200;
const MAX_DIAG_PER_URI = 2000;
const MAX_OPEN_FILE_BYTES = 2 * 1024 * 1024;
const MAX_EDIT_FILE_BYTES = 4 * 1024 * 1024;

const RECIPES = [
  {
    id: 'typescript', name: 'TypeScript / JavaScript',
    languages: ['typescript', 'javascript', 'typescriptreact', 'javascriptreact'],
    extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
    command: 'typescript-language-server', args: ['--stdio'],
    installHint: 'npm install -g typescript-language-server typescript',
  },
  {
    id: 'python', name: 'Python',
    languages: ['python'],
    extensions: ['.py', '.pyi'],
    command: 'pyright-langserver', args: ['--stdio'],
    installHint: 'npm install -g pyright',
  },
  {
    id: 'go', name: 'Go',
    languages: ['go'],
    extensions: ['.go'],
    command: 'gopls', args: ['serve'],
    installHint: 'go install golang.org/x/tools/gopls@latest',
  },
  {
    id: 'dart', name: 'Dart / Flutter',
    languages: ['dart'],
    extensions: ['.dart'],
    command: 'dart', args: ['language-server', '--protocol=lsp'],
    installHint: 'Install the Dart/Flutter SDK (dart language-server --protocol=lsp)',
  },
  {
    id: 'bash', name: 'Bash / Shell',
    languages: ['bash', 'shellscript'],
    extensions: ['.sh', '.bash', '.zsh'],
    command: 'bash-language-server', args: ['start'],
    installHint: 'npm install -g bash-language-server',
  },
  {
    id: 'terraform', name: 'Terraform',
    languages: ['terraform'],
    extensions: ['.tf', '.tfvars'],
    command: 'terraform-ls', args: ['serve'],
    installHint: 'Install terraform-ls from HashiCorp releases',
  },
  {
    id: 'yaml', name: 'YAML',
    languages: ['yaml'],
    extensions: ['.yml', '.yaml'],
    command: 'yaml-language-server', args: ['--stdio'],
    installHint: 'npm install -g yaml-language-server',
  },
  {
    id: 'json', name: 'JSON',
    languages: ['json', 'jsonc'],
    extensions: ['.json', '.jsonc'],
    command: 'vscode-json-language-server', args: ['--stdio'],
    installHint: 'npm install -g vscode-langservers-extracted',
  },
  {
    id: 'css', name: 'CSS / SCSS / Less',
    languages: ['css', 'scss', 'less'],
    extensions: ['.css', '.scss', '.less'],
    command: 'vscode-css-language-server', args: ['--stdio'],
    installHint: 'npm install -g vscode-langservers-extracted',
  },
  {
    id: 'html', name: 'HTML',
    languages: ['html'],
    extensions: ['.html', '.htm'],
    command: 'vscode-html-language-server', args: ['--stdio'],
    installHint: 'npm install -g vscode-langservers-extracted',
  },
  {
    id: 'c', name: 'C / C++ (clangd)',
    languages: ['c', 'cpp', 'objective-c', 'objective-cpp'],
    extensions: ['.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh'],
    command: 'clangd', args: [],
    installHint: 'Install clangd (LLVM) and ensure clangd is on PATH',
  },
  {
    id: 'rust', name: 'Rust',
    languages: ['rust'],
    extensions: ['.rs'],
    command: 'rust-analyzer', args: [],
    installHint: 'rustup component add rust-analyzer',
  },
  {
    id: 'kotlin', name: 'Kotlin',
    languages: ['kotlin'],
    extensions: ['.kt', '.kts'],
    command: 'kotlin-language-server', args: [],
    installHint: 'Install kotlin-language-server and ensure it is on PATH',
  },
  {
    id: 'swift', name: 'Swift',
    languages: ['swift'],
    extensions: ['.swift'],
    command: 'sourcekit-lsp', args: [],
    installHint: 'Install a Swift toolchain with sourcekit-lsp (limited on Windows)',
  },
  {
    id: 'dockerfile', name: 'Dockerfile',
    languages: ['dockerfile'],
    extensions: [],
    fileNames: ['Dockerfile', 'Containerfile'],
    command: 'docker-langserver', args: ['--stdio'],
    installHint: 'npm install -g dockerfile-language-server-nodejs',
  },
];

for (const extra of EXTRA_RECIPES) {
  if (!RECIPES.some((r) => r.id === extra.id)) RECIPES.push(extra);
}

const INSTALL_SPECS = {
  typescript: { kind: 'npm', packages: ['typescript-language-server@6.0.0', 'typescript@5.9.3'], bins: ['typescript-language-server'] },
  python: { kind: 'npm', packages: ['pyright@1.1.414'], bins: ['pyright-langserver'] },
  go: { kind: 'go', package: 'golang.org/x/tools/gopls@latest', bins: ['gopls'] },
  dart: { kind: 'manual', hint: 'Install Flutter/Dart SDK (dart language-server --protocol=lsp)' },
  bash: { kind: 'npm', packages: ['bash-language-server@5.6.0'], bins: ['bash-language-server'] },
  terraform: { kind: 'manual', hint: 'Install terraform-ls (HashiCorp release) and put it on PATH' },
  yaml: { kind: 'npm', packages: ['yaml-language-server@2.0.0'], bins: ['yaml-language-server'] },
  json: { kind: 'npm', packages: ['vscode-langservers-extracted@4.10.0'], bins: ['vscode-json-language-server'] },
  css: { kind: 'npm', packages: ['vscode-langservers-extracted@4.10.0'], bins: ['vscode-css-language-server'] },
  html: { kind: 'npm', packages: ['vscode-langservers-extracted@4.10.0'], bins: ['vscode-html-language-server'] },
  c: { kind: 'manual', hint: 'Install clangd (LLVM) and put it on PATH' },
  rust: { kind: 'rustup', args: ['component', 'add', 'rust-analyzer'], bins: ['rust-analyzer'] },
  kotlin: { kind: 'manual', hint: 'Install kotlin-language-server and put it on PATH' },
  swift: { kind: 'manual', hint: 'Install a Swift toolchain with sourcekit-lsp' },
  dockerfile: { kind: 'npm', packages: ['dockerfile-language-server-nodejs@0.15.0'], bins: ['docker-langserver'] },
};
for (const r of RECIPES) if (INSTALL_SPECS[r.id]) r.install = { ...INSTALL_SPECS[r.id] };

// Provider upgrades: turn previously-manual recipes into managed installs using
// release assets or extra package managers (npm/pip/cargo/composer).
const CATALOG_UPGRADES = {
  php: { install: { kind: 'composer', package: 'phpactor/phpactor', packages: ['phpactor/phpactor'], bins: ['phpactor'], requires: ['php', 'composer'], hint: 'Composer install into $MARINA_HOME/lsp-servers/composer (requires php + composer)' }, installHint: 'composer global require phpactor/phpactor (Marina installs into managed COMPOSER_HOME)' },
  perl: { install: { kind: 'npm', packages: ['perlnavigator-server@0.8.20'], bins: ['perlnavigator'], hint: 'npm install perlnavigator-server' }, installHint: 'npm install -g perlnavigator-server' },
  solidity: { install: { kind: 'npm', packages: ['@nomicfoundation/solidity-language-server@0.9.3'], bins: ['nomicfoundation-solidity-language-server'], hint: 'npm install @nomicfoundation/solidity-language-server (launcher wrapper created as solidity-language-server)' }, installHint: 'npm install -g @nomicfoundation/solidity-language-server' },
  graphql: { install: { kind: 'npm', packages: ['graphql-language-service-cli@5.0.0'], bins: ['graphql-lsp'], hint: 'npm install graphql-language-service-cli' }, installHint: 'npm install -g graphql-language-service-cli' },
  angular: { install: { kind: 'npm', packages: ['@angular/language-server@22.3.4'], bins: ['ngserver'], hint: 'npm install @angular/language-server' }, installHint: 'npm install -g @angular/language-server' },
  jinja: { install: { kind: 'pip', packages: ['jinja-lsp'], bins: ['jinja-lsp'], hint: 'pip install --prefix into managed py dir' }, installHint: 'pip install jinja-lsp' },
  vhdl: { install: { kind: 'cargo', packages: ['vhdl_ls'], bins: ['vhdl_ls'], hint: 'cargo install vhdl_ls' }, installHint: 'cargo install vhdl_ls' },
  vbnet: { command: 'OmniSharp', args: ['-lsp'], installHint: 'Download OmniSharp (omnisharp-roslyn) release or put OmniSharp on PATH' },
};
for (const r of RECIPES) {
  const up = CATALOG_UPGRADES[r.id];
  if (up) { if (up.command) r.command = up.command; if (up.args) r.args = up.args; if (up.install) r.install = { ...up.install }; if (up.installHint) r.installHint = up.installHint; }
  if (Object.prototype.hasOwnProperty.call(RELEASE_SPECS, r.id)) {
    const spec = RELEASE_SPECS[r.id];
    r.install = {
      kind: 'release',
      spec: spec.idAlias || r.id,
      version: spec.version || null,
      bin: spec.bin || null,
      requires: Array.isArray(spec.requires) ? [...spec.requires] : [],
      bins: spec.bin ? [spec.bin] : [],
      hint: r.installHint || 'Download official release asset into $MARINA_HOME/lsp-servers',
    };
  }
}

const FILE_MAP = new Map([
  ['.ts', { language: 'typescript', languageId: 'typescript', recipe: 'typescript' }],
  ['.mts', { language: 'typescript', languageId: 'typescript', recipe: 'typescript' }],
  ['.cts', { language: 'typescript', languageId: 'typescript', recipe: 'typescript' }],
  ['.tsx', { language: 'typescript', languageId: 'typescriptreact', recipe: 'typescript' }],
  ['.js', { language: 'javascript', languageId: 'javascript', recipe: 'typescript' }],
  ['.mjs', { language: 'javascript', languageId: 'javascript', recipe: 'typescript' }],
  ['.cjs', { language: 'javascript', languageId: 'javascript', recipe: 'typescript' }],
  ['.jsx', { language: 'javascript', languageId: 'javascriptreact', recipe: 'typescript' }],
  ['.py', { language: 'python', languageId: 'python', recipe: 'python' }],
  ['.pyi', { language: 'python', languageId: 'python', recipe: 'python' }],
  ['.go', { language: 'go', languageId: 'go', recipe: 'go' }],
  ['.dart', { language: 'dart', languageId: 'dart', recipe: 'dart' }],
  ['.sh', { language: 'bash', languageId: 'shellscript', recipe: 'bash' }],
  ['.bash', { language: 'bash', languageId: 'shellscript', recipe: 'bash' }],
  ['.zsh', { language: 'bash', languageId: 'shellscript', recipe: 'bash' }],
  ['.tf', { language: 'terraform', languageId: 'terraform', recipe: 'terraform' }],
  ['.tfvars', { language: 'terraform', languageId: 'terraform', recipe: 'terraform' }],
  ['.yml', { language: 'yaml', languageId: 'yaml', recipe: 'yaml' }],
  ['.yaml', { language: 'yaml', languageId: 'yaml', recipe: 'yaml' }],
  ['.json', { language: 'json', languageId: 'json', recipe: 'json' }],
  ['.jsonc', { language: 'json', languageId: 'jsonc', recipe: 'json' }],
  ['.css', { language: 'css', languageId: 'css', recipe: 'css' }],
  ['.scss', { language: 'scss', languageId: 'scss', recipe: 'css' }],
  ['.less', { language: 'less', languageId: 'less', recipe: 'css' }],
  ['.html', { language: 'html', languageId: 'html', recipe: 'html' }],
  ['.htm', { language: 'html', languageId: 'html', recipe: 'html' }],
  ['.c', { language: 'c', languageId: 'c', recipe: 'c' }],
  ['.h', { language: 'c', languageId: 'c', recipe: 'c' }],
  ['.cc', { language: 'cpp', languageId: 'cpp', recipe: 'c' }],
  ['.cpp', { language: 'cpp', languageId: 'cpp', recipe: 'c' }],
  ['.cxx', { language: 'cpp', languageId: 'cpp', recipe: 'c' }],
  ['.hpp', { language: 'cpp', languageId: 'cpp', recipe: 'c' }],
  ['.hh', { language: 'cpp', languageId: 'cpp', recipe: 'c' }],
  ['.rs', { language: 'rust', languageId: 'rust', recipe: 'rust' }],
  ['.kt', { language: 'kotlin', languageId: 'kotlin', recipe: 'kotlin' }],
  ['.kts', { language: 'kotlin', languageId: 'kotlin', recipe: 'kotlin' }],
  ['.swift', { language: 'swift', languageId: 'swift', recipe: 'swift' }],
]);
const FILE_NAME_MAP = new Map([
  ['Dockerfile', { language: 'dockerfile', languageId: 'dockerfile', recipe: 'dockerfile' }],
  ['Containerfile', { language: 'dockerfile', languageId: 'dockerfile', recipe: 'dockerfile' }],
]);
const COMPOUND_SUFFIX_MAP = [];
for (const r of EXTRA_RECIPES) {
  for (const rawExt of (r.extensions || [])) {
    const ext = String(rawExt || '').toLowerCase();
    if (!ext) continue;
    if (ext.split('.').length > 2) {
      COMPOUND_SUFFIX_MAP.push({ ext, info: { language: r.languages[0], languageId: r.languageIds && r.languageIds[ext] ? r.languageIds[ext] : r.languages[0], recipe: r.id } });
    } else if (!FILE_MAP.has(ext)) {
      FILE_MAP.set(ext, { language: r.languages[0], languageId: r.languages[0], recipe: r.id });
    }
  }
}
COMPOUND_SUFFIX_MAP.sort((a, b) => b.ext.length - a.ext.length);
const LANGUAGE_TO_RECIPE = new Map();
for (const r of RECIPES) for (const lang of r.languages) if (!LANGUAGE_TO_RECIPE.has(lang)) LANGUAGE_TO_RECIPE.set(lang, r.id);

function languageForFile(filePath) {
  const base = path.basename(String(filePath || ''));
  if (FILE_NAME_MAP.has(base)) return { ...FILE_NAME_MAP.get(base) };
  const lower = base.toLowerCase();
  for (const entry of COMPOUND_SUFFIX_MAP) {
    if (lower.endsWith(entry.ext)) return { ...entry.info };
  }
  const ext = path.extname(base).toLowerCase();
  const hit = FILE_MAP.get(ext);
  return hit ? { ...hit } : null;
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch (_) { return false; }
}

function managedLspRoot(env = process.env) {
  const home = (env && env.MARINA_HOME) ? env.MARINA_HOME : path.join(os.homedir(), '.marina');
  return path.resolve(String(home), 'lsp-servers');
}
function managedLspBinDirs(env = process.env) {
  const root = managedLspRoot(env);
  return [
    path.join(root, 'npm', 'node_modules', '.bin'),
    path.join(root, 'bin'),
    path.join(root, 'py', 'bin'),
    path.join(root, 'py', 'Scripts'),
    path.join(root, 'gem', 'bin'),
    path.join(root, 'cargo', 'bin'),
    path.join(root, 'dotnet'),
    path.join(root, 'composer', 'vendor', 'bin'),
  ];
}
function findExecutable(command, opts = {}) {
  const clean = String(command || '').trim();
  if (!clean) return null;
  const baseDir = opts.baseDir || process.cwd();
  const env = opts.env || process.env;
  const suffixes = IS_WIN ? ['.exe', '.cmd', '.bat', ''] : [''];
  const candidates = [];
  const extraDirs = Array.isArray(opts.extraDirs) ? opts.extraDirs : [];
  for (const dir of extraDirs) {
    if (!dir) continue;
    for (const suffix of suffixes) candidates.push(path.join(dir, clean + suffix));
  }
  if (path.isAbsolute(clean) || clean.includes('/') || clean.includes('\\')) {
    candidates.push(path.isAbsolute(clean) ? clean : path.resolve(baseDir, clean));
  } else {
    const pathValue = String(env.PATH || env.Path || '');
    for (const dir of pathValue.split(path.delimiter)) {
      if (!dir) continue;
      for (const suffix of suffixes) candidates.push(path.join(dir, clean + suffix));
    }
  }
  for (const candidate of candidates) if (isFile(candidate)) return candidate;
  return null;
}

function quoteCmdArg(value) {
  const s = String(value);
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function buildSpawnSpec(exe, args) {
  if (IS_WIN && /\.(cmd|bat)$/i.test(exe)) {
    for (const v of [exe, ...(args || [])]) {
      const s = String(v == null ? '' : v);
      if (/[\r\n\0%!]/.test(s)) throw new Error('refusing cmd/bat shim with unsafe characters (% ! newline NUL): ' + exe);
    }
    const comspec = process.env.ComSpec || 'cmd.exe';
    const line = 'call ' + quoteCmdArg(exe) + (args && args.length ? ' ' + args.map(quoteCmdArg).join(' ') : '');
    return { file: comspec, args: ['/d', '/s', '/c', line], verbatim: true };
  }
  return { file: exe, args: args || [], verbatim: false };
}

function killProcessTree(pid) {
  if (!pid) return;
  if (IS_WIN) {
    try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 4000, windowsHide: true, stdio: 'ignore' }); } catch (_) { /* ignore */ }
    return;
  }
  try { process.kill(pid, 'SIGTERM'); } catch (_) { /* ignore */ }
  const t = setTimeout(() => { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ignore */ } }, 800);
  if (typeof t.unref === 'function') t.unref();
}

function fileToUri(filePath) {
  return pathToFileURL(path.resolve(filePath)).toString();
}
function uriToFile(uri) {
  try {
    const s = String(uri || '');
    if (!s.startsWith('file:')) return s;
    return fileURLToPath(s);
  } catch (_) { return String(uri || ''); }
}
function uriKey(uri) {
  const raw = String(uri || '');
  if (!raw.startsWith('file:')) return raw;
  try {
    const p = fileURLToPath(raw);
    const resolved = path.resolve(p);
    return IS_WIN ? resolved.toLowerCase() : resolved;
  } catch (_) { return raw; }
}
function relPathOf(filePath, projectDir) {
  try {
    const rel = path.relative(projectDir, filePath);
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) ? rel.split(path.sep).join('/') : filePath;
  } catch (_) { return filePath; }
}
const SYMBOL_KINDS = { 1:'File',2:'Module',3:'Namespace',4:'Package',5:'Class',6:'Method',7:'Property',8:'Field',9:'Constructor',10:'Enum',11:'Interface',12:'Function',13:'Variable',14:'Constant',15:'String',16:'Number',17:'Boolean',18:'Array',19:'Object',20:'Key',21:'Null',22:'EnumMember',23:'Struct',24:'Event',25:'Operator',26:'TypeParameter' };
function kindName(kind) { return SYMBOL_KINDS[Number(kind)] || String(kind == null ? '' : kind); }
function isUnderRoot(realFile, roots, onWin) {
  const target = onWin ? realFile.toLowerCase() : realFile;
  return roots.some((root) => {
    const r = onWin ? root.toLowerCase() : root;
    return target === r || target.startsWith(r + path.sep);
  });
}
function safeRealpath(p) {
  const abs = path.resolve(p);
  const suffix = [];
  let cur = abs;
  for (;;) {
    try {
      const real = fs.realpathSync(cur);
      return suffix.length ? path.join(real, ...suffix) : real;
    } catch (err) {
      if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) throw err;
      let lst = null; try { lst = fs.lstatSync(cur); } catch (_) { lst = null; }
      if (lst && lst.isSymbolicLink()) throw new Error('cannot resolve symlink path safely: ' + abs);
      if (lst && !suffix.length) return path.resolve(abs);
      const parent = path.dirname(cur);
      if (parent === cur) throw err;
      suffix.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

function currentLspOs() {
  return process.platform === 'win32' ? 'windows' : (process.platform === 'darwin' ? 'macos' : 'linux');
}

function recipeOverrides(cfg) {
  const servers = (cfg && cfg.servers && typeof cfg.servers === 'object' && !Array.isArray(cfg.servers)) ? cfg.servers : {};
  const out = [];
  const known = new Set(RECIPES.map((r) => r.id));
  for (const base of RECIPES) {
    const ov = (servers[base.id] && typeof servers[base.id] === 'object') ? servers[base.id] : {};
    out.push({
      ...base,
      ...ov,
      id: base.id,
      languages: Array.isArray(ov.languages) ? ov.languages : base.languages,
      extensions: Array.isArray(ov.extensions) ? ov.extensions : (base.extensions || []),
      fileNames: Array.isArray(ov.fileNames) ? ov.fileNames : (base.fileNames || []),
      args: Array.isArray(ov.args) ? ov.args : base.args,
      command: ov.command || base.command,
      enabled: ov.enabled !== false,
    });
  }
  const splitSettings = (entry, id) => {
    const def = settingsForRecipe(id);
    if (!Object.prototype.hasOwnProperty.call(entry, 'settings') || entry.settings == null) entry.settings = def.settings;
    if (!Object.prototype.hasOwnProperty.call(entry, 'initOptions') || entry.initOptions == null) entry.initOptions = def.initOptions;
    return entry;
  };
  for (const entry of out) splitSettings(entry, entry.id);
  for (const [id, ov] of Object.entries(servers)) {
    if (known.has(id) || !ov || typeof ov !== 'object' || Array.isArray(ov)) continue;
    out.push(splitSettings({
      id,
      name: ov.name || id,
      languages: Array.isArray(ov.languages) ? ov.languages : [],
      extensions: Array.isArray(ov.extensions) ? ov.extensions : [],
      fileNames: Array.isArray(ov.fileNames) ? ov.fileNames : [],
      command: ov.command || '',
      args: Array.isArray(ov.args) ? ov.args : [],
      installHint: ov.installHint || '',
      initOptions: ov.initOptions,
      settings: ov.settings,
      enabled: ov.enabled !== false,
    }, id));
  }
  return out;
}

function findTsserver(cfg, resolvedCommand, projectDir, env) {
  const explicit = (cfg && cfg.initOptions && cfg.initOptions.tsserver && cfg.initOptions.tsserver.path) || env.TSSERVER_PATH || env.TYPESCRIPT_TSSERVER_PATH;
  if (explicit && isFile(explicit)) return path.resolve(String(explicit));
  const candidates = [];
  if (resolvedCommand) {
    const dir = path.dirname(resolvedCommand);
    candidates.push(path.join(dir, 'node_modules', 'typescript', 'lib', 'tsserver.js'));
    candidates.push(path.resolve(dir, '..', 'typescript', 'lib', 'tsserver.js'));
  }
  candidates.push(path.join(projectDir || process.cwd(), 'node_modules', 'typescript', 'lib', 'tsserver.js'));
  const local = env.LOCALAPPDATA || '';
  if (local) {
    candidates.push(path.join(local, 'Programs', 'Antigravity IDE', 'resources', 'app', 'extensions', 'node_modules', 'typescript', 'lib', 'tsserver.js'));
    candidates.push(path.join(local, 'Programs', 'Microsoft VS Code', 'resources', 'app', 'extensions', 'node_modules', 'typescript', 'lib', 'tsserver.js'));
    try {
      for (const ent of fs.readdirSync(path.join(local, 'Programs', 'Microsoft VS Code'), { withFileTypes: true })) {
        if (ent.isDirectory()) candidates.push(path.join(local, 'Programs', 'Microsoft VS Code', ent.name, 'resources', 'app', 'extensions', 'node_modules', 'typescript', 'lib', 'tsserver.js'));
      }
    } catch (_) { /* ignore */ }
  }
  for (const cand of candidates) if (isFile(cand)) return path.resolve(cand);
  return null;
}

function buildRecipes(cfg, env, projectDir) {
  return recipeOverrides(cfg).map((r) => {
    const out = {
      ...r,
      resolvedCommand: r.enabled ? findExecutable(r.command, { env, baseDir: projectDir, extraDirs: managedLspBinDirs(env) }) : null,
    };
    if (out.id === 'typescript' && out.enabled && out.resolvedCommand && !(out.initOptions && out.initOptions.tsserver && out.initOptions.tsserver.path)) {
      const tsserver = findTsserver(cfg, out.resolvedCommand, projectDir, env);
      if (tsserver) out.initOptions = { ...(out.initOptions || {}), tsserver: { ...((out.initOptions && out.initOptions.tsserver) || {}), path: tsserver } };
    }
    return out;
  });
}

function parseHeaderLength(buf) {
  let sep = buf.indexOf('\r\n\r\n');
  let sepLen = 4;
  const lf = buf.indexOf('\n\n');
  if (lf >= 0 && (sep < 0 || lf < sep)) { sep = lf; sepLen = 2; }
  if (sep < 0) return null;
  const header = buf.slice(0, sep).toString('ascii');
  let len = null; let seen = false;
  for (const rawLine of header.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = /^content-length\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    if (seen) return { sep, sepLen, invalid: true, error: 'duplicate Content-Length header' };
    seen = true;
    const v = m[1].trim();
    if (!/^\d+$/.test(v)) return { sep, sepLen, invalid: true, error: 'invalid Content-Length header' };
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 0) return { sep, sepLen, invalid: true, error: 'invalid Content-Length value' };
    if (n > MAX_MESSAGE) return { sep, sepLen, invalid: true, error: 'Content-Length exceeds maximum message size (' + MAX_MESSAGE + ' bytes)' };
    len = n;
  }
  return { sep, sepLen, len };
}

function computeLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}
function posFromOffset(text, starts, offsetRaw) {
  const offset = Math.max(0, Math.min(Number(offsetRaw) || 0, text.length));
  let lo = 0; let hi = starts.length - 1;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
  return { line: lo, character: offset - starts[lo] };
}
/**
 * Minimal ranged edit(s) between two texts: one ranged replacement covering
 * the changed span between the longest common prefix and suffix. Servers that
 * advertise incremental sync (textDocumentSync.change === 2) receive this
 * ranged contentChange instead of a full-document replacement.
 */
function computeTextChanges(oldText, newText) {
  const a = String(oldText == null ? '' : oldText);
  const b = String(newText == null ? '' : newText);
  if (a === b) return [];
  const maxPrefix = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < maxPrefix && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix += 1;
  const maxSuffix = Math.min(a.length - prefix, b.length - prefix);
  let suffix = 0;
  while (suffix < maxSuffix && a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)) suffix += 1;
  const starts = computeLineStarts(a);
  const start = posFromOffset(a, starts, prefix);
  const end = posFromOffset(a, starts, a.length - suffix);
  return [{ range: { start, end }, text: b.slice(prefix, b.length - suffix) }];
}
function range1ToOffsets(text, range) {
  const starts = computeLineStarts(text);
  const off = (p, label) => {
    if (!p || typeof p !== 'object') throw new Error('invalid range ' + label);
    const lineRaw = Number(p.line), charRaw = Number(p.character);
    if (!Number.isInteger(lineRaw) || !Number.isInteger(charRaw) || lineRaw < 1 || charRaw < 1) {
      throw new Error('invalid range ' + label + ' (1-based positive integer line/character required)');
    }
    if (lineRaw > starts.length) throw new Error('range ' + label + ' line out of range');
    const lineStart = starts[lineRaw - 1];
    let lineEnd = lineRaw < starts.length ? starts[lineRaw] - 1 : text.length;
    if (lineRaw < starts.length && lineEnd > lineStart && text[lineEnd - 1] === '\r') lineEnd -= 1;
    const offset = lineStart + charRaw - 1;
    if (offset > lineEnd) throw new Error('range ' + label + ' character out of range');
    return offset;
  };
  return { start: off(range && range.start, 'start'), end: off(range && range.end, 'end') };
}
function offsetsToRange1(text, startOffset, endOffset) {
  const starts = computeLineStarts(text);
  const a = posFromOffset(text, starts, startOffset);
  const b = posFromOffset(text, starts, endOffset);
  return {
    start: { line: a.line + 1, character: a.character + 1 },
    end: { line: b.line + 1, character: b.character + 1 },
  };
}

class JsonRpcConnection {
  constructor(child, handlers) {
    this.child = child;
    this.handlers = handlers || {};
    this.nextId = 1;
    this.pending = new Map();
    this.buf = Buffer.alloc(0);
    this.closed = false;
    child.stdout.on('data', (chunk) => this._onData(chunk));
    child.stderr.on('data', (chunk) => { try { if (this.handlers.onStderr) this.handlers.onStderr(chunk.toString('utf8')); } catch (_) { /* ignore */ } });
    child.on('error', (err) => this._failAll(err));
    child.on('exit', (code, signal) => {
      this.closed = true;
      if (this.handlers.onExit) this.handlers.onExit(code, signal);
      const err = new Error('LSP server exited' + (code != null ? ' (code ' + code + ')' : '') + (signal ? ' signal ' + signal : ''));
      this._failAll(err);
    });
  }

  _send(msg) {
    if (this.closed || !this.child.stdin || this.child.stdin.destroyed) throw new Error('LSP server not running');
    const body = Buffer.from(JSON.stringify(msg), 'utf8');
    const header = Buffer.from('Content-Length: ' + body.length + '\r\n\r\n', 'ascii');
    this.child.stdin.write(Buffer.concat([header, body]));
  }

  request(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      let id;
      try {
        id = this.nextId++;
        this.pending.set(id, { resolve, reject, method });
        this._send({ jsonrpc: '2.0', id, method, params: params === undefined ? null : params });
      } catch (e) {
        if (id != null) this.pending.delete(id);
        reject(e);
        return;
      }
      const ms = Math.max(200, Number(timeoutMs) || 20000);
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error('LSP request timeout after ' + ms + 'ms: ' + method));
      }, ms);
      if (typeof timer.unref === 'function') timer.unref();
      const p = this.pending.get(id);
      if (p) p.timer = timer;
    });
  }

  notify(method, params) {
    this._send({ jsonrpc: '2.0', method, params: params === undefined ? null : params });
  }

  _failAll(err) {
    for (const [id, p] of this.pending.entries()) {
      clearTimeout(p.timer);
      this.pending.delete(id);
      try { p.reject(err); } catch (_) { /* ignore */ }
    }
  }

  _protocolFail(err) {
    if (this.closed) { this._failAll(err); return; }
    this.closed = true;
    this.buf = Buffer.alloc(0);
    this._failAll(err);
    try { if (this.handlers.onProtocolError) this.handlers.onProtocolError(err); } catch (_) { /* ignore */ }
    try { if (this.child && !this.child.killed) this.child.kill(); } catch (_) { /* ignore */ }
  }

  _onData(chunk) {
    if (this.closed) return;
    this.buf = Buffer.concat([this.buf, chunk]);
    if (this.buf.length > MAX_BUFFER) {
      this._protocolFail(new Error('LSP message exceeds buffer limit (' + MAX_BUFFER + ' bytes)'));
      return;
    }
    while (this.buf.length) {
      const h = parseHeaderLength(this.buf);
      if (!h) break;
      if (h.invalid) { this._protocolFail(new Error('LSP protocol error: ' + h.error)); return; }
      if (h.len == null) { this.buf = this.buf.slice(h.sep + h.sepLen); continue; }
      const start = h.sep + h.sepLen;
      if (this.buf.length < start + h.len) break;
      const body = this.buf.slice(start, start + h.len).toString('utf8');
      this.buf = this.buf.slice(start + h.len);
      let msg;
      try { msg = JSON.parse(body); } catch (_) { this._protocolFail(new Error('LSP protocol error: invalid JSON message')); return; }
      this._onMessage(msg);
    }
  }

  _onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id != null && msg.method) {
      // Server -> client request
      let result = null;
      try {
        if (this.handlers.onRequest) result = this.handlers.onRequest(msg.method, msg.params);
      } catch (_) { result = null; }
      Promise.resolve(result).then((value) => {
        try { this._send({ jsonrpc: '2.0', id: msg.id, result: value === undefined ? null : value }); } catch (_) { /* ignore */ }
      }).catch((e) => {
        try { this._send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e && e.message ? e.message : String(e) } }); } catch (_) { /* ignore */ }
      });
      return;
    }
    if (msg.id != null) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || ('LSP error ' + JSON.stringify(msg.error))));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method && this.handlers.onNotification) {
      try { this.handlers.onNotification(msg.method, msg.params); } catch (_) { /* ignore */ }
    }
  }
}

class LspSession {
  constructor(recipe, opts) {
    this.recipe = recipe;
    this.cfg = opts.cfg || {};
    this.projectDir = opts.projectDir;
    this.roots = Array.isArray(opts.roots) && opts.roots.length ? opts.roots.map((r) => path.resolve(String(r))) : [path.resolve(this.projectDir)];
    this.rootUri = fileToUri(this.roots[0]);
    this.rootUris = this.roots.map((r) => fileToUri(r));
    this.syncKind = 'full';
    this.incrementalEdits = 0;
    this.fullSyncs = 0;
    this.createdOpenClose = 0;
    this.createdTimers = new Set();
    this.lastUsedAt = Date.now();
    this.startedAt = Date.now();
    this.inFlight = 0;
    this.sessionTimeout = Number(this.cfg.startupTimeoutMs) || 20000;
    this.requestTimeout = Number(this.cfg.requestTimeoutMs) || 20000;
    this.diagnosticsWaitMs = Math.min(Math.max(Number(this.cfg.diagnosticsWaitMs) || 2500, 200), 15000);
    this.state = 'starting';
    this.lastError = null;
    this.stderr = '';
    this.child = null;
    this.connection = null;
    this.capabilities = {};
    this.serverInfo = null;
    this.openDocs = new Map();
    this.diagnostics = new Map();
    this._diagGeneration = 0;
    this._diagWaiters = new Map();
    this.pullDiagnosticCache = new Map();
    this.semanticTokensCache = new Map();
    this.clientRegistrations = new Map();
    this._starting = null;
  }

  _baseEnv() {
    const custom = { ...(this.cfg.env && typeof this.cfg.env === 'object' ? this.cfg.env : {}) };
    return { ...process.env, ...custom };
  }

  async start() {
    if (this.state === 'ready') return this;
    if (this._starting) return this._starting;
    this._starting = this._start().finally(() => { this._starting = null; });
    return this._starting;
  }

  async _start() {
    const exe = this.recipe.resolvedCommand || findExecutable(this.recipe.command, { env: this._baseEnv(), baseDir: this.projectDir });
    if (!exe) {
      this.state = 'unavailable';
      const msg = 'LSP server unavailable for ' + this.recipe.id + ': `' + this.recipe.command + '` not found' + (this.recipe.installHint ? ' — ' + this.recipe.installHint : '');
      this.lastError = msg;
      throw new Error(msg);
    }
    this.state = 'starting';
    this.lastError = null;
    this.stderr = '';
    const spec = buildSpawnSpec(exe, this.recipe.args || []);
    let child;
    try {
      child = spawn(spec.file, spec.args, {
        cwd: this.projectDir,
        env: this._baseEnv(),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(spec.verbatim ? { windowsVerbatimArguments: true } : {}),
      });
    } catch (e) {
      this.state = 'error';
      this.lastError = e.message;
      throw e;
    }
    this.child = child;
    if (child.stdin) child.stdin.on('error', () => { /* peer gone; writes fail via request timeouts/stopped state */ });
    if (child.stdout) child.stdout.on('error', () => { /* ignore */ });
    const conn = new JsonRpcConnection(child, {
      onStderr: (s) => { this.stderr = (this.stderr + s).slice(-4000); },
      onNotification: (method, params) => this._onNotification(method, params),
      onRequest: (method, params) => this._onServerRequest(method, params),
      onProtocolError: (err) => this._onProtocolError(err),
      onExit: (code, signal) => {
        if (this.state === 'stopping' || this.state === 'stopped') { this.state = 'stopped'; return; }
        this.state = 'error';
        this.lastError = 'LSP server exited' + (code != null ? ' (code ' + code + ')' : '') + (signal ? ' signal ' + signal : '');
      },
    });
    this.connection = conn;
    try {
      const initResult = await conn.request('initialize', {
        processId: process.pid,
        clientInfo: { name: 'marina', version: PKG_VERSION },
        rootUri: this.rootUri,
        rootPath: this.roots[0],
        workspaceFolders: this.roots.map((r) => ({ uri: fileToUri(r), name: path.basename(r) || r })),
        capabilities: {
          workspace: {
            configuration: true,
            workspaceFolders: true,
            didChangeWatchedFiles: { dynamicRegistration: true },
            symbol: {},
            applyEdit: false,
            workspaceEdit: { documentChanges: true, resourceOperations: ['create', 'rename', 'delete'], failureHandling: 'abort', normalizesLineEndings: false, changeAnnotationSupport: { groupsOnLabel: true } },
            fileOperations: { dynamicRegistration: true, willCreate: true, didCreate: true, willRename: true, didRename: true, willDelete: true, didDelete: true },
          },
          textDocument: {
            synchronization: { dynamicRegistration: false, willSave: false, willSaveWaitUntil: false, didSave: true },
            publishDiagnostics: { relatedInformation: true, versionSupport: true, tagSupport: { valueSet: [1, 2] } },
            diagnostic: { dynamicRegistration: true, relatedDocumentSupport: true },
            definition: { linkSupport: true },
            references: {},
            hover: { contentFormat: ['markdown', 'plaintext'] },
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            workspaceSymbol: {},
            documentHighlight: { dynamicRegistration: false },
            selectionRange: { dynamicRegistration: false },
            colorProvider: { dynamicRegistration: false },
            linkedEditingRange: { dynamicRegistration: false },
            inlineValue: { dynamicRegistration: false },
            moniker: { dynamicRegistration: false },
            rename: { prepareSupport: true },
            formatting: { dynamicRegistration: false },
            codeAction: { dynamicRegistration: false },
            typeHierarchy: { dynamicRegistration: false },
            inlayHint: { dynamicRegistration: false },
            codeLens: { dynamicRegistration: false },
            foldingRange: { dynamicRegistration: false, rangeLimit: 5000, lineFoldingOnly: true },
            documentLink: { dynamicRegistration: false, tooltipSupport: true },
            semanticTokens: {
              dynamicRegistration: false,
              requests: { full: true, range: true },
              tokenTypes: ['namespace', 'type', 'class', 'enum', 'interface', 'struct', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'event', 'function', 'method', 'macro', 'keyword', 'modifier', 'comment', 'string', 'number', 'regexp', 'operator', 'decorator', 'label'],
              tokenModifiers: ['declaration', 'definition', 'readonly', 'static', 'deprecated', 'abstract', 'async', 'modification', 'documentation', 'defaultLibrary'],
              formats: ['relative'],
              overlappingTokenSupport: false,
              multilineTokenSupport: false,
              serverCancelSupport: false,
              augmentsSyntaxTokens: true,
            },
            callHierarchy: { dynamicRegistration: false },
          },
          window: { workDoneProgress: true },
          general: { positionEncodings: ['utf-16'] },
        },
        initializationOptions: this.recipe.initOptions || this.cfg.initOptions || {},
      }, this.sessionTimeout);
      this.capabilities = (initResult && initResult.capabilities) || {};
      this.serverInfo = (initResult && initResult.serverInfo) || null;
      const syncCap = this.capabilities.textDocumentSync;
      const changeKind = (syncCap && typeof syncCap === 'object') ? Number(syncCap.change) : Number(syncCap);
      this.syncKind = (this.cfg.incrementalSync !== false && changeKind === 2) ? 'incremental' : 'full';
      conn.notify('initialized', {});
      this.state = 'ready';
      this.touch();
      return this;
    } catch (e) {
      this.state = 'error';
      this.lastError = e && e.message ? e.message : String(e);
      try { this.destroy(); } catch (_) { /* ignore */ }
      throw e;
    }
  }

  _onServerRequest(method, params) {
    if (method === 'workspace/configuration') {
      const items = (params && Array.isArray(params.items)) ? params.items : [];
      const settings = this.recipe.settings || this.cfg.settings || {};
      return items.map((it) => {
        const sec = it && typeof it.section === 'string' ? it.section : '';
        if (sec && Object.prototype.hasOwnProperty.call(settings, sec)) return settings[sec];
        return settings;
      });
    }
    if (method === 'workspace/workspaceFolders') return this.roots.map((r) => ({ uri: fileToUri(r), name: path.basename(r) || r }));
    if (method === 'workspace/applyEdit') return { applied: false, failureReason: 'Marina LSP orchestrator never accepts server-initiated edits (use explicit lsp_* apply tools)' };
    if (method === 'window/workDoneProgress/create') return null;
    if (method === 'window/showMessageRequest') return null;
    if (method === 'client/registerCapability') {
      const regs = (params && Array.isArray(params.registrations)) ? params.registrations : [];
      for (const reg of regs) {
        if (!reg || typeof reg !== 'object' || !reg.method) continue;
        const id = reg.id != null ? String(reg.id) : (String(reg.method) + ':' + this.clientRegistrations.size);
        this.clientRegistrations.set(id, { id, method: String(reg.method), registerOptions: reg.registerOptions == null ? null : reg.registerOptions });
      }
      return null;
    }
    if (method === 'client/unregisterCapability') {
      const list = (params && (Array.isArray(params.unregisterations) ? params.unregisterations : params.unregistrations)) || [];
      for (const un of list) {
        if (!un || typeof un !== 'object') continue;
        for (const [key, reg] of [...this.clientRegistrations.entries()]) {
          if ((un.id != null && reg.id === String(un.id)) || (un.method && reg.method === String(un.method))) this.clientRegistrations.delete(key);
        }
      }
      return null;
    }
    return null;
  }

  _onProtocolError(err) {
    this.lastError = err && err.message ? err.message : String(err);
    if (this.state !== 'stopped' && this.state !== 'stopping') this.state = 'error';
  }

  _onNotification(method, params) {
    if (method === 'textDocument/publishDiagnostics' && params && params.uri) {
      const rawUri = String(params.uri);
      if (rawUri.length > 4096) return;
      const key = uriKey(rawUri);
      this._diagGeneration += 1;
      const incoming = Array.isArray(params.diagnostics) ? params.diagnostics : [];
      const entry = {
        uri: rawUri,
        key,
        version: params.version,
        diagnostics: incoming.slice(0, MAX_DIAG_PER_URI),
        diagnosticsTruncated: incoming.length > MAX_DIAG_PER_URI,
        timestamp: Date.now(),
        generation: this._diagGeneration,
      };
      if (this.diagnostics.has(key)) this.diagnostics.delete(key);
      this.diagnostics.set(key, entry);
      while (this.diagnostics.size > MAX_DIAG_URIS) {
        const oldest = this.diagnostics.keys().next().value;
        if (oldest == null) break;
        this.diagnostics.delete(oldest);
      }
      const waiters = this._diagWaiters.get(key);
      if (waiters && waiters.size) {
        this._diagWaiters.delete(key);
        for (const fn of waiters) { try { fn(entry); } catch (_) { /* ignore */ } }
      }
    }
  }

  _setOpenDoc(key, entry) {
    if (this.openDocs.has(key)) this.openDocs.delete(key);
    this.openDocs.set(key, entry);
    while (this.openDocs.size > MAX_OPEN_DOCS) {
      const oldestKey = this.openDocs.keys().next().value;
      if (oldestKey == null) break;
      const old = this.openDocs.get(oldestKey);
      this.openDocs.delete(oldestKey);
      this.diagnostics.delete(oldestKey);
      this.pullDiagnosticCache.delete(oldestKey);
      this.semanticTokensCache.delete(oldestKey);
      if (old && this.connection && this.state === 'ready') {
        try { this.connection.notify('textDocument/didClose', { textDocument: { uri: old.uri } }); } catch (_) { /* ignore */ }
      }
    }
  }

  hasRegistration(method) {
    for (const reg of this.clientRegistrations.values()) if (reg.method === method) return true;
    return false;
  }

  getUri(filePath) { return fileToUri(filePath); }

  async ensureOpen(filePath, languageId) {
    const uri = this.getUri(filePath);
    const key = uriKey(uri);
    let docStat; try { docStat = fs.lstatSync(filePath); } catch (e) { throw new Error('cannot open file for LSP: ' + e.message); }
    if (!docStat.isFile() || docStat.isSymbolicLink() || docStat.nlink > 1) throw new Error('refusing to open a non-regular, symlinked or hardlinked file for LSP: ' + path.basename(filePath));
    if (docStat.size > MAX_OPEN_FILE_BYTES) throw new Error('file too large for LSP document sync (max ' + MAX_OPEN_FILE_BYTES + ' bytes): ' + path.basename(filePath));
    const text = fs.readFileSync(filePath, 'utf8');
    const prev = this.openDocs.get(key);
    if (prev) {
      if (prev.createdByWorkaround) {
        if (prev.closeTimer) { clearTimeout(prev.closeTimer); this.createdTimers.delete(prev.closeTimer); }
        prev.createdByWorkaround = false;
        prev.closeTimer = null;
      }
      if (prev.text === text) { this.touch(); return { uri: prev.uri, key, languageId: prev.languageId, version: prev.version, openedNow: false, syncKind: this.syncKind }; }
      if (prev.languageId !== languageId) {
        try { this.connection.notify('textDocument/didClose', { textDocument: { uri: prev.uri } }); } catch (_) { /* ignore */ }
        this.openDocs.delete(key);
        this.diagnostics.delete(key);
        this.pullDiagnosticCache.delete(key);
        this.semanticTokensCache.delete(key);
      } else {
        const version = prev.version + 1;
        const incremental = this.syncKind === 'incremental';
        const contentChanges = incremental ? computeTextChanges(prev.text, text) : [{ text }];
        try {
          this.connection.notify('textDocument/didChange', {
            textDocument: { uri: prev.uri, version },
            contentChanges,
          });
        } catch (_) { /* ignore */ }
        if (incremental) this.incrementalEdits += 1; else this.fullSyncs += 1;
        const next = { ...prev, version, text, filePath, createdByWorkaround: false, closeTimer: null };
        this._setOpenDoc(key, next);
        this.diagnostics.delete(key);
        this.pullDiagnosticCache.delete(key);
        this.semanticTokensCache.delete(key);
        this.touch();
        return { uri: prev.uri, key, languageId: prev.languageId, version, openedNow: true, syncKind: this.syncKind, changeCount: contentChanges.length };
      }
    }
    const version = 1;
    this.connection.notify('textDocument/didOpen', {
      textDocument: { uri, languageId, version, text },
    });
    this._setOpenDoc(key, { uri, filePath, languageId, version, text });
    this.diagnostics.delete(key);
    this.pullDiagnosticCache.delete(key);
    this.semanticTokensCache.delete(key);
    this.touch();
    return { uri, key, languageId, version, openedNow: true, syncKind: this.syncKind };
  }

  notifyWatchedFileChanges(changes) {
    if (!this.connection || this.state !== 'ready' || !Array.isArray(changes) || !changes.length) return;
    try {
      this.connection.notify('workspace/didChangeWatchedFiles', { changes });
    } catch (_) { /* ignore */ }
  }

  waitForDiagnostics(uriOrKey, since, timeoutMs) {
    const key = uriKey(uriOrKey);
    const cached = this.diagnostics.get(key);
    if (cached && cached.timestamp >= since) return Promise.resolve(cached);
    return new Promise((resolve) => {
      let done = false;
      const finish = (entry) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(entry || this.diagnostics.get(key) || null);
      };
      const timer = setTimeout(() => {
        const waiters = this._diagWaiters.get(key);
        if (waiters) { waiters.delete(finish); if (!waiters.size) this._diagWaiters.delete(key); }
        finish(this.diagnostics.get(key) || null);
      }, Math.min(Math.max(Number(timeoutMs) || this.diagnosticsWaitMs, 100), 15000));
      if (typeof timer.unref === 'function') timer.unref();
      if (!this._diagWaiters.has(key)) this._diagWaiters.set(key, new Set());
      this._diagWaiters.get(key).add(finish);
    });
  }

  touch() { this.lastUsedAt = Date.now(); return this.lastUsedAt; }

  request(method, params, timeoutMs) {
    if (!this.connection) return Promise.reject(new Error('LSP server not started'));
    this.touch();
    this.inFlight += 1;
    let p;
    try { p = this.connection.request(method, params, timeoutMs || this.requestTimeout); }
    catch (e) { this.inFlight = Math.max(0, this.inFlight - 1); return Promise.reject(e); }
    return Promise.resolve(p).finally(() => { this.inFlight = Math.max(0, this.inFlight - 1); this.touch(); });
  }

  openCreatedFile(filePath, languageId) {
    if (!this.connection || this.state !== 'ready') return false;
    const uri = this.getUri(filePath);
    const key = uriKey(uri);
    if (this.openDocs.has(key)) return false;
    let text;
    try {
      const st = fs.lstatSync(filePath);
      if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > MAX_OPEN_FILE_BYTES) return false;
      text = fs.readFileSync(filePath, 'utf8');
    } catch (_) { return false; }
    const version = 1;
    try {
      this.connection.notify('textDocument/didOpen', { textDocument: { uri, languageId, version, text } });
    } catch (_) { return false; }
    const entry = { uri, filePath, languageId, version, text, createdByWorkaround: true, closeTimer: null };
    this._setOpenDoc(key, entry);
    this.diagnostics.delete(key);
    this.pullDiagnosticCache.delete(key);
    this.semanticTokensCache.delete(key);
    const delay = Math.min(Math.max(Number(this.cfg.createdFileCloseDelayMs) || 60, 10), 5000);
    const timer = setTimeout(() => {
      this.createdTimers.delete(timer);
      const cur = this.openDocs.get(key);
      if (cur !== entry || cur.createdByWorkaround !== true) return;
      this.openDocs.delete(key);
      this.diagnostics.delete(key);
      this.pullDiagnosticCache.delete(key);
      this.semanticTokensCache.delete(key);
      if (this.connection && this.state === 'ready') {
        try { this.connection.notify('textDocument/didClose', { textDocument: { uri } }); } catch (_) { /* ignore */ }
      }
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
    entry.closeTimer = timer;
    this.createdTimers.add(timer);
    this.createdOpenClose += 1;
    this.touch();
    return true;
  }

  async stop() {
    if (!this.child) { this.state = 'stopped'; return; }
    this.state = 'stopping';
    try {
      if (this.connection && this.connection.nextId > 1) await this.connection.request('shutdown', null, 1500);
    } catch (_) { /* ignore */ }
    try { if (this.connection) this.connection.notify('exit', null); } catch (_) { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 120));
    this.destroy();
  }

  destroy() {
    for (const t of this.createdTimers) { try { clearTimeout(t); } catch (_) { /* ignore */ } }
    this.createdTimers.clear();
    const pid = this.child && this.child.pid;
    try { if (this.connection) { this.connection.closed = true; this.connection._failAll(new Error('LSP server disposed')); } } catch (_) { /* ignore */ }
    try { if (this.child && this.child.stdin && !this.child.stdin.destroyed) this.child.stdin.end(); } catch (_) { /* ignore */ }
    try { if (this.child && !this.child.killed) this.child.kill(); } catch (_) { /* ignore */ }
    killProcessTree(pid);
    this.child = null;
    this.connection = null;
    this.openDocs.clear();
    this._diagWaiters.clear();
    this.pullDiagnosticCache.clear();
    this.semanticTokensCache.clear();
    this.clientRegistrations.clear();
    if (this.state !== 'unavailable') this.state = 'stopped';
  }
}

function normalizeDiagnostic(d, file) {
  const start = (d.range && d.range.start) || {};
  const end = (d.range && d.range.end) || {};
  const sev = Number(d.severity);
  const severity = sev === 1 ? 'error' : sev === 2 ? 'warning' : sev === 3 ? 'information' : sev === 4 ? 'hint' : 'info';
  let code = d.code;
  if (code && typeof code === 'object') code = code.value;
  return {
    file,
    line: Number(start.line || 0) + 1,
    character: Number(start.character || 0) + 1,
    endLine: Number(end.line || start.line || 0) + 1,
    endCharacter: Number(end.character || start.character || 0) + 1,
    severity,
    code: code == null ? null : code,
    source: d.source || null,
    message: String(d.message || '').slice(0, 4000),
    ...(Array.isArray(d.tags) && d.tags.length ? { tags: d.tags.map((t) => Number(t) === 1 ? 'unnecessary' : Number(t) === 2 ? 'deprecated' : String(t)) } : {}),
    ...(d.codeDescription && typeof d.codeDescription === 'object' && d.codeDescription.href ? { codeDescription: String(d.codeDescription.href) } : {}),
    ...(Array.isArray(d.relatedInformation) && d.relatedInformation.length ? {
      relatedInformation: d.relatedInformation.slice(0, 20).map((ri) => {
        if (!ri || typeof ri !== 'object' || !ri.location) return null;
        const loc = normalizeLocation(ri.location);
        if (!loc) return null;
        return { ...loc, message: String(ri.message || '').slice(0, 1000) };
      }).filter(Boolean),
    } : {}),
  };
}

function normalizeLocation(item) {
  if (!item || typeof item !== 'object') return null;
  const uri = item.uri || item.targetUri;
  const range = item.range || item.targetSelectionRange || item.targetRange;
  if (!uri || !range || !range.start) return null;
  const file = uriToFile(uri);
  return {
    uri: String(uri),
    path: file,
    file,
    start: { line: Number(range.start.line || 0) + 1, character: Number(range.start.character || 0) + 1 },
    end: { line: Number((range.end && range.end.line) || range.start.line || 0) + 1, character: Number((range.end && range.end.character) || range.start.character || 0) + 1 },
  };
}

function hoverToString(contents) {
  if (contents == null) return '';
  if (typeof contents === 'string') return contents;
  if (Array.isArray(contents)) return contents.map(hoverToString).filter(Boolean).join('\n\n');
  if (typeof contents === 'object') {
    if (typeof contents.value === 'string') {
      if (contents.language) return '```' + contents.language + '\n' + contents.value + '\n```';
      return contents.value;
    }
    if (contents.kind && typeof contents.value === 'string') return contents.value;
  }
  return JSON.stringify(contents);
}

function normalizeSymbol(sym, opts = {}, parentNamePath = '') {
  if (!sym || typeof sym !== 'object') return null;
  const projectDir = opts.projectDir || '';
  const relativePath = opts.relativePath || '';
  if (sym.location) {
    const loc = normalizeLocation(sym.location);
    if (!loc) return null;
    const namePath = (sym.containerName ? String(sym.containerName) + '/' : '') + String(sym.name || '');
    return {
      name: sym.name,
      kind: sym.kind,
      kindName: kindName(sym.kind),
      containerName: sym.containerName || null,
      namePath,
      relativePath: relativePath || relPathOf(loc.file, projectDir),
      ...loc,
      ...(loc.start ? { line: loc.start.line, column: loc.start.character } : {}),
      ...(loc.end ? { endLine: loc.end.line, endColumn: loc.end.character } : {}),
      children: [],
    };
  }
  const namePath = parentNamePath ? (parentNamePath + '/' + sym.name) : String(sym.name || '');
  const start = sym.range && sym.range.start;
  const end = sym.range && sym.range.end;
  const sel = sym.selectionRange && sym.selectionRange.start;
  const out = {
    name: sym.name,
    namePath,
    kind: sym.kind,
    kindName: kindName(sym.kind),
    detail: sym.detail || '',
    relativePath,
    line: start ? Number(start.line || 0) + 1 : undefined,
    column: sel ? Number(sel.character || 0) + 1 : (start ? Number(start.character || 0) + 1 : undefined),
    endLine: end ? Number(end.line || 0) + 1 : undefined,
    endColumn: end ? Number(end.character || 0) + 1 : undefined,
    range: sym.range ? { startLine: start.line + 1, endLine: end.line + 1, startCharacter: start.character + 1, endCharacter: end.character + 1 } : undefined,
    selectionLine: sym.selectionRange ? sym.selectionRange.start.line + 1 : undefined,
    selectionCharacter: sym.selectionRange ? sym.selectionRange.start.character + 1 : undefined,
  };
  if (Array.isArray(sym.children) && sym.children.length) out.children = sym.children.map((c) => normalizeSymbol(c, opts, namePath)).filter(Boolean);
  return out;
}

function flattenSymbols(symbols, limit = 500) {
  const out = [];
  function walk(list, depth) {
    if (!Array.isArray(list)) return;
    for (const sym of list) {
      if (!sym || out.length >= limit) return;
      out.push({
        name: sym.name,
        namePath: sym.namePath,
        kind: sym.kind,
        kindName: sym.kindName,
        detail: sym.detail || '',
        relativePath: sym.relativePath || '',
        line: sym.line,
        column: sym.column,
        endLine: sym.endLine,
        endColumn: sym.endColumn,
        depth,
      });
      if (Array.isArray(sym.children) && sym.children.length) walk(sym.children, depth + 1);
    }
  }
  walk(symbols, 0);
  return out;
}

function recipeIdsForLanguage(language) {
  const l = String(language || '').trim().toLowerCase();
  if (!l) return [];
  const aliases = { js: 'typescript', javascript: 'typescript', ts: 'typescript', tsx: 'typescript', jsx: 'typescript', py: 'python', shell: 'bash', sh: 'bash', md: 'markdown', yml: 'yaml', cpp: 'c', 'c++': 'c', cplusplus: 'c', csharp: 'csharp', 'c#': 'csharp', golang: 'go', ps1: 'powershell', docker: 'dockerfile', tf: 'terraform', hcl: 'terraform', latex: 'tex', tex: 'tex' };
  const wanted = aliases[l] || l;
  return RECIPES.filter((r) => r.enabled !== false && (r.languages || []).some((x) => String(x).toLowerCase() === wanted || String(x).toLowerCase() === l)).map((r) => r.id);
}

function createLspService(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const projectDir = path.resolve(String((ctx && ctx.projectDir) || process.cwd()));
  const rootList = (Array.isArray(cfg.roots) && cfg.roots.length ? cfg.roots : [projectDir]).map((r) => path.resolve(projectDir, String(r)));
  const realRoots = rootList.map((r) => safeRealpath(r));
  const realProjectDir = safeRealpath(projectDir);
  const rootRealPairs = rootList.map((r, i) => ({ root: r, real: realRoots[i], name: path.basename(r) || r }));
  function relFor(file) {
    let real; try { real = safeRealpath(file); } catch (_) { real = path.resolve(file); }
    const sorted = [...rootRealPairs].sort((a, b) => b.real.length - a.real.length);
    for (const pair of sorted) {
      if (!isUnderRoot(real, [pair.real], IS_WIN)) continue;
      const rel = path.relative(pair.real, real).split(path.sep).join('/');
      if (pair.real.toLowerCase() === realProjectDir.toLowerCase()) return rel;
      return pair.name + '/' + rel;
    }
    return relPathOf(real, projectDir);
  }
  const env = { ...process.env, ...(cfg.env && typeof cfg.env === 'object' ? cfg.env : {}) };
  const allowWrite = cfg.allowWrite === true;
  const sessions = new Map();
  let sessionCreateChain = Promise.resolve();
  function withSessionCreateLock(fn) {
    const run = sessionCreateChain.then(fn, fn);
    sessionCreateChain = run.then(() => undefined, () => undefined);
    return run;
  }
  const marinaHome = process.env.MARINA_HOME || path.join(os.homedir(), '.marina');
  const projectKey = crypto.createHash('sha1').update(projectDir).digest('hex').slice(0, 12);
  const usingDefaultCache = !cfg.cacheDir;
  const cacheRoot = usingDefaultCache ? path.join(marinaHome, 'lsp-cache', projectKey) : path.resolve(projectDir, String(cfg.cacheDir));
  const cacheEnabled = cfg.cache !== false;
  let watchedState = new Map();
  let watchedInitialized = false;
  let lastWatchScan = 0;
  let watchedEventsTotal = 0;
  let createdWorkaroundTotal = 0;
  const idleTimeoutMs = cfg.idleTimeoutMs == null ? 600000 : Number(cfg.idleTimeoutMs);
  const maxRunning = cfg.maxRunning == null ? 8 : Math.max(0, Number(cfg.maxRunning) || 0);
  let idleEvictions = 0;
  let poolEvictions = 0;
  let evictTimer = null;
  if (idleTimeoutMs > 0) {
    evictTimer = setInterval(() => { evictIdle().catch(() => {}); }, Math.min(60000, Math.max(50, Math.floor(idleTimeoutMs / 2))));
    if (typeof evictTimer.unref === 'function') evictTimer.unref();
  }

  const WATCH_SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', '.vscode', 'coverage', '.next', '.nuxt', '.venv', 'venv', '__pycache__', 'target', 'bin', 'obj', '.terraform', '.gradle', '.tox', '.cache']);
  function scanProjectFiles() {
    const out = new Map();
    const maxFiles = Math.min(Math.max(Number(cfg.maxWatchedFiles) || 5000, 1), 20000);
    let count = 0;
    function walk(dir, depth) {
      if (count >= maxFiles || depth > 12) return;
      let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const ent of ents) {
        if (count >= maxFiles) return;
        if (!ent || ent.name === '.' || ent.name === '..') continue;
        if (ent.isDirectory()) {
          if (WATCH_SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
          walk(path.join(dir, ent.name), depth + 1);
          continue;
        }
        if (!ent.isFile()) continue;
        if (!languageForFile(ent.name)) continue;
        const full = path.join(dir, ent.name);
        let st; try { st = fs.statSync(full); } catch (_) { continue; }
        if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
        count += 1;
        out.set(full, st.mtimeMs);
      }
    }
    const seenRoots = new Set();
    for (const root of rootList) {
      const real = safeRealpath(root);
      if (seenRoots.has(real.toLowerCase())) continue;
      seenRoots.add(real.toLowerCase());
      walk(root, 0);
    }
    return out;
  }
  async function syncWatchedFiles(opts = {}) {
    if (cfg.watchFiles === false) return { changes: 0, skipped: true };
    const interval = Number(cfg.syncIntervalMs) >= 0 ? Number(cfg.syncIntervalMs) : 3000;
    const now = Date.now();
    if (!opts.force && interval > 0 && now - lastWatchScan < interval) return { changes: 0, throttled: true };
    lastWatchScan = now;
    const next = scanProjectFiles();
    const prev = watchedState;
    watchedState = next;
    if (!watchedInitialized) {
      watchedInitialized = true;
      return { changes: 0, baseline: true, files: next.size };
    }
    const events = [];
    for (const [file, mtime] of next.entries()) {
      if (!prev.has(file)) events.push({ file, type: 1, mtime });
      else if (mtime > prev.get(file)) events.push({ file, type: 2, mtime });
    }
    for (const file of prev.keys()) if (!next.has(file)) events.push({ file, type: 3, mtime: 0 });
    if (!events.length) return { changes: 0, files: next.size };
    const lspChanges = events.map((e) => ({ uri: fileToUri(e.file), type: e.type }));
    let createdOpenClose = 0;
    const workaroundEnabled = cfg.createdFileWorkaround !== false;
    for (const s of sessions.values()) {
      if (s.state === 'ready') {
        s.notifyWatchedFileChanges(lspChanges);
        for (const ev of events) {
          if (ev.type === 3) {
            const key = uriKey(fileToUri(ev.file));
            const doc = s.openDocs.get(key);
            if (doc) {
              try { s.connection.notify('textDocument/didClose', { textDocument: { uri: doc.uri } }); } catch (_) { /* ignore */ }
              s.openDocs.delete(key);
              s.diagnostics.delete(key);
              if (s.pullDiagnosticCache) s.pullDiagnosticCache.delete(key);
              if (s.semanticTokensCache) s.semanticTokensCache.delete(key);
            }
          } else if (ev.type === 1 && workaroundEnabled) {
            const info = languageForFile(ev.file);
            if (info && info.recipe === s.recipe.id) {
              try {
                if (s.openCreatedFile(ev.file, info.languageId)) { createdOpenClose += 1; createdWorkaroundTotal += 1; }
              } catch (_) { /* best-effort created-file discovery workaround */ }
            }
          }
        }
      }
    }
    watchedEventsTotal += events.length;
    return { changes: events.length, files: next.size, createdOpenClose, events: events.map((e) => ({ file: relFor(e.file), type: e.type === 1 ? 'created' : e.type === 2 ? 'changed' : 'deleted' })) };
  }

  function recipeCacheSegment(recipeId) {
    const raw = String(recipeId == null ? '' : recipeId);
    if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(raw) && !raw.includes('..') && !raw.endsWith('.')) return raw;
    return 'custom-' + crypto.createHash('sha1').update(raw).digest('hex');
  }
  function symbolCacheFile(recipeId, filePath) {
    return path.join(cacheRoot, recipeCacheSegment(recipeId), crypto.createHash('sha1').update(filePath).digest('hex') + '.json');
  }
  function cacheDirStatus(p) {
    try { const l = fs.lstatSync(p); return (!l.isSymbolicLink() && l.isDirectory()) ? 'ok' : 'bad'; }
    catch (e) { return e && e.code === 'ENOENT' ? 'missing' : 'bad'; }
  }
  function cacheRootSafe() {
    if (!cacheEnabled) return false;
    if (usingDefaultCache) {
      const homeAbs = path.resolve(marinaHome);
      const rootAbs = path.resolve(cacheRoot);
      if (!isUnderRoot(rootAbs, [homeAbs], IS_WIN)) return false;
      const homeReal = safeRealpath(homeAbs);
      const baseDir = path.dirname(rootAbs);
      const baseStatus = cacheDirStatus(baseDir);
      if (baseStatus === 'bad') return false;
      if (baseStatus === 'ok' && !isUnderRoot(safeRealpath(baseDir), [homeReal], IS_WIN)) return false;
      const rootStatus = cacheDirStatus(rootAbs);
      if (rootStatus === 'bad') return false;
      if (rootStatus === 'ok' && !isUnderRoot(safeRealpath(rootAbs), [homeReal], IS_WIN)) return false;
      return true;
    }
    return cacheDirStatus(cacheRoot) !== 'bad';
  }
  function cachePathSafe(recipeId, filePath) {
    if (!cacheRootSafe()) return null;
    const target = symbolCacheFile(recipeId, filePath);
    const recipeDir = path.dirname(target);
    const dirStatus = cacheDirStatus(recipeDir);
    if (dirStatus === 'bad') return null;
    const rootReal = safeRealpath(cacheRoot);
    if (dirStatus === 'ok' && !isUnderRoot(safeRealpath(recipeDir), [rootReal], IS_WIN)) return null;
    try {
      const lt = fs.lstatSync(target);
      if (lt.isSymbolicLink() || !lt.isFile() || lt.nlink > 1) return null;
    } catch (e) {
      if (!(e && e.code === 'ENOENT')) return null;
    }
    return target;
  }
  function readSymbolCache(recipeId, filePath, stat, contentHash) {
    if (!cacheEnabled) return null;
    try {
      const target = cachePathSafe(recipeId, filePath);
      if (!target) return null;
      const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (raw && raw.mtimeMs === stat.mtimeMs && raw.size === stat.size && raw.contentHash === contentHash) return raw.data || null;
    } catch (_) { /* ignore */ }
    return null;
  }
  function writeSymbolCache(recipeId, filePath, stat, contentHash, data) {
    if (!cacheEnabled) return false;
    try {
      const target = cachePathSafe(recipeId, filePath);
      if (!target) return false;
      writeFileAtomicSync(target, JSON.stringify({ mtimeMs: stat.mtimeMs, size: stat.size, contentHash, data }), { encoding: 'utf8' });
      return true;
    } catch (_) { return false; }
  }

  let recipesCache = null;
  let recipesCacheAt = 0;
  const recipesCacheMs = cfg.recipesCacheMs == null ? 15000 : Math.max(0, Number(cfg.recipesCacheMs) || 0);
  function invalidateRecipesCache() { recipesCache = null; recipesCacheAt = 0; }
  const manualRunCache = new Map();
  function manualRunFor(r, os) {
    const key = r.id + '|' + os;
    if (manualRunCache.has(key)) return manualRunCache.get(key);
    let out = null;
    try {
      const list = annotateGuide(buildInstallGuide(r))[os] || [];
      const first = list.find((x) => x.runnable);
      if (first) out = { os, index: first.index, command: first.command };
    } catch (_) { out = null; }
    manualRunCache.set(key, out);
    return out;
  }
  function recipes() {
    const now = Date.now();
    if (recipesCache && recipesCacheMs > 0 && now - recipesCacheAt < recipesCacheMs) return recipesCache;
    recipesCache = buildRecipes(cfg, env, projectDir);
    recipesCacheAt = now;
    return recipesCache;
  }
  function recipeById(id) { return recipes().find((r) => r.id === id) || null; }
  function resolveRootPath(input, opts = {}) {
    const raw = String(input == null ? '' : input).trim();
    if (!raw) throw new Error('path is required');
    const bases = raw.startsWith('file:') ? [uriToFile(raw)] : (path.isAbsolute(raw) ? [raw] : [path.resolve(projectDir, raw), ...rootList.map((r) => path.resolve(r, raw))]);
    const seen = new Set();
    let chosen = null;
    for (const cand of bases) {
      const abs = path.resolve(cand);
      const k = IS_WIN ? abs.toLowerCase() : abs;
      if (seen.has(k)) continue;
      seen.add(k);
      if (fs.existsSync(abs)) { chosen = abs; break; }
      if (opts.allowMissing === true && !chosen) chosen = abs;
    }
    if (!chosen) throw new Error('file not found: ' + raw);
    if (opts.allowMissing === true && !fs.existsSync(chosen)) {
      const parent = path.dirname(chosen);
      if (!fs.existsSync(parent)) throw new Error('target directory does not exist: ' + parent);
      const realParent = safeRealpath(parent);
      if (!isUnderRoot(realParent, realRoots, IS_WIN)) throw new Error('path is outside allowed project roots: ' + raw);
      return path.join(realParent, path.basename(chosen));
    }
    let st; try { st = fs.statSync(chosen); } catch (_) { throw new Error('cannot stat file: ' + raw); }
    if (!st.isFile()) throw new Error('not a file: ' + raw);
    const real = safeRealpath(chosen);
    if (!isUnderRoot(real, realRoots, IS_WIN)) throw new Error('path is outside allowed project roots: ' + raw);
    return real;
  }
  function resolveFilePath(input) { return resolveRootPath(input); }
  function languageForProjectFile(filePath) {
    const info = languageForFile(filePath);
    if (!info) return null;
    const rs = recipes();
    const r = rs.find((x) => x.id === info.recipe && x.enabled);
    if (!r) return { ...info, recipeMeta: null };
    return { ...info, recipeMeta: r };
  }
  function runningSessions() {
    return [...sessions.entries()].filter(([, s]) => s.state === 'ready' || s.state === 'starting');
  }
  async function evictIdle() {
    if (!(idleTimeoutMs > 0)) return [];
    const now = Date.now();
    const targets = [];
    for (const [id, s] of [...sessions.entries()]) {
      if (s.state !== 'ready' || (s.inFlight || 0) > 0 || (s._diagWaiters && s._diagWaiters.size)) continue;
      const last = s.lastUsedAt || s.startedAt || 0;
      if (now - last < idleTimeoutMs) continue;
      sessions.delete(id);
      idleEvictions += 1;
      targets.push(s);
    }
    for (const s of targets) {
      try { await s.stop(); } catch (_) { try { s.destroy(); } catch (__) { /* ignore */ } }
    }
    return targets.map((s) => s.recipe.id);
  }
  async function enforcePoolLimit(exceptId) {
    if (!maxRunning) return [];
    const waitDeadline = Date.now() + Math.min(Math.max(Number(cfg.poolWaitMs) || 30000, 500), 120000);
    const evicted = [];
    for (;;) {
      const active = [...sessions.entries()].filter(([id, s]) => id !== exceptId && (s.state === 'ready' || s.state === 'starting'));
      if (active.length < maxRunning) return evicted;
      const need = active.length - maxRunning + 1;
      const candidates = active
        .filter(([, s]) => s.state === 'ready' && (s.inFlight || 0) === 0 && !(s._diagWaiters && s._diagWaiters.size))
        .sort((a, b) => (a[1].lastUsedAt || 0) - (b[1].lastUsedAt || 0));
      if (candidates.length) {
        for (const [id, s] of candidates) {
          if (evicted.length >= need) break;
          sessions.delete(id);
          poolEvictions += 1;
          evicted.push(id);
          try { await s.stop(); } catch (_) { try { s.destroy(); } catch (__) { /* ignore */ } }
        }
        continue;
      }
      if (Date.now() >= waitDeadline) {
        throw new Error('LSP server pool is full (' + maxRunning + ' running/busy); retry after an in-flight request finishes');
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  async function sessionFor(recipe) {
    let s = sessions.get(recipe.id);
    if (!s) {
      s = await withSessionCreateLock(async () => {
        const existing = sessions.get(recipe.id);
        if (existing) return existing;
        await enforcePoolLimit(recipe.id);
        const created = new LspSession(recipe, { cfg, projectDir, roots: realRoots });
        sessions.set(recipe.id, created);
        return created;
      });
    }
    if (s.state !== 'ready') {
      s.recipe = recipe;
      s.touch();
      await s.start();
    }
    s.touch();
    return s;
  }
  async function sessionForFile(filePath) {
    const info = languageForProjectFile(filePath);
    if (!info) throw new Error('unsupported language/file type: ' + path.basename(filePath));
    if (!info.recipeMeta) {
      const base = RECIPES.find((r) => r.id === info.recipe);
      throw new Error('LSP server not enabled for ' + info.language + ' (' + (base ? base.installHint || base.id : info.recipe) + ')');
    }
    const r = info.recipeMeta;
    if (!r.resolvedCommand) {
      throw new Error('LSP server unavailable for ' + r.id + ': `' + r.command + '` not found' + (r.installHint ? ' — ' + r.installHint : ''));
    }
    await syncWatchedFiles();
    const s = await sessionFor(r);
    await s.start();
    const doc = await s.ensureOpen(filePath, info.languageId);
    s.touch();
    return { session: s, recipe: r, info, doc };
  }
  function pos(args) {
    const line = Number(args.line);
    const characterRaw = args.character != null ? args.character : args.column;
    const character = characterRaw != null ? Number(characterRaw) : 1;
    if (!Number.isInteger(line) || line < 1) throw new Error('line is required and must be a 1-based integer');
    if (!Number.isInteger(character) || character < 1) throw new Error('character/column must be a 1-based integer');
    return { line: line - 1, character: character - 1 };
  }

  function publicInstaller(r) {
    if (!r.install) return { kind: 'manual', supported: false, hint: r.installHint || '' };
    const out = { kind: r.install.kind, supported: LSP_INSTALL_PROVIDERS.includes(r.install.kind) };
    if (r.install.packages && r.install.packages.length) out.packages = r.install.packages;
    if (r.install.package) out.package = r.install.package;
    if (r.install.args && r.install.args.length) out.args = r.install.args;
    if (r.install.version) out.version = r.install.version;
    if (r.install.bin) out.bin = r.install.bin;
    if (r.install.requires && r.install.requires.length) out.requires = r.install.requires;
    if (r.install.hint) out.hint = r.install.hint;
    return out;
  }
  function status() {
    const rs = recipes();
    const currentOs = currentLspOs();
    const byId = new Map();
    for (const r of rs) {
      const s = sessions.get(r.id);
      const entry = {
        id: r.id,
        name: r.name,
        enabled: r.enabled,
        available: !!r.resolvedCommand,
        command: r.command,
        languages: r.languages,
        installer: publicInstaller(r),
        managed: !!(r.resolvedCommand && managedLspBinDirs(env).some((dir) => String(r.resolvedCommand).toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep))),
        state: s ? s.state : (r.enabled ? 'stopped' : 'disabled'),
      };
      if (r.resolvedCommand) entry.binary = r.resolvedCommand;
      if (r.installHint) entry.installHint = r.installHint;
      if (r.install && r.install.kind === 'manual') {
        const manualRun = manualRunFor(r, currentOs);
        if (manualRun) entry.manualRun = manualRun;
      }
      if (s) {
        entry.pid = s.child ? s.child.pid : null;
        entry.lastError = s.lastError;
        entry.serverInfo = s.serverInfo;
        entry.syncKind = s.syncKind;
        entry.lastUsedAt = s.lastUsedAt;
        entry.inFlight = s.inFlight;
        entry.incrementalEdits = s.incrementalEdits;
        entry.fullSyncs = s.fullSyncs;
        entry.createdOpenClose = s.createdOpenClose;
        entry.dynamicRegistrations = [...s.clientRegistrations.values()];
      }
      byId.set(r.id, entry);
    }
    const servers = [...byId.values()];
    const runningNow = [...sessions.values()].filter((s) => s.state === 'ready' || s.state === 'starting');
    return {
      ok: true,
      projectDir,
      currentOs,
      roots: realRoots,
      cacheDir: cacheEnabled ? cacheRoot : null,
      managedRoot: managedLspRoot(env),
      managedBinDirs: managedLspBinDirs(env),
      watchedFiles: watchedState.size,
      watchedEvents: watchedEventsTotal,
      sync: {
        incremental: [...sessions.values()].filter((s) => s.syncKind === 'incremental').length,
        incrementalEdits: [...sessions.values()].reduce((n, s) => n + (s.incrementalEdits || 0), 0),
        fullSyncs: [...sessions.values()].reduce((n, s) => n + (s.fullSyncs || 0), 0),
        createdOpenClose: createdWorkaroundTotal,
      },
      pool: { maxRunning, idleTimeoutMs, spawned: runningNow.length, idleEvictions, poolEvictions },
      available: servers.filter((x) => x.available).map((x) => x.id),
      missing: servers.filter((x) => x.enabled && !x.available).map((x) => ({ id: x.id, command: x.command, installHint: x.installHint || (x.installer && (x.installer.hint || x.installer.kind)) || '' })),
      running: servers.filter((x) => x.state === 'ready' || x.state === 'starting').map((x) => ({ id: x.id, pid: x.pid, state: x.state })),
      servers,
    };
  }

  async function diagnosticsForSession(file, recipe, session, doc, args) {
    args = args || {};
    let raw = [];
    let source = 'push';
    let generation = null;
    const cached = session.diagnostics.get(doc.key);
    if (!doc.openedNow && cached && Array.isArray(cached.diagnostics)) {
      raw = cached.diagnostics;
      generation = cached.generation || null;
      source = 'cache';
    } else if (session.capabilities && session.capabilities.diagnosticProvider) {
      try {
        const res = await session.request('textDocument/diagnostic', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
        if (res && Array.isArray(res.items)) { raw = res.items; source = 'pull'; }
        else if (res && res.kind === 'full' && Array.isArray(res.items)) { raw = res.items; source = 'pull'; }
        if (source === 'pull') {
          session._diagGeneration += 1;
          generation = session._diagGeneration;
          session.diagnostics.set(doc.key, { key: doc.key, uri: doc.uri, version: doc.version, diagnostics: raw, timestamp: Date.now(), generation });
        }
      } catch (_) { /* fall back to publish diagnostics */ }
    }
    if (source !== 'pull' && source !== 'cache') {
      const entry = await session.waitForDiagnostics(doc.key, Date.now(), Number(cfg.diagnosticsWaitMs) || 2500);
      raw = entry && Array.isArray(entry.diagnostics) ? entry.diagnostics : [];
      generation = entry && entry.generation != null ? entry.generation : null;
    }
    const max = Math.min(Math.max(Number(args.maxDiagnostics) || 200, 1), 500);
    const all = raw.map((d) => {
      const n = normalizeDiagnostic(d, file);
      if (n && Array.isArray(n.relatedInformation)) {
        n.relatedInformation = n.relatedInformation.map((ri) => ({ ...ri, relativePath: ri.file ? relFor(ri.file, projectDir) : null }));
      }
      return n;
    });
    const counts = { error: 0, warning: 0, information: 0, hint: 0, info: 0 };
    for (const d of all) counts[d.severity] = (counts[d.severity] || 0) + 1;
    const severityFilter = String(args.severity || '').trim().toLowerCase();
    const filtered = severityFilter ? all.filter((d) => d.severity === severityFilter) : all;
    const out = {
      ok: true,
      file,
      relativePath: relFor(file, projectDir),
      server: recipe.id,
      source,
      generation,
      count: filtered.length,
      total: all.length,
      truncated: filtered.length > max,
      counts,
      diagnostics: filtered.slice(0, max),
    };
    if (args.groupBySymbol !== false && filtered.length) {
      try {
        const symRes = await session.request('textDocument/documentSymbol', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
        const rawSyms = Array.isArray(symRes) ? symRes : [];
        const rel = relFor(file, projectDir);
        const nested = rawSyms.map((x) => normalizeSymbol(x, { projectDir, relativePath: rel })).filter(Boolean);
        const flat = flattenSymbols(nested, 1000);
        const groups = new Map();
        for (const d of filtered.slice(0, max)) {
          let owner = '<file>';
          let bestSpan = Infinity;
          for (const sym of flat) {
            if (!sym.line || !sym.endLine) continue;
            const endLine = Math.max(sym.line, sym.endLine);
            if (d.line >= sym.line && d.line <= endLine) {
              const span = endLine - sym.line;
              if (span <= bestSpan) { bestSpan = span; owner = sym.namePath || sym.name; }
            }
          }
          if (!groups.has(owner)) groups.set(owner, []);
          groups.get(owner).push(d);
        }
        out.bySymbol = [...groups.entries()].map(([symbol, list]) => ({
          symbol,
          count: list.length,
          errors: list.filter((d) => d.severity === 'error').length,
          warnings: list.filter((d) => d.severity === 'warning').length,
        }));
      } catch (_) { /* symbol grouping is best-effort */ }
    }
    return out;
  }

  async function diagnostics(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    return diagnosticsForSession(file, recipe, session, doc, args);
  }

  function matchingRecipesForFile(file) {
    const info = languageForFile(file);
    if (!info) return { info: null, list: [] };
    const langs = new Set([String(info.language || '').toLowerCase(), String(info.languageId || '').toLowerCase()].filter(Boolean));
    const list = recipes().filter((r) => r.enabled && r.resolvedCommand && (r.id === info.recipe || (r.languages || []).some((l) => langs.has(String(l).toLowerCase()))));
    return { info, list };
  }

  async function diagnosticsAll(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    await syncWatchedFiles();
    const { info, list } = matchingRecipesForFile(file);
    if (!info) throw new Error('unsupported language/file type: ' + path.basename(file));
    const byId = new Map(list.map((r) => [r.id, r]));
    const wanted = Array.isArray(args.servers) ? args.servers.map(String) : (args.server ? [String(args.server)] : []);
    if (wanted.length) {
      const rs = recipes();
      for (const id of wanted) {
        const r = rs.find((x) => x.id === id && x.enabled && x.resolvedCommand);
        if (r) byId.set(r.id, r);
      }
      for (const id of [...byId.keys()]) if (!wanted.includes(id)) byId.delete(id);
    }
    const candidates = [...byId.values()];
    if (!candidates.length) throw new Error('no enabled available LSP server for ' + info.language + (wanted.length ? ' (' + wanted.join(', ') + ')' : ''));
    const max = Math.min(Math.max(Number(args.maxDiagnostics) || 200, 1), 500);
    const counts = { error: 0, warning: 0, information: 0, hint: 0, info: 0 };
    const combined = [];
    const servers = [];
    const errors = [];
    let total = 0;
    for (const r of candidates) {
      try {
        const s = await sessionFor(r);
        await s.start();
        s.touch();
        const doc = await s.ensureOpen(file, info.languageId);
        const res = await diagnosticsForSession(file, r, s, doc, { ...args, maxDiagnostics: 500 });
        for (const k of Object.keys(counts)) counts[k] += Number((res.counts && res.counts[k]) || 0);
        total += Number(res.total) || 0;
        for (const d of res.diagnostics || []) combined.push({ ...d, server: r.id });
        servers.push({ server: r.id, ok: true, source: res.source, generation: res.generation, count: res.count, total: res.total, counts: res.counts, ...(res.bySymbol ? { bySymbol: res.bySymbol } : {}) });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        errors.push({ server: r.id, error: msg });
        servers.push({ server: r.id, ok: false, error: msg });
      }
    }
    const shown = combined.slice(0, max);
    return {
      ok: servers.some((x) => x.ok), file, relativePath: relFor(file, projectDir), serverCount: servers.length,
      servers, counts, total, count: combined.length, truncated: combined.length > max, diagnostics: shown, errors,
    };
  }

  async function workspaceDiagnostics(args) {
    args = args || {};
    await syncWatchedFiles();
    if (!watchedState.size) { watchedState = scanProjectFiles(); watchedInitialized = true; }
    const rs = recipes();
    const wantedServer = args.server ? String(args.server) : null;
    const serverFilter = Array.isArray(args.servers) && args.servers.length ? new Set(args.servers.map(String)) : (wantedServer ? new Set([wantedServer]) : null);
    if (wantedServer) {
      const r = rs.find((x) => x.id === wantedServer && x.enabled);
      if (!r) throw new Error('LSP server not found or disabled: ' + wantedServer);
      if (!r.resolvedCommand) throw new Error('LSP server unavailable for ' + r.id + ': "' + r.command + '" not found' + (r.installHint ? ' - ' + r.installHint : ''));
    }
    if (Array.isArray(args.servers)) {
      for (const id of args.servers.map(String)) {
        const r = rs.find((x) => x.id === id && x.enabled);
        if (!r) throw new Error('LSP server not found or disabled: ' + id);
        if (!r.resolvedCommand) throw new Error('LSP server unavailable for ' + r.id + ': "' + r.command + '" not found' + (r.installHint ? ' - ' + r.installHint : ''));
      }
    }
    const allServers = args.allServers === true;
    const prefix = String(args.path || '').replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '');
    const pat = String(args.pattern || '').toLowerCase();
    const maxFiles = Math.min(Math.max(Number(args.maxFiles) || 10, 1), 200);
    const maxDiagnostics = Math.min(Math.max(Number(args.maxDiagnostics) || 50, 1), 500);
    const severity = args.severity ? String(args.severity) : '';
    const candidates = [];
    for (const file of watchedState.keys()) {
      if (!languageForFile(file)) continue;
      let serverId = null;
      if (allServers || serverFilter) {
        const list = matchingRecipesForFile(file).list;
        if (serverFilter) {
          const hit = list.find((r) => serverFilter.has(r.id));
          if (hit) serverId = hit.id;
          else {
            const anyExplicit = [...serverFilter].find((id) => rs.some((r) => r.id === id && r.enabled && r.resolvedCommand));
            if (!anyExplicit) continue;
            serverId = list[0] ? list[0].id : anyExplicit;
          }
        } else {
          if (!list.length) continue;
          serverId = list[0].id;
        }
      } else {
        const infoP = languageForProjectFile(file);
        if (!infoP || !infoP.recipeMeta || !infoP.recipeMeta.enabled || !infoP.recipeMeta.resolvedCommand) continue;
        serverId = infoP.recipeMeta.id;
      }
      const rel = relFor(file, projectDir).split(path.sep).join('/');
      if (prefix && !(rel === prefix || rel.startsWith(prefix + '/'))) continue;
      if (pat && !rel.toLowerCase().includes(pat)) continue;
      candidates.push({ file, rel, server: serverId, depth: rel.split('/').length, len: rel.length });
    }
    candidates.sort((a, b) => (a.depth - b.depth) || (a.len - b.len) || a.rel.localeCompare(b.rel));
    const selected = candidates.slice(0, maxFiles);
    const counts = { error: 0, warning: 0, information: 0, hint: 0 };
    const files = [];
    const errors = [];
    let filesWithDiagnostics = 0;
    let totalDiagnostics = 0;
    for (const cand of selected) {
      try {
        if (allServers || (serverFilter && serverFilter.size > 1)) {
          const res = await diagnosticsAll({
            path: cand.file, severity, maxDiagnostics: 500, groupBySymbol: false,
            ...(serverFilter ? { servers: [...serverFilter] } : {}),
          });
          const shown = (res.diagnostics || []).slice(0, maxDiagnostics);
          files.push({
            file: res.file, relativePath: res.relativePath, server: cand.server,
            servers: res.servers, serverCount: res.serverCount,
            count: res.count, total: res.total, counts: res.counts || {}, diagnostics: shown,
          });
          totalDiagnostics += Number(res.count) || 0;
          if ((Number(res.count) || 0) > 0) filesWithDiagnostics += 1;
          for (const k of Object.keys(counts)) counts[k] += Number((res.counts && res.counts[k]) || 0);
        } else {
          const res = await diagnostics({ path: cand.file, severity, maxDiagnostics, groupBySymbol: false });
          files.push({ file: res.file, relativePath: res.relativePath, server: res.server, count: res.count, counts: res.counts || {}, diagnostics: res.diagnostics || [] });
          totalDiagnostics += Number(res.count) || 0;
          if ((Number(res.count) || 0) > 0) filesWithDiagnostics += 1;
          for (const k of Object.keys(counts)) counts[k] += Number((res.counts && res.counts[k]) || 0);
        }
      } catch (e) {
        errors.push({ file: cand.file, relativePath: cand.rel, error: e && e.message ? e.message : String(e) });
      }
    }
    return { ok: true, maxFiles, scanned: selected.length, candidateCount: candidates.length, truncated: candidates.length > maxFiles, filesWithDiagnostics, cleanFiles: files.length - filesWithDiagnostics, totalDiagnostics, counts, files, errors };
  }

  async function diagnosticsSummary(args) {
    args = args || {};
    const maxFiles = Math.min(Math.max(Number(args.maxFiles) || 100, 1), 200);
    const res = await workspaceDiagnostics({ ...args, allServers: args.allServers !== false, maxFiles, maxDiagnostics: 500 });
    const byServer = {};
    const byCode = {};
    const bySource = {};
    const topFiles = [];
    for (const f of res.files) {
      for (const d of f.diagnostics || []) {
        const srv = d.server || f.server || 'unknown';
        if (!byServer[srv]) byServer[srv] = { error: 0, warning: 0, information: 0, hint: 0, info: 0, total: 0 };
        byServer[srv][d.severity] = (byServer[srv][d.severity] || 0) + 1;
        byServer[srv].total += 1;
        const code = d.code == null ? '<none>' : String(d.code);
        byCode[code] = (byCode[code] || 0) + 1;
        const src = d.source || 'unknown';
        bySource[src] = (bySource[src] || 0) + 1;
      }
      if (Number(f.count) > 0) {
        topFiles.push({
          relativePath: f.relativePath, count: f.count, counts: f.counts || {},
          ...(f.servers ? { servers: f.servers.map((x) => x.server) } : { server: f.server }),
        });
      }
    }
    topFiles.sort((a, b) => b.count - a.count || a.relativePath.localeCompare(b.relativePath));
    const topCodes = Object.entries(byCode).map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)).slice(0, 50);
    return {
      ok: res.ok, maxFiles, scanned: res.scanned, candidateCount: res.candidateCount, truncated: res.truncated,
      filesWithDiagnostics: res.filesWithDiagnostics, cleanFiles: res.cleanFiles,
      totalDiagnostics: res.totalDiagnostics, counts: res.counts,
      byServer, bySource, byCode: topCodes, topFiles: topFiles.slice(0, 30), errors: res.errors,
    };
  }

  async function documentDiagnostic(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'diagnosticProvider', 'pull diagnostics');
    const cache = session.pullDiagnosticCache;
    const prev = cache.get(doc.key) || null;
    const params = { textDocument: { uri: doc.uri } };
    if (args.identifier != null && String(args.identifier) !== '') params.identifier = String(args.identifier);
    const previousResultId = args.previousResultId != null && String(args.previousResultId) !== ''
      ? String(args.previousResultId) : (args.previousResultId === false ? null : (prev && prev.resultId) || null);
    if (previousResultId) params.previousResultId = previousResultId;
    const res = await session.request('textDocument/diagnostic', params, Number(cfg.requestTimeoutMs) || 20000);
    const kind = res && res.kind === 'unchanged' ? 'unchanged' : 'full';
    let rawItems;
    if (kind === 'unchanged') {
      if (!prev || !Array.isArray(prev.rawItems)) throw new Error('LSP server returned unchanged diagnostics without a cached previous result for ' + relFor(file, projectDir));
      rawItems = prev.rawItems;
    } else rawItems = res && Array.isArray(res.items) ? res.items : [];
    const resultId = res && res.resultId != null ? String(res.resultId) : (previousResultId || (prev && prev.resultId) || null);
    cache.set(doc.key, { resultId, rawItems, identifier: params.identifier || null, version: doc.version, timestamp: Date.now() });
    const max = Math.min(Math.max(Number(args.maxDiagnostics) || 200, 1), 500);
    const diagnostics = rawItems.slice(0, max).map((d) => {
      const n = normalizeDiagnostic(d, file);
      if (n && Array.isArray(n.relatedInformation)) n.relatedInformation = n.relatedInformation.map((ri) => ({ ...ri, relativePath: ri.file ? relFor(ri.file, projectDir) : null }));
      return n;
    }).filter(Boolean);
    return {
      ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id, source: 'pull', kind,
      resultId, previousResultId,
      unchanged: kind === 'unchanged',
      count: diagnostics.length, total: rawItems.length, truncated: rawItems.length > max, diagnostics,
    };
  }

  async function definition(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const res = await session.request('textDocument/definition', { textDocument: { uri: doc.uri }, position });
    const rawList = Array.isArray(res) ? res : (res ? [res] : []);
    const locations = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
    return { ok: true, file, server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: locations.length, locations };
  }

  async function references(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const includeDeclaration = args.includeDeclaration !== false;
    const res = await session.request('textDocument/references', { textDocument: { uri: doc.uri }, position, context: { includeDeclaration } });
    const rawList = Array.isArray(res) ? res : (res ? [res] : []);
    const locations = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
    return { ok: true, file, server: recipe.id, includeDeclaration, position: { line: position.line + 1, character: position.character + 1 }, count: locations.length, locations };
  }

  async function hover(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const res = await session.request('textDocument/hover', { textDocument: { uri: doc.uri }, position });
    if (!res) return { ok: true, file, server: recipe.id, contents: '', empty: true };
    return {
      ok: true,
      file,
      server: recipe.id,
      contents: hoverToString(res.contents),
      ...(res.range ? { range: { startLine: res.range.start.line + 1, endLine: res.range.end.line + 1 }, rangeExact: normalizeRange1(res.range) } : {}),
    };
  }

  async function documentSymbols(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const rel = relFor(file, projectDir);
    const stat = fs.statSync(file);
    const docEntry = session.openDocs.get(doc.key);
    const text = docEntry ? docEntry.text : fs.readFileSync(file, 'utf8');
    const contentHash = crypto.createHash('sha1').update(text).digest('hex');
    const cached = args.noCache ? null : readSymbolCache(recipe.id, file, stat, contentHash);
    if (cached) {
      return {
        ok: true,
        file,
        relativePath: rel,
        server: recipe.id,
        count: cached.count,
        truncated: cached.truncated,
        cached: true,
        symbols: cached.symbols,
        symbolsFlat: cached.symbolsFlat,
      };
    }
    const res = await session.request('textDocument/documentSymbol', { textDocument: { uri: doc.uri } });
    const rawList = Array.isArray(res) ? res : [];
    const normalized = rawList.map((sym) => normalizeSymbol(sym, { projectDir, relativePath: rel })).filter(Boolean);
    const symbols = normalized.slice(0, MAX_RESULTS);
    const symbolsFlat = flattenSymbols(symbols, 500);
    const data = { file, relativePath: rel, server: recipe.id, count: symbols.length, truncated: rawList.length > MAX_RESULTS, symbols, symbolsFlat };
    writeSymbolCache(recipe.id, file, stat, contentHash, data);
    return {
      ok: true,
      file,
      relativePath: rel,
      server: recipe.id,
      ...data,
      cached: false,
    };
  }

  async function workspaceSymbols(args) {
    const query = String(args.query == null ? '' : args.query);
    const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
    await syncWatchedFiles();
    const rs = recipes();
    let targets;
    const allMode = args.all === true || String(args.server || '') === 'all';
    if (args.server && !allMode) {
      const r = rs.find((x) => x.id === String(args.server) && x.enabled);
      if (!r) throw new Error('LSP server not found or disabled: ' + args.server);
      if (!r.resolvedCommand) throw new Error('LSP server unavailable for ' + r.id + ': `' + r.command + '` not found' + (r.installHint ? ' — ' + r.installHint : ''));
      targets = [r];
    } else if (allMode) {
      targets = rs.filter((r) => r.enabled && r.resolvedCommand);
      if (!targets.length) throw new Error('No LSP servers available. Run lsp_status for install hints.');
    } else {
      const running = rs.filter((r) => r.enabled && sessions.has(r.id) && sessions.get(r.id).state === 'ready');
      if (running.length) targets = running;
      else {
        const available = rs.filter((r) => r.enabled && r.resolvedCommand);
        if (!available.length) throw new Error('No LSP servers available. Run lsp_status for install hints.');
        targets = [available[0]];
      }
    }
    const out = [];
    const perServer = [];
    for (const r of targets) {
      try {
        const s = await sessionFor(r);
        await s.start();
        let warmed = false;
        if (s.openDocs.size === 0) {
          const candidates = [];
          for (const file of watchedState.keys()) {
            const info = languageForFile(file);
            if (info && info.recipe === r.id) candidates.push({ file, info, rel: relFor(file, projectDir) });
          }
          candidates.sort((a, b) => (a.rel.split('/').length - b.rel.split('/').length) || (a.rel.length - b.rel.length) || a.rel.localeCompare(b.rel));
          if (candidates.length) {
            const pick = candidates[0];
            await s.ensureOpen(pick.file, pick.info.languageId);
            warmed = true;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
        let res = await s.request('workspace/symbol', { query }, Number(cfg.requestTimeoutMs) || 20000);
        if (query.length >= 2 && (!Array.isArray(res) || !res.length)) {
          // Some servers (TypeScript without tsconfig) only index opened documents.
          // Warm files containing the query string (bounded) and retry once.
          const maxScan = Math.min(Math.max(Number(cfg.workspaceScanFiles) || 800, 1), 5000);
          const needle = query.toLowerCase();
          const candidates = [];
          for (const file of watchedState.keys()) {
            const info = languageForFile(file);
            if (!info || info.recipe !== r.id) continue;
            const rel = relFor(file, projectDir);
            candidates.push({ file, info, rel, depth: rel.split('/').length, len: rel.length });
          }
          candidates.sort((a, b) => (a.depth - b.depth) || (a.len - b.len) || a.rel.localeCompare(b.rel));
          let openedMatch = 0;
          let scanned = 0;
          for (const cand of candidates) {
            if (scanned >= maxScan || openedMatch >= 8) break;
            const file = cand.file;
            const key = uriKey(fileToUri(file));
            if (s.openDocs.has(key)) { openedMatch += 1; continue; }
            scanned += 1;
            let text;
            try {
              const st = fs.statSync(file);
              if (!st.isFile() || st.size > 512 * 1024) continue;
              text = fs.readFileSync(file, 'utf8');
            } catch (_) { continue; }
            if (text.toLowerCase().includes(needle)) {
              try { await s.ensureOpen(file, cand.info.languageId); openedMatch += 1; } catch (_) { /* ignore */ }
            }
          }
          if (openedMatch) {
            await new Promise((resolve) => setTimeout(resolve, 200));
            res = await s.request('workspace/symbol', { query }, Number(cfg.requestTimeoutMs) || 20000);
          }
        } else if (warmed && (!Array.isArray(res) || !res.length)) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          res = await s.request('workspace/symbol', { query }, Number(cfg.requestTimeoutMs) || 20000);
        }
        const items = (Array.isArray(res) ? res : []).map((sym) => {
          if (!sym || typeof sym !== 'object') return null;
          const loc = sym.location ? normalizeLocation(sym.location) : null;
          const file = loc ? loc.file : '';
          return {
            server: r.id,
            name: sym.name,
            namePath: (sym.containerName ? String(sym.containerName) + '/' : '') + String(sym.name || ''),
            kind: sym.kind,
            kindName: kindName(sym.kind),
            containerName: sym.containerName || null,
            ...(loc || {}),
            ...(file ? { relativePath: relFor(file, projectDir) } : {}),
            ...(loc ? { line: loc.start.line, column: loc.start.character } : {}),
          };
        }).filter(Boolean);
        perServer.push({ server: r.id, count: items.length });
        for (const item of items) if (out.length < limit) out.push(item);
      } catch (e) {
        perServer.push({ server: r.id, error: e.message });
      }
    }
    return { ok: true, query, count: out.length, returned: out.length, servers: perServer, symbols: out };
  }

  async function implementation(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    if (!session.capabilities || (!session.capabilities.implementationProvider && !session.capabilities.declarationProvider)) {
      throw new Error('LSP server ' + recipe.id + ' does not support implementation');
    }
    const position = pos(args);
    const res = await session.request('textDocument/implementation', { textDocument: { uri: doc.uri }, position });
    const rawList = Array.isArray(res) ? res : (res ? [res] : []);
    const locations = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
    return { ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: locations.length, locations };
  }

  async function completion(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
    const params = { textDocument: { uri: doc.uri }, position };
    if (args.triggerCharacter) params.context = { triggerKind: 2, triggerCharacter: String(args.triggerCharacter) };
    const res = await session.request('textDocument/completion', params, Number(cfg.requestTimeoutMs) || 20000);
    const itemsRaw = Array.isArray(res) ? res : (res && Array.isArray(res.items) ? res.items : []);
    const items = itemsRaw.slice(0, limit).map((it) => {
      if (!it || typeof it !== 'object') return null;
      const out = {
        label: String(it.label || ''),
        kind: it.kind == null ? null : it.kind,
        detail: it.detail || null,
        documentation: it.documentation ? hoverToString(it.documentation) : null,
        insertText: it.insertText || null,
        sortText: it.sortText || null,
        filterText: it.filterText || null,
      };
      return out;
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: items.length, total: itemsRaw.length, truncated: itemsRaw.length > limit, isIncomplete: !!(res && res.isIncomplete), items };
  }

  async function signatureHelp(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const params = { textDocument: { uri: doc.uri }, position };
    const triggerKind = Number(args.triggerKind);
    const triggerCharacter = args.triggerCharacter != null ? String(args.triggerCharacter) : '';
    if ([1, 2, 3].includes(triggerKind) || triggerCharacter) {
      if (triggerCharacter && triggerCharacter.length !== 1) throw new Error('triggerCharacter must be a single character');
      params.context = {
        ...( [1, 2, 3].includes(triggerKind) ? { triggerKind } : {} ),
        ...(triggerCharacter ? { triggerCharacter } : {}),
        ...(typeof args.isRetrigger === 'boolean' ? { isRetrigger: args.isRetrigger } : {}),
      };
      if (args.activeSignatureHelp && typeof args.activeSignatureHelp === 'object') params.context.activeSignatureHelp = args.activeSignatureHelp;
    }
    const res = await session.request('textDocument/signatureHelp', params, Number(cfg.requestTimeoutMs) || 20000);
    if (!res) return { ok: true, file, server: recipe.id, ...(params.context ? { context: params.context } : {}), activeSignature: null, activeParameter: null, signatures: [] };
    const signatures = (Array.isArray(res.signatures) ? res.signatures : []).map((sig) => ({
      label: String(sig.label || ''),
      documentation: sig.documentation ? hoverToString(sig.documentation) : '',
      parameters: (Array.isArray(sig.parameters) ? sig.parameters : []).map((p) => ({
        label: p.label == null ? '' : p.label,
        documentation: p.documentation ? hoverToString(p.documentation) : '',
      })),
    }));
    return { ok: true, file, server: recipe.id, ...(params.context ? { context: params.context } : {}), activeSignature: res.activeSignature == null ? null : res.activeSignature, activeParameter: res.activeParameter == null ? null : res.activeParameter, signatures };
  }

  async function codeActions(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const r = args.range && typeof args.range === 'object' ? args.range : null;
    const range0 = r ? {
      start: { line: Math.max(0, Number(r.start && r.start.line != null ? r.start.line : (r.startLine != null ? r.startLine : position.line + 1)) - 1), character: Math.max(0, Number(r.start && r.start.character != null ? r.start.character : (r.startCharacter != null ? r.startCharacter : position.character + 1)) - 1) },
      end: { line: Math.max(0, Number(r.end && r.end.line != null ? r.end.line : (r.endLine != null ? r.endLine : position.line + 1)) - 1), character: Math.max(0, Number(r.end && r.end.character != null ? r.end.character : (r.endCharacter != null ? r.endCharacter : position.character + 1)) - 1) },
    } : { start: position, end: position };
    const params = {
      textDocument: { uri: doc.uri },
      range: range0,
      context: { diagnostics: Array.isArray(args.diagnostics) ? args.diagnostics : [], triggerKind: 1 },
    };
    if (args.only) params.context.only = [String(args.only)];
    const res = await session.request('textDocument/codeAction', params, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 50, 1), 100);
    const actions = rawList.slice(0, max).map((a) => {
      if (!a || typeof a !== 'object') return null;
      return {
        title: String(a.title || ''),
        kind: a.kind || null,
        isPreferred: !!a.isPreferred,
        hasEdit: !!(a.edit && (a.edit.changes || a.edit.documentChanges)),
        hasCommand: !!(a.command && a.command.command),
        disabled: a.disabled ? (typeof a.disabled === 'string' ? a.disabled : true) : false,
      };
    }).filter(Boolean);
    return { ok: true, file, server: recipe.id, previewOnly: true, count: actions.length, total: rawList.length, truncated: rawList.length > max, actions };
  }

  function normalizeTextEdit(edit, file) {
    if (!edit || typeof edit !== 'object') return null;
    const start = edit.range && edit.range.start;
    const end = edit.range && edit.range.end;
    if (!start || typeof start !== 'object' || !end || typeof end !== 'object') return null;
    const coord = (v, label) => {
      if (v == null) return 0;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0) throw new Error('invalid LSP text edit range: ' + label + ' must be a non-negative integer');
      return n;
    };
    const sl = coord(start.line, 'start.line') + 1;
    const sc = coord(start.character, 'start.character') + 1;
    const el = coord(end.line, 'end.line') + 1;
    const ec = coord(end.character, 'end.character') + 1;
    return {
      file,
      relativePath: relFor(file, projectDir),
      start: { line: sl, character: sc },
      end: { line: el, character: ec },
      newText: String(edit.newText == null ? '' : edit.newText),
    };
  }

  function normalizeWorkspaceEdit(edit) {
    const byFile = new Map();
    const operations = [];
    const changeAnnotations = {};
    let hasResourceOps = false;
    let resourceCount = 0;
    let editCount = 0;
    function add(uri, edits, asOperation) {
      if (!uri || !Array.isArray(edits)) return null;
      const file = uriToFile(uri);
      if (!byFile.has(file)) byFile.set(file, []);
      const normalized = [];
      for (const e of edits) {
        const ne = normalizeTextEdit(e, file);
        if (ne) { normalized.push(ne); byFile.get(file).push(ne); editCount += 1; }
      }
      if (asOperation) operations.push({ kind: 'text', file, uri: String(uri), edits: normalized });
      return normalized;
    }
    if (edit && edit.changes && typeof edit.changes === 'object') {
      for (const [uri, edits] of Object.entries(edit.changes)) add(uri, edits, false);
    }
    if (edit && Array.isArray(edit.documentChanges)) {
      for (const dc of edit.documentChanges) {
        if (!dc || typeof dc !== 'object') continue;
        if (dc.textDocument && Array.isArray(dc.edits)) {
          add(dc.textDocument.uri, dc.edits, true);
          continue;
        }
        if (dc.kind === 'create' || dc.kind === 'rename' || dc.kind === 'delete') {
          hasResourceOps = true;
          resourceCount += 1;
          const base = { kind: dc.kind, annotationId: dc.annotationId != null ? String(dc.annotationId) : null };
          const opts = dc.options && typeof dc.options === 'object' ? dc.options : {};
          base.overwrite = !!opts.overwrite;
          base.ignoreIfExists = !!opts.ignoreIfExists;
          base.ignoreIfNotExists = !!opts.ignoreIfNotExists;
          base.recursive = !!opts.recursive;
          if (dc.kind === 'rename') {
            if (!dc.oldUri || !dc.newUri) throw new Error('rename documentChange requires oldUri and newUri');
            base.file = uriToFile(dc.oldUri);
            base.newFile = uriToFile(dc.newUri);
            base.oldUri = String(dc.oldUri);
            base.newUri = String(dc.newUri);
          } else {
            if (!dc.uri) throw new Error(dc.kind + ' documentChange requires uri');
            base.file = uriToFile(dc.uri);
            base.uri = String(dc.uri);
          }
          operations.push(base);
        }
      }
    }
    if (edit && edit.changeAnnotations && typeof edit.changeAnnotations === 'object') {
      for (const [id, a] of Object.entries(edit.changeAnnotations)) {
        if (!a || typeof a !== 'object') continue;
        changeAnnotations[String(id)] = {
          label: String(a.label || '').slice(0, 200),
          ...(a.needsConfirmation === true ? { needsConfirmation: true } : {}),
          ...(a.description != null ? { description: String(a.description).slice(0, 500) } : {}),
        };
      }
    }
    const files = [];
    let totalEdits = 0;
    for (const [file, edits] of byFile.entries()) {
      if (!edits.length) continue;
      edits.sort((a, b) => (b.start.line - a.start.line) || (b.start.character - a.start.character));
      const real = safeRealpath(file);
      const allowed = isUnderRoot(real, realRoots, IS_WIN);
      totalEdits += edits.length;
      files.push({ file, relativePath: relFor(file, projectDir), allowed, edits });
    }
    const canReachRoot = (p) => {
      try {
        const abs = path.resolve(String(p));
        if (isUnderRoot(abs, realRoots, IS_WIN)) return true;
        let st; try { st = fs.lstatSync(abs); } catch (_) { st = null; }
        if (st) {
          if (st.isSymbolicLink()) return false;
          return isUnderRoot(safeRealpath(abs), realRoots, IS_WIN);
        }
        const parent = path.dirname(abs);
        if (!fs.existsSync(parent)) return false;
        return isUnderRoot(safeRealpath(parent), realRoots, IS_WIN);
      } catch (_) { return false; }
    };
    const resourceOperations = [];
    if (resourceCount) {
      for (const op of operations) {
        if (op.kind === 'text') continue;
        const out = {
          kind: op.kind, file: op.file, relativePath: relFor(op.file, projectDir), allowed: canReachRoot(op.file),
          overwrite: op.overwrite, ignoreIfExists: op.ignoreIfExists, ignoreIfNotExists: op.ignoreIfNotExists,
          ...(op.recursive ? { recursive: true } : {}),
          ...(op.annotationId ? { annotationId: op.annotationId } : {}),
        };
        if (op.newFile) {
          out.newFile = op.newFile;
          out.newRelativePath = relFor(op.newFile, projectDir);
          out.newAllowed = canReachRoot(op.newFile);
        }
        resourceOperations.push(out);
      }
    }
    const summary = { fileCount: files.length, editCount: totalEdits, files };
    if (hasResourceOps) {
      summary.resourceCount = resourceCount;
      summary.resourceOperations = resourceOperations;
      summary.operations = operations;
      if (Object.keys(changeAnnotations).length) summary.changeAnnotations = changeAnnotations;
    }
    return summary;
  }

  async function renamePreview(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const position = pos(args);
    const newName = String(args.newName || '').trim();
    if (!newName) throw new Error('newName is required');
    if (/[\r\n\u0000]/.test(newName)) throw new Error('newName must be a single-line identifier-like name');
    const renameCap = session.capabilities && session.capabilities.renameProvider;
    if (!renameCap) throw new Error('LSP server ' + recipe.id + ' does not support rename');
    if (renameCap && typeof renameCap === 'object' && renameCap.prepareProvider) {
      try {
        const prep = await session.request('textDocument/prepareRename', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
        if (prep == null) return { ok: false, previewOnly: true, applied: false, file, server: recipe.id, error: 'symbol is not renameable at this position' };
      } catch (_) { /* continue to rename request */ }
    }
    const res = await session.request('textDocument/rename', { textDocument: { uri: doc.uri }, position, newName }, Number(cfg.requestTimeoutMs) || 20000);
    const summary = normalizeWorkspaceEdit(res);
    const diffs = previewDiffsFor(summary.files);
    return {
      ok: true,
      previewOnly: true,
      applied: false,
      file,
      relativePath: relFor(file, projectDir),
      server: recipe.id,
      newName,
      ...summary,
      ...(diffs.length ? { diffs } : {}),
    };
  }

  async function formatPreview(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const params = {
      textDocument: { uri: doc.uri },
      options: { tabSize: Math.min(Math.max(Number(args.tabSize) || 2, 1), 16), insertSpaces: args.insertSpaces !== false },
    };
    const res = await session.request('textDocument/formatting', params, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const edits = rawList.map((e) => normalizeTextEdit(e, file)).filter(Boolean);
    return {
      ok: true,
      previewOnly: true,
      applied: false,
      file,
      relativePath: relFor(file, projectDir),
      server: recipe.id,
      editCount: edits.length,
      edits,
    };
  }

  function parseFormatRange(raw) {
    if (!raw || !raw.start || !raw.end) throw new Error('range {start:{line,character}, end:{line,character}} is required (1-based)');
    const pt = (p, label) => {
      const line = Number(p.line);
      const character = Number(p.character);
      if (!Number.isInteger(line) || line < 1 || !Number.isInteger(character) || character < 1) throw new Error(label + ' must use positive integer line/character (1-based)');
      return { line: line - 1, character: character - 1 };
    };
    const start = pt(raw.start, 'range.start');
    const end = pt(raw.end, 'range.end');
    if (end.line < start.line || (end.line === start.line && end.character < start.character)) throw new Error('range end must not precede range start');
    return { start, end };
  }
  function formatOptions(args) {
    return { tabSize: Math.min(Math.max(Number(args.tabSize) || 2, 1), 16), insertSpaces: args.insertSpaces !== false };
  }
  async function rangeFormattingPreview(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'documentRangeFormattingProvider', 'rangeFormatting');
    const range = parseFormatRange(args.range);
    const res = await session.request('textDocument/rangeFormatting', { textDocument: { uri: doc.uri }, range, options: formatOptions(args) }, Number(cfg.requestTimeoutMs) || 20000);
    const edits = (Array.isArray(res) ? res : []).map((e) => normalizeTextEdit(e, file)).filter(Boolean);
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file, projectDir), server: recipe.id,
      range: { start: { line: range.start.line + 1, character: range.start.character + 1 }, end: { line: range.end.line + 1, character: range.end.character + 1 } },
      editCount: edits.length, edits,
    };
  }
  async function onTypeFormattingPreview(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'documentOnTypeFormattingProvider', 'onTypeFormatting');
    const ch = String(args.ch == null ? '' : args.ch);
    if (ch.length !== 1) throw new Error('ch must be a single character trigger (e.g. ; or })');
    const position = pos(args);
    const res = await session.request('textDocument/onTypeFormatting', { textDocument: { uri: doc.uri }, position, ch, options: formatOptions(args) }, Number(cfg.requestTimeoutMs) || 20000);
    const edits = (Array.isArray(res) ? res : []).map((e) => normalizeTextEdit(e, file)).filter(Boolean);
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file, projectDir), server: recipe.id,
      triggerCharacter: ch,
      position: { line: position.line + 1, character: position.character + 1 },
      editCount: edits.length, edits,
    };
  }

  function matchLanguages(languages) {
    const wanted = new Set((Array.isArray(languages) ? languages : []).map((l) => String(l || '').trim().toLowerCase()).filter(Boolean));
    const out = [];
    for (const r of recipes()) {
      if (!r.enabled) continue;
      const hits = (r.languages || []).filter((l) => wanted.has(String(l).toLowerCase()));
      if (!hits.length) continue;
      const s = sessions.get(r.id);
      out.push({
        language: hits[0],
        languages: hits,
        server: r.id,
        name: r.name,
        available: !!r.resolvedCommand,
        binary: r.resolvedCommand || null,
        state: s ? s.state : 'stopped',
        installHint: r.installHint || (r.install && r.install.hint) || '',
        installer: r.install ? { kind: r.install.kind, supported: LSP_INSTALL_PROVIDERS.includes(r.install.kind), packages: r.install.packages || null, package: r.install.package || null, args: r.install.args || null, hint: r.install.hint || null, guide: r.install.kind === 'manual' ? getManualGuide(r.id) : null } : { kind: 'manual', supported: false, hint: r.installHint || '', guide: getManualGuide(r.id) },
      });
    }
    return out;
  }

  function lineStarts(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
    return starts;
  }
  function offsetFromPos(text, starts, pos) {
    const line = Number(pos && pos.line);
    const ch = Number(pos && pos.character);
    if (!Number.isInteger(line) || !Number.isInteger(ch) || line < 0 || ch < 0) throw new Error('invalid edit position (line/character must be non-negative integers)');
    if (line >= starts.length) throw new Error('edit position line out of range');
    const lineStart = starts[line];
    let lineEnd = line + 1 < starts.length ? starts[line + 1] - 1 : text.length;
    if (line + 1 < starts.length && lineEnd > lineStart && text[lineEnd - 1] === '\r') lineEnd -= 1;
    if (ch > lineEnd - lineStart) throw new Error('edit position character out of range');
    return lineStart + ch;
  }
  function openDocSnapshotFor(file) {
    const key = uriKey(fileToUri(file));
    for (const sess of sessions.values()) {
      const direct = sess.openDocs.get(key);
      if (direct) return direct;
      for (const doc of sess.openDocs.values()) {
        try { if (path.resolve(doc.filePath).toLowerCase() === path.resolve(file).toLowerCase()) return doc; } catch (_) { /* ignore */ }
      }
    }
    return null;
  }
  async function applyWorkspaceEdit(summary) {
    if (!allowWrite) throw new Error('LSP apply is disabled: set adapters.lsp.allowWrite=true to apply edits (preview is the default)');
    if (!summary || typeof summary !== 'object') throw new Error('no workspace edit to apply');
    const keyOf = (p) => { const abs = path.resolve(String(p)); return IS_WIN ? abs.toLowerCase() : abs; };
    const ops = [];
    if (Array.isArray(summary.operations) && summary.operations.length) {
      for (const op of summary.operations) {
        if (!op || typeof op !== 'object') continue;
        if (op.kind === 'text') ops.push({ kind: 'text', file: op.file, uri: op.uri, edits: Array.isArray(op.edits) ? op.edits.map((e) => ({ ...e })) : [] });
        else ops.push({ ...op });
      }
    } else {
      for (const f of (Array.isArray(summary.files) ? summary.files : [])) {
        const file = path.resolve(String((f && f.file) || ''));
        if (f && f.create === true) ops.push({ kind: 'create', file, overwrite: false, ignoreIfExists: false });
        ops.push({ kind: 'text', file, edits: Array.isArray(f && f.edits) ? f.edits : [] });
      }
      for (const op of (Array.isArray(summary.resourceOperations) ? summary.resourceOperations : [])) {
        if (op && typeof op === 'object') ops.push({ ...op });
      }
    }
    if (!ops.length) throw new Error('no workspace edit operations to apply');

    const originals = new Map();
    const vfiles = new Map();
    let editCount = 0;
    let executedResources = 0;
    const editCountByKey = new Map();

    function loadOriginal(rawAbs) {
      const absIn = path.resolve(String(rawAbs));
      const inKey = keyOf(absIn);
      if (originals.has(inKey)) return originals.get(inKey);
      let lst = null;
      try { lst = fs.lstatSync(absIn); } catch (_) { lst = null; }
      if (lst) {
        if (lst.isSymbolicLink()) throw new Error('refusing to edit symlink target: ' + absIn);
        if (!lst.isFile()) throw new Error('edit target is not a regular file: ' + absIn);
        if (lst.nlink > 1) throw new Error('refusing to edit hardlinked target: ' + absIn);
        if (lst.size > MAX_EDIT_FILE_BYTES) throw new Error('edit target too large (max ' + MAX_EDIT_FILE_BYTES + ' bytes): ' + absIn);
        const real = safeRealpath(absIn);
        if (!isUnderRoot(real, realRoots, IS_WIN)) throw new Error('refusing to edit path outside allowed roots: ' + absIn);
        const key = keyOf(real);
        if (originals.has(key)) return originals.get(key);
        let content;
        try { content = fs.readFileSync(real, 'utf8'); } catch (_) { throw new Error('cannot read edit target: ' + relFor(real, projectDir)); }
        const orig = { key, abs: real, relativePath: relFor(real, projectDir), existed: true, content, mode: lst.mode & 0o777 };
        originals.set(inKey, orig);
        originals.set(key, orig);
        return orig;
      }
      const parent = path.dirname(absIn);
      if (!fs.existsSync(parent)) throw new Error('target directory does not exist: ' + parent);
      let pst; try { pst = fs.lstatSync(parent); } catch (_) { pst = null; }
      if (!pst || pst.isSymbolicLink() || !pst.isDirectory()) throw new Error('target parent is not a regular directory: ' + parent);
      const realParent = safeRealpath(parent);
      if (!isUnderRoot(realParent, realRoots, IS_WIN)) throw new Error('refusing to edit path outside allowed roots: ' + absIn);
      const abs = path.join(realParent, path.basename(absIn));
      const key = keyOf(abs);
      if (originals.has(key)) return originals.get(key);
      const orig = { key, abs, relativePath: relFor(abs, projectDir), existed: false, content: '', mode: null };
      originals.set(key, orig);
      originals.set(inKey, orig);
      return orig;
    }

    function ensureVirtual(rawPath) {
      const orig = loadOriginal(rawPath);
      if (vfiles.has(orig.key)) return vfiles.get(orig.key);
      const v = { key: orig.key, abs: orig.abs, relativePath: orig.relativePath, exists: orig.existed, content: orig.content, mode: orig.mode, original: orig };
      vfiles.set(orig.key, v);
      return v;
    }

    const executed = [];
    for (const op of ops) {
      if (op.kind === 'text') {
        const filePath = path.resolve(String(op.uri ? uriToFile(op.uri) : op.file || ''));
        const v = ensureVirtual(filePath);
        if (!v.exists) throw new Error('edit target file not found: ' + relFor(v.abs, projectDir));
        const edits = Array.isArray(op.edits) ? op.edits : [];
        if (!edits.length) continue;
        if (v.original.existed && v.content === v.original.content) {
          const snap = openDocSnapshotFor(v.abs);
          if (snap && snap.text !== v.original.content) throw new Error('stale LSP document snapshot for ' + v.relativePath + ' (file changed on disk; re-run the tool)');
        }
        const next = applyEditsForPreview(v.content, edits, v.relativePath);
        if (Buffer.byteLength(next, 'utf8') > MAX_EDIT_FILE_BYTES) throw new Error('edited result too large (max ' + MAX_EDIT_FILE_BYTES + ' bytes): ' + v.relativePath);
        v.content = next;
        v.exists = true;
        if (!v.mode) v.mode = 0o644;
        editCount += edits.length;
        editCountByKey.set(v.key, (editCountByKey.get(v.key) || 0) + edits.length);
        executed.push({ kind: 'text', file: v.abs, relativePath: v.relativePath, edits: edits.length });
      } else if (op.kind === 'create') {
        const filePath = path.resolve(String(op.uri ? uriToFile(op.uri) : op.file || ''));
        const v = ensureVirtual(filePath);
        if (v.exists) {
          if (op.overwrite) {
            v.content = '';
            if (!v.mode) v.mode = 0o644;
            executedResources += 1;
            executed.push({ kind: 'create', action: 'replaced', file: v.abs, relativePath: v.relativePath });
          } else if (op.ignoreIfExists) {
            executed.push({ kind: 'create', action: 'skipped', file: v.abs, relativePath: v.relativePath });
          } else {
            throw new Error('file already exists: ' + relFor(v.abs, projectDir));
          }
        } else {
          v.exists = true;
          v.content = '';
          v.mode = 0o644;
          executedResources += 1;
          executed.push({ kind: 'create', action: 'created', file: v.abs, relativePath: v.relativePath });
        }
      } else if (op.kind === 'rename') {
        const oldPath = path.resolve(String(op.oldUri ? uriToFile(op.oldUri) : op.file || ''));
        const newPath = path.resolve(String(op.newUri ? uriToFile(op.newUri) : op.newFile || ''));
        const oldV = ensureVirtual(oldPath);
        if (!oldV.exists) throw new Error('rename source file not found: ' + relFor(oldV.abs, projectDir));
        const newV = ensureVirtual(newPath);
        if (oldV.key === newV.key) throw new Error('rename source and target are the same file');
        if (newV.exists) {
          if (!op.overwrite) {
            if (op.ignoreIfExists) { executed.push({ kind: 'rename', action: 'skipped', file: oldV.abs, newFile: newV.abs }); continue; }
            throw new Error('rename target already exists: ' + relFor(newV.abs, projectDir));
          }
        }
        newV.exists = true;
        newV.content = oldV.content;
        newV.mode = oldV.mode || 0o644;
        oldV.exists = false;
        oldV.content = '';
        oldV.mode = null;
        executedResources += 1;
        executed.push({ kind: 'rename', action: 'renamed', file: oldV.abs, relativePath: oldV.relativePath, newFile: newV.abs, newRelativePath: newV.relativePath });
      } else if (op.kind === 'delete') {
        const filePath = path.resolve(String(op.uri ? uriToFile(op.uri) : op.file || ''));
        const v = ensureVirtual(filePath);
        if (!v.exists) {
          if (op.ignoreIfNotExists) { executed.push({ kind: 'delete', action: 'skipped', file: v.abs, relativePath: v.relativePath }); continue; }
          throw new Error('delete target file not found: ' + relFor(v.abs, projectDir));
        }
        v.exists = false;
        v.content = '';
        v.mode = null;
        executedResources += 1;
        executed.push({ kind: 'delete', action: 'deleted', file: v.abs, relativePath: v.relativePath });
      } else {
        throw new Error('unsupported WorkspaceEdit operation: ' + op.kind);
      }
    }

    const uniqueOriginals = [...new Set(originals.values())];
    const changed = [];
    for (const v of vfiles.values()) {
      const orig = v.original;
      if (v.exists) {
        const finalMode = v.mode || 0o644;
        if (!orig.existed || v.content !== orig.content || finalMode !== (orig.mode || 0o644)) {
          changed.push({ action: orig.existed ? 'update' : 'create', key: v.key, abs: v.abs, relativePath: relFor(v.abs, projectDir), content: v.content, mode: finalMode, original: orig });
        }
      } else if (orig.existed) {
        changed.push({ action: 'delete', key: v.key, abs: orig.abs, relativePath: relFor(orig.abs, projectDir), original: orig });
      }
    }
    for (const orig of uniqueOriginals) {
      let lst = null;
      try { lst = fs.lstatSync(orig.abs); } catch (_) { lst = null; }
      if (orig.existed) {
        if (!lst || lst.isSymbolicLink() || !lst.isFile() || lst.nlink > 1) throw new Error('edit target changed before write: ' + orig.relativePath);
        if (lst.size > MAX_EDIT_FILE_BYTES) throw new Error('edit target too large before write: ' + orig.relativePath);
        const real = safeRealpath(orig.abs);
        if (!isUnderRoot(real, realRoots, IS_WIN)) throw new Error('edit target moved outside allowed roots: ' + orig.relativePath);
        let now; try { now = fs.readFileSync(orig.abs, 'utf8'); } catch (_) { throw new Error('cannot re-read edit target: ' + orig.relativePath); }
        if (now !== orig.content) throw new Error('file changed while applying edits: ' + orig.relativePath);
      } else if (lst) {
        throw new Error('refusing to overwrite existing file while creating: ' + orig.relativePath);
      }
    }
    const writes = changed.filter((c) => c.action !== 'delete');
    const deletes = changed.filter((c) => c.action === 'delete');
    try {
      for (const c of writes) writeFileAtomicSync(c.abs, c.content, { encoding: 'utf8', mode: c.mode });
      for (const c of deletes) {
        let lst = null; try { lst = fs.lstatSync(c.abs); } catch (_) { lst = null; }
        if (!lst) continue;
        if (lst.isSymbolicLink() || !lst.isFile() || lst.nlink > 1) throw new Error('delete target changed before write: ' + c.relativePath);
        fs.unlinkSync(c.abs);
      }
    } catch (e) {
      for (const orig of uniqueOriginals) {
        try {
          if (orig.existed) writeFileAtomicSync(orig.abs, orig.content, { encoding: 'utf8', mode: orig.mode });
          else { try { fs.unlinkSync(orig.abs); } catch (_) { /* ignore */ } }
        } catch (_) { /* best-effort rollback */ }
      }
      throw e;
    }
    const changedPaths = changed.map((c) => c.abs);
    if (changedPaths.length) closeDocsForFiles(changedPaths);
    const watchChanges = [];
    for (const c of changed) {
      if (c.action === 'delete') watchChanges.push({ uri: fileToUri(c.abs), type: 3 });
      else if (c.action === 'create') watchChanges.push({ uri: fileToUri(c.abs), type: 1 });
      else watchChanges.push({ uri: fileToUri(c.abs), type: 2 });
    }
    if (watchChanges.length) {
      for (const sess of sessions.values()) if (sess.state === 'ready') sess.notifyWatchedFileChanges(watchChanges);
    }
    if (watchedInitialized) {
      for (const c of changed) {
        if (c.action === 'delete') watchedState.delete(c.abs);
        else { try { watchedState.set(c.abs, fs.statSync(c.abs).mtimeMs); } catch (_) { /* ignore */ } }
      }
    }
    const outputFiles = changed.map((c) => ({
      file: c.abs, relativePath: relFor(c.abs, projectDir), action: c.action, edits: editCountByKey.get(c.key) || 0,
      ...(c.action === 'delete' ? {} : { bytes: Buffer.byteLength(c.content, 'utf8') }),
    }));
    return { applied: true, fileCount: changed.length, editCount, resourceCount: executedResources, files: outputFiles, operations: executed };
  }

  function applyEditsForPreview(original, edits, label) {
    const starts = lineStarts(original);
    const prepared = (edits || []).map((e) => {
      const start = offsetFromPos(original, starts, { line: e.start.line - 1, character: e.start.character - 1 });
      const end = offsetFromPos(original, starts, { line: e.end.line - 1, character: e.end.character - 1 });
      if (end < start) throw new Error('invalid edit range in ' + label);
      return { start, end, newText: String(e.newText == null ? '' : e.newText) };
    }).sort((a, b) => b.start - a.start || b.end - a.end);
    let next = original;
    let lastStart = Infinity;
    for (const e of prepared) {
      if (e.end > lastStart) throw new Error('overlapping edits in ' + label);
      next = next.slice(0, e.start) + e.newText + next.slice(e.end);
      lastStart = e.start;
    }
    return next;
  }

  function makeUnifiedDiff(label, before, after, context = 2) {
    if (before === after) return '';
    const a = before.split(/\r?\n/);
    const b = after.split(/\r?\n/);
    if (a.length * b.length > 400000) {
      return '--- a/' + label + '\n+++ b/' + label + '\n@@ (diff omitted: too many lines; lines before=' + a.length + ', after=' + b.length + ') @@';
    }
    const n = a.length, m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push({ t: ' ', v: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', v: a[i] }); i++; }
      else { ops.push({ t: '+', v: b[j] }); j++; }
    }
    while (i < n) ops.push({ t: '-', v: a[i++] });
    while (j < m) ops.push({ t: '+', v: b[j++] });
    const changed = [];
    for (let k = 0; k < ops.length; k++) if (ops[k].t !== ' ') changed.push(k);
    if (!changed.length) return '';
    const ranges = [];
    let start = Math.max(0, changed[0] - context), end = Math.min(ops.length - 1, changed[0] + context);
    for (const k of changed.slice(1)) {
      const s0 = Math.max(0, k - context);
      if (s0 <= end + 1) end = Math.min(ops.length - 1, k + context);
      else { ranges.push([start, end]); start = s0; end = Math.min(ops.length - 1, k + context); }
    }
    ranges.push([start, end]);
    let out = '--- a/' + label + '\n+++ b/' + label + '\n';
    for (const [s0, e0] of ranges) {
      let aLine = 1, bLine = 1;
      for (let k = 0; k < s0; k++) { if (ops[k].t !== '+') aLine++; if (ops[k].t !== '-') bLine++; }
      let aCount = 0, bCount = 0;
      for (let k = s0; k <= e0; k++) { if (ops[k].t !== '+') aCount++; if (ops[k].t !== '-') bCount++; }
      out += '@@ -' + aLine + ',' + aCount + ' +' + bLine + ',' + bCount + ' @@\n';
      for (let k = s0; k <= e0; k++) out += ops[k].t + ops[k].v + '\n';
    }
    if (out.length > 12000) return out.slice(0, 12000) + '\n...diff truncated';
    return out;
  }

  function previewDiffsFor(files, maxFiles = 12) {
    const diffs = [];
    const seen = new Set();
    for (const entry of files || []) {
      if (diffs.length >= maxFiles) break;
      const file = path.resolve(String(entry && entry.file || ''));
      const key = IS_WIN ? file.toLowerCase() : file;
      if (seen.has(key)) continue;
      seen.add(key);
      let lst; try { lst = fs.lstatSync(file); } catch (_) { continue; }
      if (!lst.isFile() || lst.isSymbolicLink() || lst.nlink > 1 || lst.size > MAX_EDIT_FILE_BYTES) continue;
      const real = safeRealpath(file);
      if (!isUnderRoot(real, realRoots, IS_WIN)) continue;
      if (!Array.isArray(entry.edits) || !entry.edits.length) continue;
      let original; try { original = fs.readFileSync(real, 'utf8'); } catch (_) { continue; }
      let next;
      try { next = applyEditsForPreview(original, entry.edits, relFor(real)); }
      catch (e) { diffs.push({ file: real, relativePath: relFor(real), error: e.message }); continue; }
      const diff = makeUnifiedDiff(relFor(real), original, next);
      if (diff) diffs.push({ file: real, relativePath: relFor(real), diff });
    }
    return diffs;
  }

  function closeDocsForFiles(files) {
    const wanted = new Set();
    for (const f of files || []) {
      try { const real = safeRealpath(path.resolve(String(f))); wanted.add(IS_WIN ? real.toLowerCase() : real); } catch (_) { /* ignore */ }
      try { const abs = path.resolve(String(f)); wanted.add(IS_WIN ? abs.toLowerCase() : abs); } catch (_) { /* ignore */ }
    }
    if (!wanted.size) return;
    for (const sess of sessions.values()) {
      for (const [k, doc] of [...sess.openDocs.entries()]) {
        let dp = null; try { dp = IS_WIN ? safeRealpath(doc.filePath).toLowerCase() : safeRealpath(doc.filePath); } catch (_) { /* ignore */ }
        let dpAbs = null; try { dpAbs = IS_WIN ? path.resolve(doc.filePath).toLowerCase() : path.resolve(doc.filePath); } catch (_) { /* ignore */ }
        const kk = IS_WIN ? String(k).toLowerCase() : String(k);
        if ((dp && wanted.has(dp)) || (dpAbs && wanted.has(dpAbs)) || wanted.has(kk)) {
          try { if (sess.connection && sess.state === 'ready') sess.connection.notify('textDocument/didClose', { textDocument: { uri: doc.uri } }); } catch (_) { /* ignore */ }
          sess.openDocs.delete(k);
          sess.diagnostics.delete(k);
          if (sess.pullDiagnosticCache) sess.pullDiagnosticCache.delete(k);
          if (sess.semanticTokensCache) sess.semanticTokensCache.delete(k);
        }
      }
    }
  }

  function snapshotTextFiles(files) {
    const snapshots = [];
    const seen = new Set();
    for (const raw of files || []) {
      const file = path.resolve(String(raw || ''));
      let lst; try { lst = fs.lstatSync(file); } catch (_) { continue; }
      if (!lst.isFile() || lst.isSymbolicLink() || lst.nlink > 1 || lst.size > MAX_EDIT_FILE_BYTES) continue;
      const real = safeRealpath(file);
      if (!isUnderRoot(real, realRoots, IS_WIN)) continue;
      const key = IS_WIN ? real.toLowerCase() : real;
      if (seen.has(key)) continue;
      seen.add(key);
      try { snapshots.push({ file: real, relativePath: relFor(real), content: fs.readFileSync(real, 'utf8'), mode: lst.mode & 0o777 }); } catch (_) { /* skip */ }
    }
    return snapshots;
  }

  function summaryTouchedPaths(summary) {
    const paths = new Set();
    for (const f of (summary.files || [])) if (f && f.file) paths.add(path.resolve(String(f.file)));
    for (const op of (summary.operations || [])) {
      if (!op || typeof op !== 'object') continue;
      const p1 = op.file || (op.uri ? uriToFile(op.uri) : null) || (op.oldUri ? uriToFile(op.oldUri) : null);
      const p2 = op.newFile || (op.newUri ? uriToFile(op.newUri) : null);
      if (p1) paths.add(path.resolve(String(p1)));
      if (p2) paths.add(path.resolve(String(p2)));
    }
    for (const op of (summary.resourceOperations || [])) {
      if (!op || typeof op !== 'object') continue;
      if (op.file) paths.add(path.resolve(String(op.file)));
      if (op.newFile) paths.add(path.resolve(String(op.newFile)));
    }
    return [...paths];
  }

  function snapshotPaths(paths) {
    const out = [];
    const seen = new Set();
    for (const raw of paths || []) {
      const absIn = path.resolve(String(raw || ''));
      const keyIn = IS_WIN ? absIn.toLowerCase() : absIn;
      if (seen.has(keyIn)) continue;
      seen.add(keyIn);
      let lst = null; try { lst = fs.lstatSync(absIn); } catch (_) { lst = null; }
      if (!lst) {
        out.push({ file: absIn, relativePath: relFor(absIn, projectDir), existed: false });
        continue;
      }
      if (lst.isSymbolicLink() || !lst.isFile() || lst.nlink > 1 || lst.size > MAX_EDIT_FILE_BYTES) continue;
      const real = safeRealpath(absIn);
      if (!isUnderRoot(real, realRoots, IS_WIN)) continue;
      const key = IS_WIN ? real.toLowerCase() : real;
      if (seen.has(key) && key !== keyIn) continue;
      seen.add(key);
      try { out.push({ file: real, relativePath: relFor(real, projectDir), existed: true, content: fs.readFileSync(real, 'utf8'), mode: lst.mode & 0o777 }); } catch (_) { /* skip */ }
    }
    return out;
  }

  function restorePathSnapshots(snapshots) {
    const touched = [];
    for (const snap of snapshots || []) {
      try {
        if (snap.existed) writeFileAtomicSync(snap.file, snap.content, { encoding: 'utf8', mode: snap.mode });
        else { try { if (fs.existsSync(snap.file)) fs.unlinkSync(snap.file); } catch (_) { /* ignore */ } }
        touched.push(snap.file);
      } catch (_) { /* best-effort */ }
    }
    closeDocsForFiles(touched);
    for (const file of touched) {
      const exists = fs.existsSync(file);
      if (watchedInitialized) {
        if (exists) { try { watchedState.set(file, fs.statSync(file).mtimeMs); } catch (_) { /* ignore */ } }
        else watchedState.delete(file);
      }
      const ch = [{ uri: fileToUri(file), type: exists ? 2 : 3 }];
      for (const sess of sessions.values()) if (sess.state === 'ready') sess.notifyWatchedFileChanges(ch);
    }
    return touched;
  }

  function restoreSnapshots(snapshots) {
    const restored = [];
    for (const snap of snapshots || []) {
      try { writeFileAtomicSync(snap.file, snap.content, { encoding: 'utf8', mode: snap.mode }); restored.push(snap.file); } catch (_) { /* best-effort */ }
    }
    closeDocsForFiles(restored);
    for (const file of restored) {
      if (watchedInitialized) { try { watchedState.set(file, fs.statSync(file).mtimeMs); } catch (_) { /* ignore */ } }
      const ch = [{ uri: fileToUri(file), type: 2 }];
      for (const sess of sessions.values()) if (sess.state === 'ready') sess.notifyWatchedFileChanges(ch);
    }
    return restored;
  }

  async function captureDiagnosticBaseline(files) {
    const baseline = new Map();
    const seen = new Set();
    let checked = 0;
    for (const raw of files || []) {
      if (checked >= 20) break;
      const file = path.resolve(String(raw || ''));
      const key = IS_WIN ? file.toLowerCase() : file;
      if (seen.has(key)) continue;
      seen.add(key);
      let st; try { st = fs.lstatSync(file); } catch (_) { continue; }
      if (!st.isFile()) continue;
      try {
        const res = await diagnostics({ path: file, maxDiagnostics: 500, groupBySymbol: false });
        baseline.set(file, { errors: Number((res.counts && res.counts.error) || 0), counts: res.counts, server: res.server });
        checked += 1;
      } catch (_) { /* unsupported/language server unavailable: skip baseline */ }
    }
    return baseline;
  }

  async function verifyAppliedDiagnostics(files, baseline) {
    const out = [];
    let newErrors = 0;
    const seen = new Set();
    for (const raw of files || []) {
      const file = path.resolve(String(raw || ''));
      const key = IS_WIN ? file.toLowerCase() : file;
      if (seen.has(key) || !baseline.has(file)) continue;
      seen.add(key);
      try {
        const res = await diagnostics({ path: file, maxDiagnostics: 500, groupBySymbol: false });
        const errors = Number((res.counts && res.counts.error) || 0);
        const before = baseline.get(file).errors;
        const delta = errors - before;
        if (delta > 0) newErrors += delta;
        out.push({
          file, relativePath: relFor(file, projectDir), server: res.server,
          beforeErrors: before, afterErrors: errors, deltaErrors: delta, counts: res.counts,
          diagnostics: (res.diagnostics || []).filter((d) => d.severity === 'error').slice(0, 10),
        });
      } catch (e) {
        out.push({ file, relativePath: relFor(file, projectDir), error: e && e.message ? e.message : String(e) });
      }
    }
    return { checked: out.length, newErrors, files: out };
  }

  async function applyWithOptionalVerification(summary, args) {
    const wantVerify = args.verify === true || args.rollbackOnNewErrors === true;
    const paths = summaryTouchedPaths(summary);
    let snapshots = [];
    let baseline = null;
    if (wantVerify) {
      snapshots = snapshotPaths(paths);
      baseline = await captureDiagnosticBaseline(paths);
    }
    const applied = await applyWorkspaceEdit(summary);
    if (!wantVerify) return { applied: true, rolledBack: false, appliedSummary: applied };
    const verification = await verifyAppliedDiagnostics(paths, baseline);
    if (args.rollbackOnNewErrors === true && verification.newErrors > 0) {
      const restored = restorePathSnapshots(snapshots);
      verification.rolledBack = true;
      verification.restoredFiles = snapshots.filter((s) => s.existed).map((s) => s.relativePath);
      return {
        applied: false, rolledBack: true, appliedSummary: applied, verification,
        rolledBackReason: 'new LSP errors after apply (' + verification.newErrors + '); restored ' + restored.length + ' path(s)',
      };
    }
    return { applied: true, rolledBack: false, appliedSummary: applied, verification };
  }

  async function rename(args) {
    const preview = await renamePreview(args);
    if (preview.ok === false) return preview;
    if (args.apply !== true) return preview;
    const out = await applyWithOptionalVerification(preview, args);
    return {
      ...preview, previewOnly: false, applied: out.applied, rolledBack: !!out.rolledBack,
      ...(out.rolledBack ? { rolledBackReason: out.rolledBackReason } : {}),
      appliedSummary: out.appliedSummary,
      ...(out.verification ? { verification: out.verification } : {}),
    };
  }

  async function formatDocument(args) {
    const preview = await formatPreview(args);
    if (args.apply !== true) return preview;
    if (!preview.edits || !preview.edits.length) return { ...preview, previewOnly: false, applied: true, appliedSummary: { applied: true, fileCount: 0, editCount: 0, files: [] } };
    const applied = await applyWorkspaceEdit({ files: [{ file: preview.file, relativePath: preview.relativePath, edits: preview.edits }] });
    return { ...preview, previewOnly: false, applied: true, appliedSummary: applied };
  }

  function parseActionRange(raw) {
    if (!raw || typeof raw !== 'object' || !raw.start || !raw.end) throw new Error('code action range must be {start:{line,character}, end:{line,character}} (1-based)');
    const p = (o, label) => {
      const line = Number(o.line), character = Number(o.character);
      if (!Number.isInteger(line) || line < 1 || !Number.isInteger(character) || character < 1) throw new Error('range.' + label + ' must use positive 1-based line/character');
      return { line: line - 1, character: character - 1 };
    };
    const start = p(raw.start, 'start'), end = p(raw.end, 'end');
    if (end.line < start.line || (end.line === start.line && end.character < start.character)) throw new Error('range end must not precede range start');
    return { start, end };
  }

  async function codeActionApply(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const range0 = args.range ? parseActionRange(args.range) : null;
    const position = range0 && args.line == null ? range0.start : pos(args);
    const actionRange = range0 || { start: position, end: position };
    const only = Array.isArray(args.only) ? args.only.map(String) : (args.only ? [String(args.only)] : null);
    const params = {
      textDocument: { uri: doc.uri },
      range: actionRange,
      context: { diagnostics: Array.isArray(args.diagnostics) ? args.diagnostics : [], triggerKind: Number(args.triggerKind) || 1 },
    };
    if (only && only.length) params.context.only = only;
    const res = await session.request('textDocument/codeAction', params, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    if (!rawList.length) throw new Error('no code actions available at this position/range');
    let action = null;
    if (args.title) {
      const wanted = String(args.title).toLowerCase();
      action = rawList.find((a) => a && String(a.title || '').toLowerCase() === wanted) || rawList.find((a) => a && String(a.title || '').toLowerCase().includes(wanted));
    } else {
      const index = Number.isInteger(Number(args.index)) ? Number(args.index) : 0;
      action = rawList[index];
    }
    if (!action) throw new Error('code action not found');
    let resolved = false;
    const cap = session.capabilities && session.capabilities.codeActionProvider;
    if (args.resolve !== false && action.data !== undefined && cap && typeof cap === 'object' && cap.resolveProvider) {
      try {
        const rr = await session.request('codeAction/resolve', action, Number(cfg.requestTimeoutMs) || 20000);
        if (rr && typeof rr === 'object') { action = { ...action, ...rr }; resolved = true; }
      } catch (_) { /* keep unresolved action; report below if no edit */ }
    }
    const base = {
      ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id,
      action: action.title || '', kind: action.kind || null, resolved,
      range: { start: { line: actionRange.start.line + 1, character: actionRange.start.character + 1 }, end: { line: actionRange.end.line + 1, character: actionRange.end.character + 1 } },
    };
    if (!action.edit || (!action.edit.changes && !action.edit.documentChanges)) {
      return { ...base, ok: false, previewOnly: true, applied: false, error: 'selected code action only provides a server command; Marina does not run executeCommand' };
    }
    const summary = normalizeWorkspaceEdit(action.edit);
    const diffs = previewDiffsFor(summary.files);
    if (args.apply !== true) {
      return { ...base, previewOnly: true, applied: false, ...summary, ...(diffs.length ? { diffs } : {}) };
    }
    const out = await applyWithOptionalVerification(summary, args || {});
    return {
      ...base, previewOnly: false, applied: out.applied, rolledBack: !!out.rolledBack, ...summary,
      ...(diffs.length ? { diffs } : {}),
      ...(out.rolledBack ? { rolledBackReason: out.rolledBackReason } : {}),
      appliedSummary: out.appliedSummary,
      ...(out.verification ? { verification: out.verification } : {}),
    };
  }

  async function organizeImports(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    try {
      const res = await codeActionApply({ ...args, range: args.range || (args.line != null ? undefined : { start: { line: 1, character: 1 }, end: { line: 1, character: 1 } }), only: args.only ? (Array.isArray(args.only) ? args.only : [String(args.only)]) : ['source.organizeImports'] });
      return { ...res, refactor: 'organizeImports' };
    } catch (e) {
      if (/no code actions available/i.test(String(e && e.message || e))) {
        return { ok: true, previewOnly: args.apply !== true, applied: false, file, relativePath: relFor(file, projectDir), actionCount: 0, editCount: 0, files: [], note: 'server returned no organize-imports code action' };
      }
      throw e;
    }
  }

  async function fixAll(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const range0 = args.range ? parseActionRange(args.range) : (args.line != null ? { start: pos(args), end: pos(args) } : { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } });
    const only = Array.isArray(args.only) ? args.only.map(String) : (args.only ? [String(args.only)] : ['source.fixAll']);
    const params = { textDocument: { uri: doc.uri }, range: range0, context: { diagnostics: Array.isArray(args.diagnostics) ? args.diagnostics : [], triggerKind: 1, only } };
    const rawList = await session.request('textDocument/codeAction', params, Number(cfg.requestTimeoutMs) || 20000);
    const list = Array.isArray(rawList) ? rawList : [];
    if (!list.length) {
      return { ok: true, previewOnly: args.apply !== true, applied: false, file, relativePath: relFor(file, projectDir), server: recipe.id, actionCount: 0, editCount: 0, resourceCount: 0, files: [], actions: [], note: 'server returned no matching code actions' };
    }
    const cap = session.capabilities && session.capabilities.codeActionProvider;
    const textByUri = new Map();
    const resourceOps = [];
    const annotations = {};
    const actionsOut = [];
    let editActions = 0;
    const addEdit = (edit) => {
      if (!edit || typeof edit !== 'object') return;
      editActions += 1;
      if (edit.changeAnnotations && typeof edit.changeAnnotations === 'object') Object.assign(annotations, edit.changeAnnotations);
      if (edit.changes && typeof edit.changes === 'object') {
        for (const [uri, edits] of Object.entries(edit.changes)) {
          if (!Array.isArray(edits)) continue;
          if (!textByUri.has(uri)) textByUri.set(uri, []);
          textByUri.get(uri).push(...edits);
        }
      }
      if (Array.isArray(edit.documentChanges)) {
        for (const dc of edit.documentChanges) {
          if (!dc || typeof dc !== 'object') continue;
          if (dc.textDocument && Array.isArray(dc.edits)) {
            const uri = dc.textDocument.uri;
            if (!textByUri.has(uri)) textByUri.set(uri, []);
            textByUri.get(uri).push(...dc.edits);
          } else if (dc.kind === 'create' || dc.kind === 'rename' || dc.kind === 'delete') {
            resourceOps.push(dc);
          }
        }
      }
    };
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      let action = raw;
      let resolved = false;
      if (args.resolve !== false && action.data !== undefined && cap && typeof cap === 'object' && cap.resolveProvider) {
        try {
          const rr = await session.request('codeAction/resolve', action, Number(cfg.requestTimeoutMs) || 20000);
          if (rr && typeof rr === 'object') { action = { ...action, ...rr }; resolved = true; }
        } catch (_) { /* keep unresolved */ }
      }
      const hasEdit = !!(action.edit && (action.edit.changes || action.edit.documentChanges));
      const hasCommand = !!(action.command && action.command.command);
      actionsOut.push({ title: String(action.title || ''), kind: action.kind || null, resolved, hasEdit, hasCommand });
      if (hasEdit) addEdit(action.edit);
    }
    const documentChanges = [];
    for (const [uri, edits] of textByUri.entries()) documentChanges.push({ kind: 'textDocument', textDocument: { uri, version: null }, edits });
    for (const op of resourceOps) documentChanges.push(op);
    const mergedEdit = documentChanges.length ? { documentChanges, ...(Object.keys(annotations).length ? { changeAnnotations: annotations } : {}) } : null;
    const summary = mergedEdit ? normalizeWorkspaceEdit(mergedEdit) : { fileCount: 0, editCount: 0, files: [] };
    const diffs = previewDiffsFor(summary.files);
    const base = {
      ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id,
      actionCount: list.length, editActionCount: editActions, actions: actionsOut,
      ...(summary.resourceCount ? { resourceCount: summary.resourceCount, resourceOperations: summary.resourceOperations } : {}),
      ...(summary.changeAnnotations ? { changeAnnotations: summary.changeAnnotations } : {}),
      files: summary.files, fileCount: summary.fileCount, editCount: summary.editCount,
      ...(diffs.length ? { diffs } : {}),
    };
    if (!mergedEdit || (summary.editCount === 0 && !summary.resourceCount)) {
      return { ...base, previewOnly: args.apply !== true, applied: false, note: 'server code actions contained no applicable edits' };
    }
    if (args.apply !== true) return { ...base, previewOnly: true, applied: false };
    const out = await applyWithOptionalVerification(summary, args);
    return {
      ...base, previewOnly: false, applied: out.applied, rolledBack: !!out.rolledBack,
      ...(out.rolledBack ? { rolledBackReason: out.rolledBackReason } : {}),
      appliedSummary: out.appliedSummary, ...(out.verification ? { verification: out.verification } : {}),
    };
  }

  async function findSymbol(args) {
    const query = String(args.query == null ? '' : args.query).trim();
    const limit = Math.min(Math.max(Number(args.limit) || 100, 1), 300);
    const out = [];
    const seen = new Set();
    const keyOf = (s) => [s.server || '', s.namePath || s.name || '', s.relativePath || '', s.line || s.start && s.start.line || ''].join('|');
    let workspaceError = null;
    if (query) {
      try {
        const ws = await workspaceSymbols({ query, server: args.server, all: args.all, limit });
        for (const sym of (ws.symbols || [])) {
          const k = keyOf(sym);
          if (seen.has(k)) continue;
          seen.add(k);
          out.push({ ...sym, source: 'workspace-symbol' });
        }
      } catch (e) { workspaceError = e.message; }
    }
    if (args.path) {
      try {
        const ds = await documentSymbols({ path: args.path });
        const q = query.toLowerCase();
        for (const sym of (ds.symbolsFlat || [])) {
          if (q && !String(sym.namePath || sym.name || '').toLowerCase().includes(q)) continue;
          const item = { server: ds.server, name: sym.name, namePath: sym.namePath, kind: sym.kind, kindName: sym.kindName, relativePath: ds.relativePath, file: ds.file, line: sym.line, column: sym.column, endLine: sym.endLine, source: 'document-symbols' };
          const k = keyOf(item);
          if (seen.has(k)) continue;
          seen.add(k);
          out.push(item);
          if (out.length >= limit) break;
        }
      } catch (e) { workspaceError = workspaceError || e.message; }
    }
    if (cacheEnabled && query && cacheRootSafe()) {
      const needle = query.toLowerCase();
      const cacheRootReal = safeRealpath(cacheRoot);
      try {
        for (const serverDir of fs.readdirSync(cacheRoot)) {
          const dir = path.join(cacheRoot, serverDir);
          let lst; try { lst = fs.lstatSync(dir); } catch (_) { continue; }
          if (!lst.isDirectory() || lst.isSymbolicLink()) continue;
          if (!isUnderRoot(safeRealpath(dir), [cacheRootReal], IS_WIN)) continue;
          for (const f of fs.readdirSync(dir)) {
            if (!f.endsWith('.json') || out.length >= limit) continue;
            const fp = path.join(dir, f);
            try {
              const fl = fs.lstatSync(fp);
              if (!fl.isFile() || fl.isSymbolicLink() || fl.nlink > 1) continue;
              if (!isUnderRoot(safeRealpath(fp), [cacheRootReal], IS_WIN)) continue;
              const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
              const data = raw && raw.data;
              if (!data || !Array.isArray(data.symbolsFlat)) continue;
              for (const sym of data.symbolsFlat) {
                if (!String(sym.namePath || sym.name || '').toLowerCase().includes(needle)) continue;
                const item = { server: data.server || serverDir, name: sym.name, namePath: sym.namePath, kind: sym.kind, kindName: sym.kindName, relativePath: sym.relativePath || data.relativePath || '', file: data.file || null, line: sym.line, column: sym.column, endLine: sym.endLine, source: 'symbol-cache' };
                const k = keyOf(item);
                if (seen.has(k)) continue;
                seen.add(k);
                out.push(item);
                if (out.length >= limit) break;
              }
            } catch (_) { /* ignore corrupt cache */ }
          }
        }
      } catch (_) { /* cache best-effort */ }
    }
    return { ok: true, query, count: out.length, truncated: out.length >= limit, workspaceError, sources: { cache: out.filter((x) => x.source === 'symbol-cache').length, workspace: out.filter((x) => x.source === 'workspace-symbol').length, document: out.filter((x) => x.source === 'document-symbols').length }, symbols: out.slice(0, limit) };
  }

  function flattenNestedSymbols(list, depth, out) {
    if (!Array.isArray(list)) return out;
    for (const sym of list) {
      if (!sym) continue;
      const range = sym.range ? {
        startLine: sym.range.startLine, endLine: sym.range.endLine,
        startCharacter: sym.range.startCharacter, endCharacter: sym.range.endCharacter,
      } : null;
      const selection = (sym.selectionLine && sym.selectionCharacter)
        ? { line: sym.selectionLine, character: sym.selectionCharacter }
        : { line: sym.line || (range && range.startLine) || 1, character: sym.column || 1 };
      out.push({
        name: sym.name, namePath: sym.namePath, kind: sym.kind, kindName: sym.kindName,
        detail: sym.detail || '', range, selection, depth: depth || 0, relativePath: sym.relativePath || '',
      });
      if (Array.isArray(sym.children)) flattenNestedSymbols(sym.children, (depth || 0) + 1, out);
    }
    return out;
  }
  function summarizeSymbol(sym) {
    return {
      name: sym.name, namePath: sym.namePath, kind: sym.kind, kindName: sym.kindName,
      range: sym.range || null, selection: sym.selection || null, line: sym.range ? sym.range.startLine : null,
      nameLine: sym.selection ? sym.selection.line : null,
    };
  }
  function expandDeletionToFullLines(content, sOff, eOff) {
    const starts = computeLineStarts(content);
    const sp = posFromOffset(content, starts, sOff);
    const ep = posFromOffset(content, starts, eOff);
    const prefix = content.slice(starts[sp.line], sOff);
    const prefixOwn = /^\s*$/.test(prefix);
    if (prefixOwn) {
      let endOff = eOff;
      if (!(ep.character === 0 && ep.line > sp.line)) {
        let nl = content.indexOf('\n', eOff);
        if (nl < 0) nl = content.length;
        const rem = content.slice(eOff, nl);
        if (/^\s*;?\s*$/.test(rem)) endOff = nl < content.length ? nl + 1 : nl;
      }
      return { startOffset: starts[sp.line], endOffset: Math.max(endOff, starts[sp.line]) };
    }
    return { startOffset: sOff, endOffset: eOff };
  }
  function samePath(a, b) {
    const ra = path.resolve(a); const rb = path.resolve(b);
    return IS_WIN ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
  }
  function selectionPosition(symbol) {
    const sel = symbol.selection && symbol.selection.line ? symbol.selection : null;
    if (sel) return { line: Math.max(0, sel.line - 1), character: Math.max(0, (sel.character || 1) - 1) };
    const r = symbol.range || {};
    return { line: Math.max(0, (r.startLine || 1) - 1), character: Math.max(0, (r.startCharacter || 1) - 1) };
  }
  async function locateSymbol(args, file) {
    const ds = await documentSymbols({ path: file, noCache: true });
    const flat = flattenNestedSymbols(ds.symbols || [], 0, []);
    if (!flat.length) throw new Error('no symbols found in ' + relFor(file));
    if (args.line != null && Number.isFinite(Number(args.line))) {
      const line = Number(args.line);
      const character = Number(args.character != null ? args.character : (args.column != null ? args.column : 1));
      if (!Number.isInteger(line) || line < 1) throw new Error('line must be a 1-based integer');
      const ch = Number.isFinite(character) && character >= 1 ? character : 1;
      const inRange = flat.filter((sym) => {
        if (!sym.range) return sym.line === line || sym.selection.line === line;
        if (line < sym.range.startLine || line > sym.range.endLine) return false;
        if (line === sym.range.startLine && ch < sym.range.startCharacter) return false;
        if (line === sym.range.endLine && ch > Math.max(sym.range.endCharacter, sym.range.startCharacter)) return false;
        return true;
      });
      if (!inRange.length) throw new Error('no symbol found at ' + line + ':' + ch + ' in ' + relFor(file));
      inRange.sort((a, b) => {
        const spanA = a.range ? (a.range.endLine - a.range.startLine) : 0;
        const spanB = b.range ? (b.range.endLine - b.range.startLine) : 0;
        return (spanA - spanB) || (b.depth - a.depth);
      });
      return { ds, symbol: inRange[0], candidates: inRange.slice(0, 5).map(summarizeSymbol) };
    }
    const wanted = String(args.symbol != null ? args.symbol : (args.name != null ? args.name : '')).trim();
    if (!wanted) throw new Error('provide line/character or symbol name');
    const exactPath = flat.filter((x) => x.namePath === wanted);
    const exactName = flat.filter((x) => x.name === wanted);
    const pool = exactPath.length ? exactPath : exactName;
    if (!pool.length) throw new Error('symbol not found: ' + wanted + ' in ' + relFor(file));
    if (pool.length > 1) {
      throw new Error('ambiguous symbol "' + wanted + '": matches ' + pool.map((x) => x.namePath + '@' + (x.range ? x.range.startLine : x.line)).join(', ') + ' — pass line/character or exact namePath');
    }
    return { ds, symbol: pool[0], candidates: [summarizeSymbol(pool[0])] };
  }
  async function requestReferencesFor(session, doc, symbol) {
    const position = selectionPosition(symbol);
    let res;
    try {
      res = await session.request('textDocument/references', { textDocument: { uri: doc.uri }, position, context: { includeDeclaration: true } }, Number(cfg.requestTimeoutMs) || 20000);
    } catch (e) {
      throw new Error('references query failed: ' + (e && e.message ? e.message : String(e)));
    }
    const list = Array.isArray(res) ? res : (res ? [res] : []);
    const seen = new Set();
    const refs = [];
    for (const item of list) {
      const loc = normalizeLocation(item);
      if (!loc) continue;
      const k = [path.resolve(loc.file), loc.start.line, loc.start.character, loc.end.line, loc.end.character].join(':');
      if (seen.has(k)) continue;
      seen.add(k);
      refs.push(loc);
      if (refs.length >= MAX_RESULTS) break;
    }
    return refs;
  }
  function locationInsideRange(loc, file, range) {
    if (!range || !samePath(loc.file, file)) return false;
    if (loc.start.line < range.startLine || loc.end.line > range.endLine) return false;
    if (loc.start.line === range.startLine && loc.start.character < range.startCharacter) return false;
    if (loc.end.line === range.endLine && loc.end.character > Math.max(range.endCharacter, range.startCharacter)) return false;
    return true;
  }
  function findTopLevelAssignment(text) {
    let quote = null;
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') { depth += 1; continue; }
      if (ch === ')' || ch === ']' || ch === '}') { depth = Math.max(0, depth - 1); continue; }
      if (depth !== 0) continue;
      if (ch === ':' && text[i + 1] === '=') return { index: i, length: 2 };
      if (ch === '=') {
        const prev = text[i - 1] || '';
        const next = text[i + 1] || '';
        if (prev === '=' || prev === '!' || prev === '<' || prev === '>' || prev === ':' || next === '=' || next === '>') continue;
        return { index: i, length: 1 };
      }
    }
    return null;
  }
  function extractInlineExpression(declText) {
    const t = String(declText || '').trim();
    const assign = findTopLevelAssignment(t);
    if (!assign) return { ok: false, error: 'declaration has no initializer assignment (= or :=)' };
    let expr = t.slice(assign.index + assign.length).trim();
    while (expr.endsWith(';')) expr = expr.slice(0, -1).trim();
    if (!expr) return { ok: false, error: 'initializer expression is empty' };
    if (/[\r\n]/.test(expr)) return { ok: false, error: 'multi-line initializer expressions are not supported by inline_symbol' };
    return { ok: true, expression: expr };
  }
  function inlineReplacement(expr) {
    const t = String(expr || '').trim();
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(t)) return t;
    if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return t;
    if (/^(true|false|null|undefined|nil)$/.test(t)) return t;
    if (/^(['"])([^'"\\]|\\.)*\1$/.test(t)) return t;
    if (/^`[^`]*`$/.test(t)) return t;
    return '(' + t + ')';
  }
  async function safeDeleteSymbol(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const { symbol } = await locateSymbol(args, file);
    if (!symbol.range) throw new Error('symbol has no declaration range');
    const content = fs.readFileSync(file, 'utf8');
    const range = symbol.range;
    const offsets = range1ToOffsets(content, { start: { line: range.startLine, character: range.startCharacter }, end: { line: range.endLine, character: range.endCharacter } });
    if (offsets.end <= offsets.start) throw new Error('symbol has an empty declaration range');
    const deletedText = content.slice(offsets.start, offsets.end);
    const refs = await requestReferencesFor(session, doc, symbol);
    const externalRefs = refs.filter((loc) => !locationInsideRange(loc, file, range));
    const referenceBlocked = externalRefs.length > 0 && args.force !== true;
    const del = expandDeletionToFullLines(content, offsets.start, offsets.end);
    const editRange = offsetsToRange1(content, del.startOffset, del.endOffset);
    const edit = { start: editRange.start, end: editRange.end, newText: '' };
    const result = {
      ok: true,
      previewOnly: args.apply !== true,
      applied: false,
      file,
      relativePath: relFor(file),
      server: recipe.id,
      symbol: summarizeSymbol(symbol),
      deletedBytes: deletedText.length,
      deletedText: deletedText.slice(0, 2000),
      referenceCount: refs.length,
      externalReferenceCount: externalRefs.length,
      references: refs.slice(0, MAX_RESULTS),
      externalReferences: externalRefs.slice(0, MAX_RESULTS),
      blocked: referenceBlocked,
      warning: externalRefs.length ? ('symbol has ' + externalRefs.length + ' reference(s) outside its declaration' + (args.force === true ? ' (force=true: deleting declaration only)' : '; apply requires force=true')) : null,
      edits: [edit],
      files: [{ file, relativePath: relFor(file), edits: [edit] }],
    };
    if (args.apply !== true) return result;
    if (referenceBlocked) {
      return { ...result, ok: false, previewOnly: false, applied: false, error: 'safe delete blocked: ' + externalRefs.length + ' reference(s) outside the declaration; pass force=true to delete the declaration anyway' };
    }
    const applied = await applyWorkspaceEdit({ files: result.files });
    return { ...result, ok: true, previewOnly: false, applied: true, appliedSummary: applied };
  }
  async function moveSymbol(args) {
    const targetRaw = args.targetPath != null ? args.targetPath : (args.target != null ? args.target : args.to);
    if (!targetRaw) throw new Error('targetPath is required');
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const { symbol } = await locateSymbol(args, file);
    if (!symbol.range) throw new Error('symbol has no declaration range');
    const target = resolveRootPath(targetRaw, { allowMissing: true });
    if (samePath(target, file)) throw new Error('source and target are the same file');
    const content = fs.readFileSync(file, 'utf8');
    const range = symbol.range;
    const offsets = range1ToOffsets(content, { start: { line: range.startLine, character: range.startCharacter }, end: { line: range.endLine, character: range.endCharacter } });
    if (offsets.end <= offsets.start) throw new Error('symbol has an empty declaration range');
    const movedText = content.slice(offsets.start, offsets.end);
    if (!movedText.trim()) throw new Error('symbol declaration text is empty');
    const targetExists = fs.existsSync(target);
    const targetOriginal = targetExists ? fs.readFileSync(target, 'utf8') : '';
    let insertText = movedText.endsWith('\n') ? movedText : movedText + '\n';
    if (targetOriginal.length && !targetOriginal.endsWith('\n')) insertText = '\n' + insertText;
    if (targetOriginal.length) insertText = '\n' + insertText;
    const insertRange = offsetsToRange1(targetOriginal, targetOriginal.length, targetOriginal.length);
    const targetEdit = { start: insertRange.start, end: insertRange.end, newText: insertText };
    const del = expandDeletionToFullLines(content, offsets.start, offsets.end);
    const delRange = offsetsToRange1(content, del.startOffset, del.endOffset);
    const sourceEdit = { start: delRange.start, end: delRange.end, newText: '' };
    const targetRel = relFor(target);
    const result = {
      ok: true,
      previewOnly: args.apply !== true,
      applied: false,
      file,
      relativePath: relFor(file),
      server: recipe.id,
      symbol: summarizeSymbol(symbol),
      targetPath: target,
      targetRelativePath: targetRel,
      targetExists,
      movedBytes: movedText.length,
      movedText: movedText.slice(0, 4000),
      note: 'move_symbol moves only the declaration text; update imports/references in the target file as needed',
      edits: [sourceEdit],
      targetEdits: [targetEdit],
      files: [
        { file, relativePath: relFor(file), edits: [sourceEdit] },
        { file: target, relativePath: targetRel, edits: [targetEdit], create: !targetExists },
      ],
    };
    if (args.apply !== true) return result;
    const applied = await applyWorkspaceEdit({ files: result.files });
    return { ...result, previewOnly: false, applied: true, appliedSummary: applied };
  }
  async function inlineSymbol(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const { symbol } = await locateSymbol(args, file);
    if (!symbol.range) throw new Error('symbol has no declaration range');
    const content = fs.readFileSync(file, 'utf8');
    const range = symbol.range;
    const offsets = range1ToOffsets(content, { start: { line: range.startLine, character: range.startCharacter }, end: { line: range.endLine, character: range.endCharacter } });
    if (offsets.end <= offsets.start) throw new Error('symbol has an empty declaration range');
    const starts = computeLineStarts(content);
    const sp = posFromOffset(content, starts, offsets.start);
    const ep = posFromOffset(content, starts, offsets.end);
    const singleLine = sp.line === ep.line || (ep.character === 0 && ep.line === sp.line + 1);
    if (!singleLine) throw new Error('inline_symbol supports single-line declarations only');
    const declText = content.slice(offsets.start, offsets.end).trim();
    const extracted = extractInlineExpression(declText);
    if (!extracted.ok) throw new Error('inline_symbol cannot inline this declaration: ' + extracted.error);
    const expr = extracted.expression;
    const replacement = inlineReplacement(expr);
    const lineEnd = (() => { const nl = content.indexOf('\n', offsets.end); return nl < 0 ? content.length : nl; })();
    const prefix = content.slice(starts[sp.line], offsets.start);
    let suffixEnd = offsets.end;
    if (ep.character === 0 && ep.line > sp.line) suffixEnd = offsets.end;
    const suffix = content.slice(suffixEnd, lineEnd);
    if (prefix.trim() !== '' || (suffix.trim() !== '' && suffix.trim() !== ';')) {
      throw new Error('inline_symbol requires the declaration to occupy its own line (indentation and optional trailing semicolon allowed)');
    }
    const refs = await requestReferencesFor(session, doc, symbol);
    const externalRefs = refs.filter((loc) => !locationInsideRange(loc, file, range));
    const textCache = new Map();
    function fileTextOf(p) {
      const abs = path.resolve(p);
      let lst;
      try { lst = fs.lstatSync(abs); } catch (_) { throw new Error('file unreadable'); }
      if (lst.isSymbolicLink()) throw new Error('reference file is a symlink');
      if (!lst.isFile()) throw new Error('reference target is not a regular file');
      if (lst.nlink > 1) throw new Error('reference file is hardlinked');
      const real = safeRealpath(abs);
      if (!isUnderRoot(real, realRoots, IS_WIN)) throw new Error('reference file outside allowed roots');
      if (lst.size > MAX_OPEN_FILE_BYTES) throw new Error('reference file too large');
      const k = IS_WIN ? real.toLowerCase() : real;
      if (!textCache.has(k)) textCache.set(k, fs.readFileSync(real, 'utf8'));
      return textCache.get(k);
    }
    function safeRefLabel(p) {
      try {
        const real = safeRealpath(p);
        if (isUnderRoot(real, realRoots, IS_WIN)) return relFor(p);
      } catch (_) { /* ignore */ }
      return 'outside-allowed-roots';
    }
    const refEdits = [];
    const skipped = [];
    const seenEdits = new Set();
    for (const loc of externalRefs) {
      let targetText;
      try { targetText = fileTextOf(loc.file); } catch (e) { skipped.push({ file: safeRefLabel(loc.file), line: loc.start.line, character: loc.start.character, reason: e.message || 'file unreadable' }); continue; }
      const o = range1ToOffsets(targetText, { start: loc.start, end: loc.end });
      const slice = targetText.slice(o.start, o.end);
      if (slice !== symbol.name) {
        skipped.push({ file: safeRefLabel(loc.file), line: loc.start.line, character: loc.start.character, reason: 'reference text does not match symbol name' });
        continue;
      }
      const editKey = [path.resolve(loc.file), loc.start.line, loc.start.character, loc.end.line, loc.end.character].join(':');
      if (seenEdits.has(editKey)) continue;
      seenEdits.add(editKey);
      refEdits.push({ file: loc.file, edit: { start: loc.start, end: loc.end, newText: replacement } });
    }
    const del = expandDeletionToFullLines(content, offsets.start, offsets.end);
    const delRange = offsetsToRange1(content, del.startOffset, del.endOffset);
    const declEdit = { start: delRange.start, end: delRange.end, newText: '' };
    const byFile = new Map();
    byFile.set(path.resolve(file), { file: path.resolve(file), relativePath: relFor(file), edits: [declEdit] });
    for (const item of refEdits) {
      const k = path.resolve(item.file);
      if (!byFile.has(k)) byFile.set(k, { file: k, relativePath: relFor(k), edits: [] });
      byFile.get(k).edits.push(item.edit);
    }
    const files = [...byFile.values()];
    const allEdits = [];
    for (const f of files) for (const e of f.edits) allEdits.push({ file: f.file, relativePath: f.relativePath, ...e });
    const result = {
      ok: true,
      previewOnly: args.apply !== true,
      applied: false,
      file,
      relativePath: relFor(file),
      server: recipe.id,
      symbol: summarizeSymbol(symbol),
      expression: expr,
      replacement,
      referenceCount: refs.length,
      externalReferenceCount: externalRefs.length,
      inlinedReferences: refEdits.length,
      skippedReferences: skipped,
      warning: refEdits.length === 0 ? 'no matching external references found; applying removes the declaration only' : null,
      edits: allEdits,
      files,
    };
    if (args.apply !== true) return result;
    const applied = await applyWorkspaceEdit({ files });
    return { ...result, previewOnly: false, applied: true, appliedSummary: applied };
  }
  function normalizeRange1(range) {
    if (!range || !range.start || !range.end) return null;
    return {
      start: { line: Number(range.start.line || 0) + 1, character: Number(range.start.character || 0) + 1 },
      end: { line: Number(range.end.line || 0) + 1, character: Number(range.end.character || 0) + 1 },
    };
  }
  function normalizeHierarchyItem(item) {
    if (!item || typeof item !== 'object') return null;
    const file = item.uri ? uriToFile(item.uri) : null;
    return {
      name: String(item.name || ''),
      kind: item.kind == null ? null : item.kind,
      kindName: item.kind == null ? '' : kindName(item.kind),
      detail: item.detail || null,
      uri: item.uri || null,
      file,
      relativePath: file ? relFor(file) : null,
      tags: Array.isArray(item.tags) ? item.tags : [],
      range: normalizeRange1(item.range),
      selectionRange: normalizeRange1(item.selectionRange),
    };
  }
  function requireLspCapability(session, recipe, key, label) {
    const cap = session && session.capabilities ? session.capabilities[key] : null;
    if (!cap) throw new Error('LSP server ' + recipe.id + ' does not support ' + label);
    return cap;
  }
  function hierarchySeenKey(item) {
    const sr = item && item.selectionRange && item.selectionRange.start ? item.selectionRange.start : {};
    const r = item && item.range && item.range.start ? item.range.start : {};
    return [item && item.uri || '', item && item.name || '', r.line, r.character, sr.line, sr.character].join('|');
  }
  async function hierarchyExpand(session, items, method, depthLeft, seen, limit) {
    const out = [];
    for (const item of (Array.isArray(items) ? items : [])) {
      if (out.length >= limit) break;
      const key = method + ':' + hierarchySeenKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      let raw;
      try { raw = await session.request(method, { item }, Number(cfg.requestTimeoutMs) || 20000); }
      catch (_) { continue; }
      const list = Array.isArray(raw) ? raw : [];
      for (const e of list) {
        if (out.length >= limit) break;
        if (!e || typeof e !== 'object') continue;
        let peer;
        let fromRanges = [];
        if (method === 'callHierarchy/incomingCalls') { peer = e.from; fromRanges = Array.isArray(e.fromRanges) ? e.fromRanges.map(normalizeRange1).filter(Boolean) : []; }
        else if (method === 'callHierarchy/outgoingCalls') { peer = e.to; fromRanges = Array.isArray(e.fromRanges) ? e.fromRanges.map(normalizeRange1).filter(Boolean) : []; }
        else { peer = e; }
        const norm = normalizeHierarchyItem(peer);
        if (!norm) continue;
        const edge = { item: norm, fromRanges };
        if (depthLeft > 1) {
          const sub = await hierarchyExpand(session, [peer], method, depthLeft - 1, seen, limit - out.length);
          if (sub.length) edge.children = sub;
        }
        out.push(edge);
      }
    }
    return out;
  }
  async function callHierarchy(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'callHierarchyProvider', 'callHierarchy');
    const position = pos(args);
    const direction = String(args.direction || 'both').toLowerCase();
    if (!['incoming', 'outgoing', 'both'].includes(direction)) throw new Error('direction must be incoming, outgoing or both');
    const depth = Math.min(Math.max(Number(args.depth) || 1, 1), 3);
    const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
    const raw = await session.request('textDocument/prepareCallHierarchy', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const roots = Array.isArray(raw) ? raw.slice(0, 20) : [];
    if (!roots.length) return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, direction, depth, count: 0, callCount: 0, items: [] };
    const items = [];
    let callCount = 0;
    for (const root of roots) {
      const entry = normalizeHierarchyItem(root);
      if (!entry) continue;
      if (direction === 'incoming' || direction === 'both') {
        const incoming = await hierarchyExpand(session, [root], 'callHierarchy/incomingCalls', depth, new Set(), limit);
        entry.incoming = incoming;
        callCount += incoming.length;
      }
      if (direction === 'outgoing' || direction === 'both') {
        const outgoing = await hierarchyExpand(session, [root], 'callHierarchy/outgoingCalls', depth, new Set(), limit);
        entry.outgoing = outgoing;
        callCount += outgoing.length;
      }
      items.push(entry);
    }
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, direction, depth, count: items.length, callCount, items };
  }
  async function typeHierarchy(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'typeHierarchyProvider', 'typeHierarchy');
    const position = pos(args);
    let direction = String(args.direction || 'both').toLowerCase();
    if (direction === 'super') direction = 'supertypes';
    if (direction === 'sub') direction = 'subtypes';
    if (!['supertypes', 'subtypes', 'both'].includes(direction)) throw new Error('direction must be supertypes, subtypes or both');
    const depth = Math.min(Math.max(Number(args.depth) || 1, 1), 3);
    const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
    const raw = await session.request('textDocument/prepareTypeHierarchy', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const roots = Array.isArray(raw) ? raw.slice(0, 20) : [];
    if (!roots.length) return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, direction, depth, count: 0, relationCount: 0, items: [] };
    const items = [];
    let relationCount = 0;
    for (const root of roots) {
      const entry = normalizeHierarchyItem(root);
      if (!entry) continue;
      if (direction === 'supertypes' || direction === 'both') {
        const supers = await hierarchyExpand(session, [root], 'typeHierarchy/supertypes', depth, new Set(), limit);
        entry.supertypes = supers;
        relationCount += supers.length;
      }
      if (direction === 'subtypes' || direction === 'both') {
        const subs = await hierarchyExpand(session, [root], 'typeHierarchy/subtypes', depth, new Set(), limit);
        entry.subtypes = subs;
        relationCount += subs.length;
      }
      items.push(entry);
    }
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, direction, depth, count: items.length, relationCount, items };
  }

  async function declaration(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'declarationProvider', 'declaration');
    const position = pos(args);
    const res = await session.request('textDocument/declaration', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : (res ? [res] : []);
    const locations = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: locations.length, locations };
  }
  async function typeDefinition(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'typeDefinitionProvider', 'typeDefinition');
    const position = pos(args);
    const res = await session.request('textDocument/typeDefinition', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : (res ? [res] : []);
    const locations = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: locations.length, locations };
  }
  async function prepareRename(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const renameCap = session.capabilities && session.capabilities.renameProvider;
    if (!renameCap) throw new Error('LSP server ' + recipe.id + ' does not support rename');
    if (typeof renameCap === 'object' && renameCap.prepareProvider === false) throw new Error('LSP server ' + recipe.id + ' does not support prepareRename');
    const position = pos(args);
    const res = await session.request('textDocument/prepareRename', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const base = { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 } };
    if (res == null) return { ...base, renameable: false, reason: 'symbol is not renameable at this position', range: null, placeholder: null, defaultBehavior: false };
    const rawRange = res && res.range ? res.range : (res && res.start && res.end ? res : null);
    const range = rawRange ? normalizeRange1(rawRange) : null;
    const placeholder = res && res.placeholder != null ? String(res.placeholder) : null;
    const defaultBehavior = !!(res && res.defaultBehavior === true);
    return { ...base, renameable: true, range, placeholder, defaultBehavior };
  }
  async function inlayHints(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'inlayHintProvider', 'inlayHint');
    const content = fs.readFileSync(file, 'utf8');
    const lineCount = Math.max(1, content.split(/\r?\n/).length);
    let start = { line: 1, character: 1 };
    let end = { line: lineCount + 1, character: 1 };
    if (args.range && args.range.start && args.range.end) {
      start = { line: Math.max(1, Number(args.range.start.line) || 1), character: Math.max(1, Number(args.range.start.character) || 1) };
      end = { line: Math.max(1, Number(args.range.end.line) || lineCount + 1), character: Math.max(1, Number(args.range.end.character) || 1) };
    }
    const res = await session.request('textDocument/inlayHint', { textDocument: { uri: doc.uri }, range: { start: { line: start.line - 1, character: start.character - 1 }, end: { line: Math.max(0, end.line - 1), character: Math.max(0, end.character - 1) } } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 100, 1), 500);
    const hints = rawList.slice(0, max).map((h) => {
      if (!h || typeof h !== 'object') return null;
      const label = typeof h.label === 'string' ? h.label : (Array.isArray(h.label) ? h.label.map((part) => (typeof part === 'string' ? part : (part && part.value != null ? String(part.value) : ''))).join('') : '');
      const p = h.position || {};
      return {
        label,
        position: { line: (Number(p.line) || 0) + 1, character: (Number(p.character) || 0) + 1 },
        kind: h.kind == null ? null : (h.kind === 1 ? 'type' : (h.kind === 2 ? 'parameter' : h.kind)),
        paddingLeft: !!h.paddingLeft, paddingRight: !!h.paddingRight,
        tooltip: h.tooltip != null ? hoverToString(h.tooltip) : null,
        textEdits: Array.isArray(h.textEdits) ? h.textEdits.length : 0,
      };
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, range: { start, end }, count: hints.length, total: rawList.length, truncated: rawList.length > max, hints };
  }
  async function codeLens(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'codeLensProvider', 'codeLens');
    const res = await session.request('textDocument/codeLens', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 100, 1), 500);
    const lenses = rawList.slice(0, max).map((l) => {
      if (!l || typeof l !== 'object') return null;
      const cmd = l.command && typeof l.command === 'object' ? { title: String(l.command.title || ''), command: String(l.command.command || ''), argumentCount: Array.isArray(l.command.arguments) ? l.command.arguments.length : 0 } : null;
      return { range: normalizeRange1(l.range), command: cmd, resolved: !!l.data };
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, count: lenses.length, total: rawList.length, truncated: rawList.length > max, codeLenses: lenses };
  }
  async function foldingRanges(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'foldingRangeProvider', 'foldingRange');
    const res = await session.request('textDocument/foldingRange', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 200, 1), 1000);
    const ranges = rawList.slice(0, max).map((r) => {
      if (!r || typeof r !== 'object') return null;
      return {
        startLine: Number(r.startLine || 0) + 1, endLine: Number(r.endLine || 0) + 1,
        startCharacter: r.startCharacter == null ? null : Number(r.startCharacter) + 1,
        endCharacter: r.endCharacter == null ? null : Number(r.endCharacter) + 1,
        kind: r.kind || null, collapsedText: r.collapsedText || null,
      };
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, count: ranges.length, total: rawList.length, truncated: rawList.length > max, ranges };
  }
  async function documentLinks(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const cap = requireLspCapability(session, recipe, 'documentLinkProvider', 'documentLink');
    const res = await session.request('textDocument/documentLink', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 200, 1), 1000);
    const resolveProvider = !!(cap && typeof cap === 'object' && cap.resolveProvider);
    const links = rawList.slice(0, max).map((l) => {
      if (!l || typeof l !== 'object') return null;
      const target = l.target ? String(l.target) : null;
      const targetFile = target && target.startsWith('file:') ? uriToFile(target) : null;
      return { range: normalizeRange1(l.range), target, targetFile, targetRelativePath: targetFile ? relFor(targetFile) : null, tooltip: l.tooltip || null, resolvable: resolveProvider && l.target == null, hasData: l.data !== undefined };
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, resolveProvider, count: links.length, total: rawList.length, truncated: rawList.length > max, links };
  }

  async function documentLinkResolve(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const cap = requireLspCapability(session, recipe, 'documentLinkProvider', 'documentLink');
    if (!(cap && typeof cap === 'object' && cap.resolveProvider)) throw new Error('LSP server ' + recipe.id + ' does not support documentLink/resolve (resolveProvider is false)');
    const res = await session.request('textDocument/documentLink', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    if (!rawList.length) throw new Error('server returned no document links for ' + relFor(file, projectDir));
    let selected = null; let index = -1;
    if (args.index != null) {
      const n = Number(args.index);
      if (!Number.isInteger(n) || n < 0 || n >= rawList.length) throw new Error('document link index out of range (0..' + (rawList.length - 1) + ')');
      index = n; selected = rawList[n];
    } else if (args.range) {
      const targetRange = normalizeRange1(parseFormatRange(args.range));
      index = rawList.findIndex((l) => {
        const r = l && l.range ? normalizeRange1(l.range) : null;
        return r && r.start.line === targetRange.start.line && r.start.character === targetRange.start.character && r.end.line === targetRange.end.line && r.end.character === targetRange.end.character;
      });
      if (index >= 0) selected = rawList[index];
    } else if (args.link && typeof args.link === 'object') {
      const lr = args.link.range ? normalizeRange1(args.link.range) : null;
      index = rawList.findIndex((l) => {
        const r = l && l.range ? normalizeRange1(l.range) : null;
        if (lr && r) return lr.start.line === r.start.line && lr.start.character === r.start.character && lr.end.line === r.end.line && lr.end.character === r.end.character;
        if (args.link.target || args.link.tooltip) return String(l.target || '') === String(args.link.target || '') && String(l.tooltip || '') === String(args.link.tooltip || '');
        return false;
      });
      if (index >= 0) selected = rawList[index];
    } else {
      index = 0; selected = rawList[0];
    }
    if (!selected) throw new Error('document link not found (provide index, range or matching link)');
    const resolved = await session.request('documentLink/resolve', selected, Number(cfg.requestTimeoutMs) || 20000);
    const out = resolved && typeof resolved === 'object' ? resolved : selected;
    const target = out.target ? String(out.target) : null;
    const targetFile = target && target.startsWith('file:') ? uriToFile(target) : null;
    return {
      ok: true, resolved: true, file, relativePath: relFor(file, projectDir), server: recipe.id, index,
      link: { range: out.range ? normalizeRange1(out.range) : (selected.range ? normalizeRange1(selected.range) : null), target, targetFile, targetRelativePath: targetFile ? relFor(targetFile) : null, tooltip: out.tooltip || null },
    };
  }


  function colorComponent(value, name) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error('color.' + name + ' must be a number between 0 and 1');
    return n;
  }
  function parseColorInput(args) {
    if (args && args.hex != null && String(args.hex).trim() !== '') {
      const m = /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(String(args.hex).trim());
      if (!m) throw new Error('hex must be #rrggbb or #rrggbbaa');
      const rgb = m[1];
      return { red: parseInt(rgb.slice(0, 2), 16) / 255, green: parseInt(rgb.slice(2, 4), 16) / 255, blue: parseInt(rgb.slice(4, 6), 16) / 255, alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
    }
    const c = (args && args.color) || {};
    return {
      red: colorComponent(c.red, 'red'), green: colorComponent(c.green, 'green'), blue: colorComponent(c.blue, 'blue'),
      alpha: c.alpha == null ? 1 : colorComponent(c.alpha, 'alpha'),
    };
  }
  function colorToHex(color) {
    const byte = (v) => Math.round(Math.max(0, Math.min(1, Number(v))) * 255).toString(16).padStart(2, '0');
    return '#' + byte(color.red) + byte(color.green) + byte(color.blue);
  }
  async function documentColors(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'colorProvider', 'documentColor');
    const res = await session.request('textDocument/documentColor', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 100, 1), 500);
    const colors = rawList.slice(0, max).map((item) => {
      if (!item || typeof item !== 'object' || !item.color) return null;
      const c = item.color;
      try {
        const color = { red: colorComponent(c.red, 'red'), green: colorComponent(c.green, 'green'), blue: colorComponent(c.blue, 'blue'), alpha: c.alpha == null ? 1 : colorComponent(c.alpha, 'alpha') };
        const hex = colorToHex(color);
        const hex8 = hex + Math.round(color.alpha * 255).toString(16).padStart(2, '0');
        const css = 'rgba(' + Math.round(color.red * 255) + ', ' + Math.round(color.green * 255) + ', ' + Math.round(color.blue * 255) + ', ' + Number(color.alpha.toFixed(3)) + ')';
        return { range: normalizeRange1(item.range), color, hex, hex8, css };
      } catch (_) { return null; }
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, count: colors.length, total: rawList.length, truncated: rawList.length > max, colors };
  }
  async function colorPresentation(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'colorProvider', 'colorPresentation');
    const range = parseFormatRange(args.range);
    const color = parseColorInput(args);
    const res = await session.request('textDocument/colorPresentation', { textDocument: { uri: doc.uri }, range, color }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const presentations = rawList.map((p) => {
      if (!p || typeof p !== 'object') return null;
      const te = p.textEdit && p.textEdit.range ? { range: normalizeRange1(p.textEdit.range), newText: String(p.textEdit.newText == null ? '' : p.textEdit.newText) } : null;
      return { label: String(p.label || ''), textEdit: te, additionalTextEdits: Array.isArray(p.additionalTextEdits) ? p.additionalTextEdits.length : 0 };
    }).filter(Boolean);
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file), server: recipe.id,
      range: { start: { line: range.start.line + 1, character: range.start.character + 1 }, end: { line: range.end.line + 1, character: range.end.character + 1 } },
      color, hex: colorToHex(color), count: presentations.length, presentations,
    };
  }

  const SEMANTIC_TOKEN_TYPES_FALLBACK = ['namespace', 'type', 'class', 'enum', 'interface', 'struct', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'event', 'function', 'method', 'macro', 'keyword', 'modifier', 'comment', 'string', 'number', 'regexp', 'operator', 'decorator', 'label'];
  const SEMANTIC_TOKEN_MODIFIERS_FALLBACK = ['declaration', 'definition', 'readonly', 'static', 'deprecated', 'abstract', 'async', 'modification', 'documentation', 'defaultLibrary'];
  function decodeSemanticTokensData(rawData, tokenTypes, tokenModifiers, max) {
    if (!Array.isArray(rawData)) throw new Error('LSP server returned an invalid semanticTokens response');
    if (rawData.length % 5 !== 0) throw new Error('LSP semanticTokens data length must be a multiple of 5 (got ' + rawData.length + ')');
    const total = rawData.length / 5;
    const tokens = [];
    let line = 0;
    let character = 0;
    for (let i = 0; i < rawData.length && tokens.length < max; i += 5) {
      const deltaLine = Number(rawData[i]);
      const deltaStart = Number(rawData[i + 1]);
      const length = Number(rawData[i + 2]);
      const typeIndex = Number(rawData[i + 3]);
      const modBits = Number(rawData[i + 4]);
      if (!Number.isFinite(deltaLine) || !Number.isFinite(deltaStart) || !Number.isFinite(length) || !Number.isFinite(typeIndex) || !Number.isFinite(modBits)) continue;
      if (deltaLine < 0 || deltaStart < 0 || length <= 0) continue;
      if (deltaLine > 0) { line += deltaLine; character = deltaStart; } else { character += deltaStart; }
      const type = tokenTypes[typeIndex] || ('tokenType' + typeIndex);
      const modifiers = [];
      for (let bit = 0; bit < tokenModifiers.length; bit++) {
        if (Math.floor(modBits / Math.pow(2, bit)) % 2 === 1) modifiers.push(tokenModifiers[bit]);
      }
      const startLine = line + 1;
      const startCharacter = character + 1;
      tokens.push({
        line: startLine, character: startCharacter, length, type, modifiers,
        range: { start: { line: startLine, character: startCharacter }, end: { line: startLine, character: startCharacter + length } },
      });
    }
    return { tokens, total };
  }

  function semanticLegend(cap) {
    const legend = cap && typeof cap === 'object' && cap.legend && typeof cap.legend === 'object' ? cap.legend : {};
    return {
      tokenTypes: Array.isArray(legend.tokenTypes) && legend.tokenTypes.length ? legend.tokenTypes.map(String) : SEMANTIC_TOKEN_TYPES_FALLBACK,
      tokenModifiers: Array.isArray(legend.tokenModifiers) && legend.tokenModifiers.length ? legend.tokenModifiers.map(String) : SEMANTIC_TOKEN_MODIFIERS_FALLBACK,
    };
  }

  async function semanticTokens(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const cap = requireLspCapability(session, recipe, 'semanticTokensProvider', 'semanticTokens');
    const { tokenTypes, tokenModifiers } = semanticLegend(cap);
    const ranged = !!(args && args.range);
    const parsedRange = ranged ? parseFormatRange(args.range) : null;
    const res = ranged
      ? await session.request('textDocument/semanticTokens/range', { textDocument: { uri: doc.uri }, range: parsedRange }, Number(cfg.requestTimeoutMs) || 20000)
      : await session.request('textDocument/semanticTokens/full', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawData = Array.isArray(res) ? res : (res && Array.isArray(res.data) ? res.data : null);
    if (!rawData) throw new Error('LSP server ' + recipe.id + ' returned an invalid semanticTokens response');
    if (rawData.length % 5 !== 0) throw new Error('LSP semanticTokens data length must be a multiple of 5 (got ' + rawData.length + ')');
    const max = Math.min(Math.max(Number(args.limit) || 500, 1), 5000);
    const { tokens, total } = decodeSemanticTokensData(rawData, tokenTypes, tokenModifiers, max);
    const resultId = res && typeof res === 'object' && res.resultId != null ? String(res.resultId) : null;
    if (!ranged && resultId) session.semanticTokensCache.set(doc.key, { resultId, data: rawData.slice() });
    return {
      ok: true, file, relativePath: relFor(file), server: recipe.id,
      count: tokens.length, total, truncated: total > max,
      resultId,
      ...(parsedRange ? { range: { start: { line: parsedRange.start.line + 1, character: parsedRange.start.character + 1 }, end: { line: parsedRange.end.line + 1, character: parsedRange.end.character + 1 } } } : {}),
      legend: { tokenTypes, tokenModifiers }, tokens,
    };
  }

  async function semanticTokensDelta(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const cap = requireLspCapability(session, recipe, 'semanticTokensProvider', 'semanticTokens');
    const fullCap = cap && typeof cap === 'object' ? cap.full : null;
    const deltaSupported = !!(fullCap && typeof fullCap === 'object' && fullCap.delta);
    if (!deltaSupported) throw new Error('LSP server ' + recipe.id + ' does not support semanticTokens full/delta');
    const { tokenTypes, tokenModifiers } = semanticLegend(cap);
    const max = Math.min(Math.max(Number(args.limit) || 500, 1), 5000);
    const cache = session.semanticTokensCache;
    const cached = cache.get(doc.key) || null;
    const previousResultId = args.previousResultId != null && String(args.previousResultId) !== ''
      ? String(args.previousResultId) : ((cached && cached.resultId) || null);
    if (!previousResultId) {
      const fullRes = await session.request('textDocument/semanticTokens/full', { textDocument: { uri: doc.uri } }, Number(cfg.requestTimeoutMs) || 20000);
      const rawData = Array.isArray(fullRes) ? fullRes : (fullRes && Array.isArray(fullRes.data) ? fullRes.data : null);
      if (!rawData) throw new Error('LSP server ' + recipe.id + ' returned an invalid semanticTokens bootstrap response');
      const resultId = fullRes && typeof fullRes === 'object' && fullRes.resultId != null ? String(fullRes.resultId) : null;
      if (resultId) cache.set(doc.key, { resultId, data: rawData.slice() });
      const decoded = decodeSemanticTokensData(rawData, tokenTypes, tokenModifiers, max);
      return {
        ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id,
        kind: 'full', bootstrap: true, previousResultId: null, resultId, edits: 0,
        count: decoded.tokens.length, total: decoded.total, truncated: decoded.total > max,
        legend: { tokenTypes, tokenModifiers }, tokens: decoded.tokens,
      };
    }
    const res = await session.request('textDocument/semanticTokens/full/delta', { textDocument: { uri: doc.uri }, previousResultId }, Number(cfg.requestTimeoutMs) || 20000);
    let rawData; let kind = 'delta'; let edits = 0;
    if (res && Array.isArray(res.data)) { rawData = res.data.slice(); kind = 'full'; }
    else if (res && Array.isArray(res.edits)) {
      if (!cached || !Array.isArray(cached.data)) throw new Error('previous semantic token data is not cached for delta application; run lsp_semantic_tokens first');
      rawData = cached.data.slice();
      const sorted = res.edits.map((e, i) => ({ e, i })).sort((a, b) => Number(b.e.start) - Number(a.e.start) || b.i - a.i);
      for (const { e } of sorted) {
        const start = Number(e.start), del = Number(e.deleteCount) || 0;
        if (!Number.isInteger(start) || start < 0 || !Number.isInteger(del) || del < 0 || start + del > rawData.length) throw new Error('invalid semanticTokens delta edit range');
        const ins = Array.isArray(e.data) ? e.data : [];
        if (ins.length % 5 !== 0) throw new Error('semanticTokens delta edit data length must be a multiple of 5');
        rawData.splice(start, del, ...ins);
      }
      edits = res.edits.length;
    } else throw new Error('LSP server returned an invalid semanticTokens delta response');
    if (rawData.length % 5 !== 0) throw new Error('semanticTokens delta result length must be a multiple of 5');
    const resultId = res && typeof res === 'object' && res.resultId != null ? String(res.resultId) : previousResultId;
    cache.set(doc.key, { resultId, data: rawData.slice() });
    const decoded = decodeSemanticTokensData(rawData, tokenTypes, tokenModifiers, max);
    return {
      ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id,
      kind, previousResultId, resultId, edits,
      count: decoded.tokens.length, total: decoded.total, truncated: decoded.total > max,
      legend: { tokenTypes, tokenModifiers }, tokens: decoded.tokens,
    };
  }

  async function semanticTokensRange(args) {
    if (!args || !args.range) throw new Error('range {start:{line,character}, end:{line,character}} is required (1-based)');
    return semanticTokens(args);
  }
  async function linkedEditingRanges(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'linkedEditingRangeProvider', 'linkedEditingRange');
    const position = pos(args);
    const res = await session.request('textDocument/linkedEditingRange', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = res && Array.isArray(res.ranges) ? res.ranges : [];
    const max = Math.min(Math.max(Number(args.limit) || 100, 1), 1000);
    const ranges = rawList.slice(0, max).map((r) => normalizeRange1(r)).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: ranges.length, total: rawList.length, truncated: rawList.length > max, wordRange: res && res.wordRange ? normalizeRange1(res.wordRange) : null, ranges };
  }
  async function inlineValues(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'inlineValueProvider', 'inlineValue');
    const range = parseFormatRange(args.range);
    const context = args.context && typeof args.context === 'object' ? args.context : {};
    const res = await session.request('textDocument/inlineValue', { textDocument: { uri: doc.uri }, range, context: { frameId: Number.isFinite(Number(context.frameId)) ? Number(context.frameId) : 1, stoppedLocation: context.stoppedLocation && context.stoppedLocation.start ? normalizeRange1(context.stoppedLocation) : { start: { line: range.start.line + 1, character: range.start.character + 1 }, end: { line: range.end.line + 1, character: range.end.character + 1 } } } }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 100, 1), 1000);
    const values = rawList.slice(0, max).map((v) => {
      if (!v || typeof v !== 'object') return null;
      const text = v.text != null && String(v.text) !== '' ? String(v.text) : (v.innerText != null ? String(v.innerText) : null);
      return { range: normalizeRange1(v.range), variableName: v.variableName != null ? String(v.variableName) : null, innerText: v.innerText != null ? String(v.innerText) : null, text };
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, range: { start: { line: range.start.line + 1, character: range.start.character + 1 }, end: { line: range.end.line + 1, character: range.end.character + 1 } }, count: values.length, total: rawList.length, truncated: rawList.length > max, values };
  }
  async function monikers(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'monikerProvider', 'moniker');
    const position = pos(args);
    const res = await session.request('textDocument/moniker', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : (res ? [res] : []);
    const max = Math.min(Math.max(Number(args.limit) || 100, 1), 1000);
    const items = rawList.slice(0, max).map((item) => {
      if (!item || typeof item !== 'object') return null;
      const targetFile = item.uri ? uriToFile(item.uri) : null;
      return {
        name: String(item.name || ''),
        kind: item.kind == null ? null : ({ tag: 'tag', type: 'type', namespace: 'namespace' }[String(item.kind)] || String(item.kind)),
        uri: item.uri || null,
        file: targetFile,
        relativePath: targetFile ? relFor(targetFile) : null,
        range: item.range ? normalizeRange1(item.range) : null,
      };
    }).filter((x) => x && x.name);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: items.length, total: rawList.length, truncated: rawList.length > max, monikers: items };
  }

  function highlightKindName(kind) {
    if (kind === 1) return 'text';
    if (kind === 2) return 'read';
    if (kind === 3) return 'write';
    return null;
  }
  async function documentHighlights(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'documentHighlightProvider', 'documentHighlight');
    const position = pos(args);
    const res = await session.request('textDocument/documentHighlight', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
    const rawList = Array.isArray(res) ? res : [];
    const max = Math.min(Math.max(Number(args.limit) || 200, 1), 1000);
    const highlights = rawList.slice(0, max).map((h) => {
      if (!h || typeof h !== 'object') return null;
      const range = normalizeRange1(h.range);
      if (!range) return null;
      return { range, kind: highlightKindName(h.kind) };
    }).filter(Boolean);
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: highlights.length, total: rawList.length, truncated: rawList.length > max, highlights };
  }
  async function selectionRanges(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    requireLspCapability(session, recipe, 'selectionRangeProvider', 'selectionRange');
    const position = pos(args);
    const res = await session.request('textDocument/selectionRange', { textDocument: { uri: doc.uri }, positions: [position] }, Number(cfg.requestTimeoutMs) || 20000);
    const first = Array.isArray(res) ? res[0] : null;
    const ranges = [];
    const seen = new Set();
    let cur = first;
    let depth = 0;
    while (cur && typeof cur === 'object' && depth < 100) {
      const range = normalizeRange1(cur.range);
      if (!range) break;
      const key = [range.start.line, range.start.character, range.end.line, range.end.character].join(':');
      if (seen.has(key)) break;
      seen.add(key);
      ranges.push({ range });
      cur = cur.parent;
      depth += 1;
    }
    return { ok: true, file, relativePath: relFor(file), server: recipe.id, position: { line: position.line + 1, character: position.character + 1 }, count: ranges.length, ranges };
  }

  function requireResolveCapability(session, recipe, key, label) {
    const cap = session && session.capabilities ? session.capabilities[key] : null;
    if (!cap) throw new Error('LSP server ' + recipe.id + ' does not support ' + label);
    if (typeof cap === 'object' && cap.resolveProvider !== true) throw new Error('LSP server ' + recipe.id + ' does not support ' + label + ' resolve');
    return cap;
  }
  function completionKindName(kind) {
    const map = { 1: 'Text', 2: 'Method', 3: 'Function', 4: 'Constructor', 5: 'Field', 6: 'Variable', 7: 'Class', 8: 'Interface', 9: 'Module', 10: 'Property', 11: 'Unit', 12: 'Value', 13: 'Enum', 14: 'Keyword', 15: 'Snippet', 16: 'Color', 17: 'File', 18: 'Reference', 19: 'Folder', 20: 'EnumMember', 21: 'Constant', 22: 'Struct', 23: 'Event', 24: 'Operator', 25: 'TypeParameter' };
    return map[Number(kind)] || '';
  }
  function resolveCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return null;
    return { title: String(cmd.title || ''), command: String(cmd.command || ''), argumentCount: Array.isArray(cmd.arguments) ? cmd.arguments.length : 0 };
  }
  async function completionResolve(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe } = await sessionForFile(file);
    requireResolveCapability(session, recipe, 'completionProvider', 'completion');
    const item = args.item;
    if (!item || typeof item !== 'object' || !String(item.label || '')) throw new Error('item {label, ...} is required');
    const res = await session.request('completionItem/resolve', item, Number(cfg.requestTimeoutMs) || 20000);
    if (!res || typeof res !== 'object') throw new Error('LSP server ' + recipe.id + ' returned an invalid completionItem resolve response');
    const textEdit = res.textEdit && res.textEdit.range ? { range: normalizeRange1(res.textEdit.range), newText: String(res.textEdit.newText == null ? '' : res.textEdit.newText) } : null;
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file), server: recipe.id,
      item: {
        label: String(res.label || item.label || ''),
        kind: res.kind == null ? null : res.kind,
        kindName: res.kind == null ? '' : completionKindName(res.kind),
        detail: res.detail || null,
        documentation: res.documentation ? hoverToString(res.documentation) : null,
        filterText: res.filterText || null, insertText: res.insertText || null,
        insertTextFormat: res.insertTextFormat == null ? null : res.insertTextFormat,
        sortText: res.sortText || null,
        textEdit,
        additionalTextEdits: Array.isArray(res.additionalTextEdits) ? res.additionalTextEdits.length : 0,
        commitCharacters: Array.isArray(res.commitCharacters) ? res.commitCharacters.map(String) : [],
        dataPresent: res.data != null,
      },
    };
  }
  async function codeActionResolve(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe } = await sessionForFile(file);
    requireResolveCapability(session, recipe, 'codeActionProvider', 'codeAction');
    const action = args.action;
    if (!action || typeof action !== 'object' || !String(action.title || '')) throw new Error('action {title, ...} is required');
    const res = await session.request('codeAction/resolve', action, Number(cfg.requestTimeoutMs) || 20000);
    if (!res || typeof res !== 'object') throw new Error('LSP server ' + recipe.id + ' returned an invalid codeAction resolve response');
    let edit = null;
    if (res.edit && (res.edit.changes || res.edit.documentChanges)) {
      try { edit = normalizeWorkspaceEdit(res.edit); } catch (_) { edit = null; }
    }
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file), server: recipe.id,
      action: {
        title: String(res.title || action.title || ''),
        kind: res.kind || null,
        isPreferred: !!res.isPreferred,
        disabled: res.disabled ? (typeof res.disabled === 'string' ? res.disabled : true) : false,
        diagnostics: Array.isArray(res.diagnostics) ? res.diagnostics.length : 0,
        command: resolveCommand(res.command),
        edit,
        dataPresent: res.data != null,
      },
    };
  }
  async function codeLensResolve(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe } = await sessionForFile(file);
    requireResolveCapability(session, recipe, 'codeLensProvider', 'codeLens');
    const lens = args.lens;
    if (!lens || typeof lens !== 'object' || !lens.range) throw new Error('lens {range, ...} is required');
    const res = await session.request('codeLens/resolve', lens, Number(cfg.requestTimeoutMs) || 20000);
    if (!res || typeof res !== 'object') throw new Error('LSP server ' + recipe.id + ' returned an invalid codeLens resolve response');
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file), server: recipe.id,
      lens: { range: normalizeRange1(res.range || lens.range), command: resolveCommand(res.command || lens.command), dataPresent: res.data != null },
    };
  }
  async function inlayHintResolve(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe } = await sessionForFile(file);
    requireResolveCapability(session, recipe, 'inlayHintProvider', 'inlayHint');
    const hint = args.hint;
    if (!hint || typeof hint !== 'object' || !hint.position || !hint.label) throw new Error('hint {position, label, ...} is required');
    const res = await session.request('inlayHint/resolve', hint, Number(cfg.requestTimeoutMs) || 20000);
    if (!res || typeof res !== 'object') throw new Error('LSP server ' + recipe.id + ' returned an invalid inlayHint resolve response');
    const label = typeof res.label === 'string' ? res.label : (Array.isArray(res.label) ? res.label.map((part) => (typeof part === 'string' ? part : (part && part.value != null ? String(part.value) : ''))).join('') : String(res.label || ''));
    const p = res.position || hint.position || {};
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file), server: recipe.id,
      hint: {
        label,
        position: { line: (Number(p.line) || 0) + 1, character: (Number(p.character) || 0) + 1 },
        kind: res.kind == null ? null : (res.kind === 1 ? 'type' : (res.kind === 2 ? 'parameter' : res.kind)),
        paddingLeft: !!res.paddingLeft, paddingRight: !!res.paddingRight,
        tooltip: res.tooltip != null ? hoverToString(res.tooltip) : null,
        textEdits: Array.isArray(res.textEdits) ? res.textEdits.length : 0,
      },
    };
  }
  async function workspaceSymbolResolve(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe } = await sessionForFile(file);
    requireResolveCapability(session, recipe, 'workspaceSymbolProvider', 'workspaceSymbol');
    const item = args.item;
    if (!item || typeof item !== 'object' || !String(item.name || '')) throw new Error('item {name, kind?, location?} is required');
    const res = await session.request('workspaceSymbol/resolve', item, Number(cfg.requestTimeoutMs) || 20000);
    if (!res || typeof res !== 'object') throw new Error('LSP server ' + recipe.id + ' returned an invalid workspaceSymbol resolve response');
    const loc = res.location ? normalizeLocation(res.location) : null;
    const targetFile = loc ? loc.file : null;
    return {
      ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file), server: recipe.id,
      item: {
        name: String(res.name || item.name || ''),
        kind: res.kind == null ? null : res.kind,
        kindName: res.kind == null ? '' : kindName(res.kind),
        containerName: res.containerName || null,
        detail: res.detail || null,
        location: loc,
        file: targetFile,
        relativePath: targetFile ? relFor(targetFile) : null,
        range: res.range ? normalizeRange1(res.range) : null,
        selectionRange: res.selectionRange ? normalizeRange1(res.selectionRange) : null,
        children: Array.isArray(res.children) ? res.children.length : 0,
        tags: Array.isArray(res.tags) ? res.tags : [],
      },
    };
  }

  async function workspaceDiagnostic(args) {
    args = args || {};
    await syncWatchedFiles();
    const rs = recipes();
    const wanted = args.server ? String(args.server) : null;
    if (wanted) {
      const r = rs.find((x) => x.id === wanted && x.enabled);
      if (!r) throw new Error('LSP server not found or disabled: ' + wanted);
      if (!r.resolvedCommand) throw new Error('LSP server unavailable for ' + r.id + ': `' + r.command + '` not found' + (r.installHint ? ' - ' + r.installHint : ''));
    }
    const targets = rs.filter((r) => r.enabled && r.resolvedCommand && (!wanted || r.id === wanted));
    const maxTotal = Math.min(Math.max(Number(args.limit) || 200, 1), 2000);
    const counts = { error: 0, warning: 0, information: 0, hint: 0, info: 0 };
    const documents = [];
    const servers = [];
    const errors = [];
    let totalDiagnostics = 0;
    let shownDiagnostics = 0;
    let filesWithDiagnostics = 0;
    for (const r of targets) {
      try {
        const sess = await sessionFor(r);
        await sess.start();
        const cap = sess.capabilities && sess.capabilities.diagnosticProvider;
        if (!cap || cap.workspaceDiagnostics !== true) {
          const msg = 'LSP server ' + r.id + ' does not support workspace diagnostics';
          errors.push({ server: r.id, error: msg });
          servers.push({ server: r.id, ok: false, documents: 0 });
          continue;
        }
        const params = {};
        if (args.identifier != null && String(args.identifier) !== '') params.identifier = String(args.identifier);
        if (args.previousResultId != null && String(args.previousResultId) !== '') params.previousResultIds = [String(args.previousResultId)];
        const res = await sess.request('workspace/diagnostic', params, Number(cfg.requestTimeoutMs) || 20000);
        const items = res && Array.isArray(res.items) ? res.items : [];
        let docCount = 0;
        for (const it of items) {
          if (!it || typeof it !== 'object') continue;
          const f = it.uri ? uriToFile(it.uri) : null;
          const diags = (Array.isArray(it.items) ? it.items : []).map((d) => normalizeDiagnostic(d, f)).filter(Boolean);
          const shown = diags.slice(0, Math.max(0, maxTotal - shownDiagnostics));
          documents.push({ file: f, relativePath: f ? relFor(f, projectDir) : null, server: r.id, kind: it.kind === 'unchanged' ? 'unchanged' : 'full', resultId: it.resultId != null ? String(it.resultId) : null, count: diags.length, diagnostics: shown });
          docCount += 1;
          totalDiagnostics += diags.length;
          shownDiagnostics += shown.length;
          if (diags.length) filesWithDiagnostics += 1;
          for (const d of diags) counts[d.severity] = (counts[d.severity] || 0) + 1;
        }
        servers.push({ server: r.id, ok: true, resultId: res && res.resultId != null ? String(res.resultId) : null, documents: docCount });
      } catch (e) {
        errors.push({ server: r.id, error: e && e.message ? e.message : String(e) });
        servers.push({ server: r.id, ok: false, documents: 0 });
      }
    }
    return { ok: true, scannedDocuments: documents.length, filesWithDiagnostics, totalDiagnostics, shownDiagnostics, truncated: shownDiagnostics < totalDiagnostics, counts, documents, servers, errors };
  }

  async function setTrace(args) {
    const value = String((args && args.value) || '');
    if (!['off', 'messages', 'verbose'].includes(value)) throw new Error('value must be off, messages or verbose');
    let recipe = null;
    if (args && args.server) {
      recipe = recipeById(String(args.server));
      if (!recipe || !recipe.enabled) throw new Error('LSP server not found or disabled: ' + args.server);
      if (!recipe.resolvedCommand) throw new Error('LSP server unavailable for ' + recipe.id + ': `' + recipe.command + '` not found' + (recipe.installHint ? ' - ' + recipe.installHint : ''));
    } else {
      const file = resolveFilePath(args && args.path);
      const info = languageForProjectFile(file);
      recipe = info && info.recipeMeta;
      if (!recipe) throw new Error('LSP server not enabled for ' + (info ? info.language : path.basename(file)) + ' (provide server or path)');
      if (!recipe.resolvedCommand) throw new Error('LSP server unavailable for ' + recipe.id + ': `' + recipe.command + '` not found' + (recipe.installHint ? ' - ' + recipe.installHint : ''));
    }
    const sess = await sessionFor(recipe);
    await sess.start();
    sess.touch();
    if (sess.connection) sess.connection.notify('$/setTrace', { value });
    return { ok: true, server: recipe.id, value };
  }
  async function stopServer(args) {
    const id = String((args && args.server) || '');
    const recipe = recipeById(id);
    if (!recipe || !recipe.enabled) throw new Error('LSP server not found or disabled: ' + id);
    const existing = sessions.get(id);
    if (!existing) return { ok: true, server: id, action: 'stop', stopped: false, wasRunning: false };
    sessions.delete(id);
    try { await existing.stop(); } catch (_) { try { existing.destroy(); } catch (__) { /* ignore */ } }
    return { ok: true, server: id, action: 'stop', stopped: true, wasRunning: true };
  }
  async function restartServer(args) {
    const id = String((args && args.server) || '');
    const recipe = recipeById(id);
    if (!recipe || !recipe.enabled) throw new Error('LSP server not found or disabled: ' + id);
    if (!recipe.resolvedCommand) throw new Error('LSP server unavailable for ' + recipe.id + ': `' + recipe.command + '` not found' + (recipe.installHint ? ' - ' + recipe.installHint : ''));
    const existing = sessions.get(id);
    if (existing) {
      sessions.delete(id);
      try { await existing.stop(); } catch (_) { try { existing.destroy(); } catch (__) { /* ignore */ } }
    }
    const sess = await sessionFor(recipe);
    await sess.start();
    sess.touch();
    return { ok: true, server: id, action: 'restart', state: sess.state, serverInfo: sess.serverInfo || null, capabilitiesCount: Object.keys(sess.capabilities || {}).length };
  }

  async function willSaveEdits(args) {
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const reasonRaw = Number(args.reason);
    const reason = [1, 2, 3].includes(reasonRaw) ? reasonRaw : 1;
    const res = await session.request('textDocument/willSaveWaitUntil', { textDocument: { uri: doc.uri }, reason }, Number(cfg.requestTimeoutMs) || 20000);
    const edits = (Array.isArray(res) ? res : []).map((e) => normalizeTextEdit(e, file)).filter(Boolean);
    return { ok: true, previewOnly: true, applied: false, file, relativePath: relFor(file, projectDir), server: recipe.id, reason, editCount: edits.length, edits };
  }

  async function sendConfiguration(args) {
    args = args || {};
    let recipe = null;
    if (args.server) {
      recipe = recipeById(String(args.server));
      if (!recipe || !recipe.enabled) throw new Error('LSP server not found or disabled: ' + args.server);
      if (!recipe.resolvedCommand) throw new Error('LSP server unavailable for ' + recipe.id + ': `' + recipe.command + '` not found' + (recipe.installHint ? ' - ' + recipe.installHint : ''));
    } else {
      const file = resolveFilePath(args.path);
      const info = languageForProjectFile(file);
      recipe = info && info.recipeMeta;
      if (!recipe) throw new Error('LSP server not enabled for ' + (info ? info.language : path.basename(file)) + ' (provide server or path)');
      if (!recipe.resolvedCommand) throw new Error('LSP server unavailable for ' + recipe.id + ': `' + recipe.command + '` not found' + (recipe.installHint ? ' - ' + recipe.installHint : ''));
    }
    let settings;
    if (args.settings != null) {
      if (typeof args.settings !== 'object' || Array.isArray(args.settings)) throw new Error('settings must be an object');
      settings = args.settings;
    } else {
      settings = (recipe.settings && Object.keys(recipe.settings).length) ? recipe.settings : (cfg.settings || {});
    }
    const sess = await sessionFor(recipe);
    await sess.start();
    sess.touch();
    if (sess.connection) sess.connection.notify('workspace/didChangeConfiguration', { settings });
    return { ok: true, server: recipe.id, sections: Object.keys(settings || {}) };
  }

  const FILE_OP_CAP = {
    'workspace/willRenameFiles': 'willRename',
    'workspace/willCreateFiles': 'willCreate',
    'workspace/willDeleteFiles': 'willDelete',
  };

  function candidateFileOperationRecipes(file, method) {
    const { list } = matchingRecipesForFile(file);
    const out = list.slice();
    for (const sess of sessions.values()) {
      if ((sess.state === 'ready' || sess.state === 'starting') && sess.hasRegistration(method) && !out.some((r) => r.id === sess.recipe.id)) {
        const r = recipeById(sess.recipe.id) || sess.recipe;
        if (r && r.enabled && r.resolvedCommand) out.push(r);
      }
    }
    return out;
  }

  async function collectFileOperationEdits(method, opFiles, candidateFile) {
    const candidates = candidateFileOperationRecipes(candidateFile, method);
    const params = { files: opFiles };
    const byFile = new Map();
    const servers = [];
    const skipped = [];
    const errors = [];
    const capKey = FILE_OP_CAP[method];
    for (const r of candidates) {
      let sess;
      try { sess = await sessionFor(r); await sess.start(); sess.touch(); }
      catch (e) { errors.push({ server: r.id, error: e && e.message ? e.message : String(e) }); continue; }
      const fo = sess.capabilities && sess.capabilities.workspace && sess.capabilities.workspace.fileOperations;
      const advertised = !!(fo && capKey && fo[capKey]);
      const registered = sess.hasRegistration(method);
      if (!advertised && !registered) { skipped.push({ server: r.id, reason: method + ' capability not advertised' }); continue; }
      try {
        const res = await sess.request(method, params, Number(cfg.requestTimeoutMs) || 20000);
        const summary = normalizeWorkspaceEdit(res);
        for (const f of summary.files) {
          const abs = path.resolve(f.file);
          const key = IS_WIN ? abs.toLowerCase() : abs;
          if (!byFile.has(key)) byFile.set(key, { file: abs, relativePath: f.relativePath, allowed: f.allowed, edits: [] });
          byFile.get(key).edits.push(...f.edits);
        }
        servers.push({ server: r.id, ok: true, fileCount: summary.fileCount, editCount: summary.editCount, resourceCount: summary.resourceCount || 0 });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        if (/method not found|not supported|not implemented/i.test(msg)) skipped.push({ server: r.id, reason: msg });
        else errors.push({ server: r.id, error: msg });
      }
    }
    const files = [...byFile.values()].map((f) => ({
      ...f,
      edits: f.edits.sort((a, b) => (b.start.line - a.start.line) || (b.start.character - a.start.character)),
    }));
    let editCount = 0;
    for (const f of files) editCount += f.edits.length;
    return { files, fileCount: files.length, editCount, servers, skippedServers: skipped, errors };
  }

  async function collectWillRenameEdits(oldFile, newFile) {
    return collectFileOperationEdits('workspace/willRenameFiles', [{ oldUri: fileToUri(oldFile), newUri: fileToUri(newFile) }], oldFile);
  }

  async function renameFile(args) {
    args = args || {};
    const source = resolveFilePath(args.path);
    const targetRaw = args.targetPath != null ? args.targetPath : (args.target != null ? args.target : args.to);
    if (!targetRaw) throw new Error('targetPath is required');
    const target = resolveRootPath(targetRaw, { allowMissing: true });
    if (samePath(source, target)) throw new Error('source and target are the same file');
    let slst; try { slst = fs.lstatSync(source); } catch (_) { throw new Error('source file not found: ' + relFor(source)); }
    if (slst.isSymbolicLink()) throw new Error('refusing to rename a symlink source');
    if (!slst.isFile()) throw new Error('source is not a regular file');
    if (slst.nlink > 1) throw new Error('refusing to rename a hardlinked source');
    if (slst.size > MAX_EDIT_FILE_BYTES) throw new Error('source file too large to rename safely (max ' + MAX_EDIT_FILE_BYTES + ' bytes)');
    let tlst = null; try { tlst = fs.lstatSync(target); } catch (_) { tlst = null; }
    let existedTarget = false; let targetMode = null; let targetOriginal = null;
    if (tlst) {
      if (args.overwrite !== true) throw new Error('target already exists: ' + relFor(target) + ' (pass overwrite:true to replace)');
      if (tlst.isSymbolicLink() || !tlst.isFile() || tlst.nlink > 1) throw new Error('refusing to overwrite a non-regular/symlink/hardlinked target');
      if (tlst.size > MAX_EDIT_FILE_BYTES) throw new Error('target file too large to overwrite safely');
      existedTarget = true; targetMode = tlst.mode & 0o777; targetOriginal = fs.readFileSync(target, 'utf8');
    }
    const targetParent = path.dirname(target);
    if (!fs.existsSync(targetParent)) throw new Error('target directory does not exist: ' + targetParent);
    const will = await collectWillRenameEdits(source, target);
    const summary = { files: will.files, fileCount: will.fileCount, editCount: will.editCount };
    const diffs = previewDiffsFor(will.files);
    const base = {
      ok: true, previewOnly: args.apply !== true, applied: false,
      file: source, relativePath: relFor(source), targetPath: target, targetRelativePath: relFor(target),
      overwrite: existedTarget, serverIds: will.servers.map((x) => x.server),
      operation: { kind: 'renameFile', oldUri: fileToUri(source), newUri: fileToUri(target) },
      ...summary, servers: will.servers, skippedServers: will.skippedServers, errors: will.errors,
      ...(diffs.length ? { diffs } : {}),
    };
    if (args.apply !== true) return base;
    if (!allowWrite) throw new Error('LSP apply is disabled: set adapters.lsp.allowWrite=true to apply edits (preview is the default)');
    const editPaths = will.files.map((f) => path.resolve(f.file));
    const paths = [...new Set([source, target, ...editPaths])];
    const snapshots = snapshotTextFiles(editPaths);
    const srcMode = slst.mode & 0o777;
    const wantVerify = args.verify === true || args.rollbackOnNewErrors === true;
    let baseline = null;
    if (wantVerify) baseline = await captureDiagnosticBaseline([source, ...editPaths]);
    let appliedEdit = null;
    let moved = false;
    try {
      if (will.files.length) appliedEdit = await applyWorkspaceEdit({ files: will.files });
      let tnow = null; try { tnow = fs.lstatSync(target); } catch (_) { tnow = null; }
      if (tnow && args.overwrite !== true) throw new Error('target appeared before apply: ' + relFor(target));
      closeDocsForFiles([source, target]);
      try {
        if (existedTarget) { try { fs.unlinkSync(target); } catch (_) { /* ignore */ } }
        fs.renameSync(source, target);
        moved = true;
      } catch (e) {
        if (existedTarget && targetOriginal != null) { try { writeFileAtomicSync(target, targetOriginal, { encoding: 'utf8', mode: targetMode }); } catch (_) { /* ignore */ } }
        throw e;
      }
      closeDocsForFiles([source, target]);
      for (const sess of sessions.values()) {
        if (sess.state !== 'ready') continue;
        try { sess.notifyWatchedFileChanges([{ uri: fileToUri(source), type: 3 }, { uri: fileToUri(target), type: 1 }]); } catch (_) { /* ignore */ }
        const fo = sess.capabilities && sess.capabilities.workspace && sess.capabilities.workspace.fileOperations;
        if ((fo && fo.didRename) || sess.hasRegistration('workspace/didRenameFiles')) {
          try { sess.connection && sess.connection.notify('workspace/didRenameFiles', { files: [{ oldUri: fileToUri(source), newUri: fileToUri(target) }] }); } catch (_) { /* ignore */ }
        }
      }
      if (watchedInitialized) {
        watchedState.delete(source);
        try { watchedState.set(target, fs.statSync(target).mtimeMs); } catch (_) { /* ignore */ }
      }
      let verification = null;
      if (wantVerify && baseline) {
        if (baseline.has(source)) baseline.set(target, baseline.get(source));
        verification = await verifyAppliedDiagnostics([target, ...editPaths], baseline);
        if (args.rollbackOnNewErrors === true && verification.newErrors > 0) {
          try { if (moved) fs.renameSync(target, source); } catch (_) { /* ignore */ }
          restoreSnapshots(snapshots);
          closeDocsForFiles([source, target, ...editPaths]);
          verification.rolledBack = true;
          verification.restoredFiles = snapshots.map((s) => s.relativePath);
          return {
            ...base, previewOnly: false, applied: false, rolledBack: true,
            rolledBackReason: 'new LSP errors after rename (' + verification.newErrors + '); restored source and edits',
            verification, appliedSummary: appliedEdit,
          };
        }
      }
      return {
        ...base, previewOnly: false, applied: true, moved: { from: relFor(source), to: relFor(target) },
        appliedSummary: appliedEdit, ...(verification ? { verification } : {}),
      };
    } catch (e) {
      if (moved) {
        try { fs.renameSync(target, source); } catch (_) { /* ignore */ }
        if (existedTarget && targetOriginal != null) { try { writeFileAtomicSync(target, targetOriginal, { encoding: 'utf8', mode: targetMode }); } catch (_) { /* ignore */ } }
      }
      if (appliedEdit) { try { restoreSnapshots(snapshots); } catch (_) { /* ignore */ } }
      closeDocsForFiles([source, target, ...editPaths]);
      throw e;
    }
  }

  async function createFile(args) {
    args = args || {};
    const target = resolveRootPath(args.path, { allowMissing: true });
    let tlst = null; try { tlst = fs.lstatSync(target); } catch (_) { tlst = null; }
    let existed = false; let targetMode = null; let targetOriginal = null;
    if (tlst) {
      if (args.overwrite !== true) throw new Error('target already exists: ' + relFor(target) + ' (pass overwrite:true to replace)');
      if (tlst.isSymbolicLink() || !tlst.isFile() || tlst.nlink > 1) throw new Error('refusing to overwrite a non-regular/symlink/hardlinked target');
      if (tlst.size > MAX_EDIT_FILE_BYTES) throw new Error('target file too large to overwrite safely');
      existed = true; targetMode = tlst.mode & 0o777; targetOriginal = fs.readFileSync(target, 'utf8');
    }
    const content = args.content == null ? '' : String(args.content);
    if (Buffer.byteLength(content, 'utf8') > MAX_EDIT_FILE_BYTES) throw new Error('file content too large (max ' + MAX_EDIT_FILE_BYTES + ' bytes)');
    const will = await collectFileOperationEdits('workspace/willCreateFiles', [{ uri: fileToUri(target) }], target);
    const summary = { files: will.files, fileCount: will.fileCount, editCount: will.editCount };
    const diffs = previewDiffsFor(will.files);
    const base = {
      ok: true, previewOnly: args.apply !== true, applied: false,
      file: target, relativePath: relFor(target, projectDir), overwrite: existed,
      operation: { kind: 'createFile', uri: fileToUri(target), bytes: Buffer.byteLength(content, 'utf8') },
      contentPreview: content.slice(0, 2000),
      ...summary, servers: will.servers, skippedServers: will.skippedServers, errors: will.errors,
      ...(diffs.length ? { diffs } : {}),
    };
    if (args.apply !== true) return base;
    if (!allowWrite) throw new Error('LSP apply is disabled: set adapters.lsp.allowWrite=true to apply edits (preview is the default)');
    const editPaths = will.files.map((f) => path.resolve(f.file));
    const paths = [...new Set([target, ...editPaths])];
    const snapshots = snapshotPaths(paths);
    const wantVerify = args.verify === true || args.rollbackOnNewErrors === true;
    let baseline = null;
    if (wantVerify) baseline = await captureDiagnosticBaseline([...(existed ? [target] : []), ...editPaths]);
    let appliedEdit = null;
    try {
      if (will.files.length) appliedEdit = await applyWorkspaceEdit({ files: will.files });
      // revalidate target right before creating/writing
      let now = null; try { now = fs.lstatSync(target); } catch (_) { now = null; }
      if (existed) {
        if (!now || now.isSymbolicLink() || !now.isFile() || now.nlink > 1) throw new Error('target changed before write: ' + relFor(target));
        if (fs.readFileSync(target, 'utf8') !== targetOriginal) throw new Error('file changed while applying edits: ' + relFor(target));
      } else if (now) {
        throw new Error('refusing to overwrite existing file while creating: ' + relFor(target));
      }
      writeFileAtomicSync(target, content, { encoding: 'utf8', mode: existed ? targetMode : 0o644 });
      closeDocsForFiles([target]);
      for (const sess of sessions.values()) {
        if (sess.state !== 'ready') continue;
        try { sess.notifyWatchedFileChanges([{ uri: fileToUri(target), type: existed ? 2 : 1 }]); } catch (_) { /* ignore */ }
        const fo = sess.capabilities && sess.capabilities.workspace && sess.capabilities.workspace.fileOperations;
        if ((fo && fo.didCreate) || sess.hasRegistration('workspace/didCreateFiles')) {
          try { sess.connection && sess.connection.notify('workspace/didCreateFiles', { files: [{ uri: fileToUri(target) }] }); } catch (_) { /* ignore */ }
        }
      }
      if (watchedInitialized) { try { watchedState.set(target, fs.statSync(target).mtimeMs); } catch (_) { /* ignore */ } }
      let verification = null;
      if (wantVerify && baseline) {
        verification = await verifyAppliedDiagnostics(existed ? [target, ...editPaths] : editPaths, baseline);
        if (args.rollbackOnNewErrors === true && verification.newErrors > 0) {
          restorePathSnapshots(snapshots);
          verification.rolledBack = true;
          verification.restoredFiles = snapshots.filter((x) => x.existed).map((x) => x.relativePath);
          return { ...base, previewOnly: false, applied: false, rolledBack: true, rolledBackReason: 'new LSP errors after file create (' + verification.newErrors + '); restored files', verification, appliedSummary: appliedEdit };
        }
      }
      return {
        ...base, previewOnly: false, applied: true, rolledBack: false,
        appliedSummary: appliedEdit, ...(existed ? { overwritten: true } : { created: true }),
        ...(verification ? { verification } : {}),
      };
    } catch (e) {
      if (appliedEdit) { try { restorePathSnapshots(snapshots); } catch (_) { /* ignore */ } }
      throw e;
    }
  }

  async function deleteFile(args) {
    args = args || {};
    const source = resolveFilePath(args.path);
    let slst; try { slst = fs.lstatSync(source); } catch (_) { throw new Error('file not found: ' + relFor(source)); }
    if (slst.isSymbolicLink()) throw new Error('refusing to delete a symlink');
    if (!slst.isFile()) throw new Error('refusing to delete a non-regular file: ' + relFor(source));
    if (slst.nlink > 1) throw new Error('refusing to delete a hardlinked file');
    if (slst.size > MAX_EDIT_FILE_BYTES) throw new Error('source file too large to delete safely');
    const sourceContent = fs.readFileSync(source, 'utf8');
    const will = await collectFileOperationEdits('workspace/willDeleteFiles', [{ uri: fileToUri(source) }], source);
    const summary = { files: will.files, fileCount: will.fileCount, editCount: will.editCount };
    const diffs = previewDiffsFor(will.files);
    const base = {
      ok: true, previewOnly: args.apply !== true, applied: false,
      file: source, relativePath: relFor(source, projectDir),
      operation: { kind: 'deleteFile', uri: fileToUri(source), bytes: slst.size },
      deletedBytes: slst.size, deletedTextPreview: sourceContent.slice(0, 1000),
      ...summary, servers: will.servers, skippedServers: will.skippedServers, errors: will.errors,
      ...(diffs.length ? { diffs } : {}),
    };
    if (args.apply !== true) return base;
    if (!allowWrite) throw new Error('LSP apply is disabled: set adapters.lsp.allowWrite=true to apply edits (preview is the default)');
    const editPaths = will.files.map((f) => path.resolve(f.file));
    const paths = [...new Set([source, ...editPaths])];
    const snapshots = snapshotPaths(paths);
    const wantVerify = args.verify === true || args.rollbackOnNewErrors === true;
    let baseline = null;
    if (wantVerify) baseline = await captureDiagnosticBaseline(editPaths);
    let appliedEdit = null;
    try {
      if (will.files.length) appliedEdit = await applyWorkspaceEdit({ files: will.files });
      let now = null; try { now = fs.lstatSync(source); } catch (_) { now = null; }
      if (!now || now.isSymbolicLink() || !now.isFile() || now.nlink > 1) throw new Error('source changed before delete: ' + relFor(source));
      if (fs.readFileSync(source, 'utf8') !== sourceContent) throw new Error('file changed while applying delete: ' + relFor(source));
      closeDocsForFiles([source]);
      fs.unlinkSync(source);
      for (const sess of sessions.values()) {
        if (sess.state !== 'ready') continue;
        try { sess.notifyWatchedFileChanges([{ uri: fileToUri(source), type: 3 }]); } catch (_) { /* ignore */ }
        const fo = sess.capabilities && sess.capabilities.workspace && sess.capabilities.workspace.fileOperations;
        if ((fo && fo.didDelete) || sess.hasRegistration('workspace/didDeleteFiles')) {
          try { sess.connection && sess.connection.notify('workspace/didDeleteFiles', { files: [{ uri: fileToUri(source) }] }); } catch (_) { /* ignore */ }
        }
      }
      if (watchedInitialized) watchedState.delete(source);
      let verification = null;
      if (wantVerify && baseline) {
        verification = await verifyAppliedDiagnostics(editPaths, baseline);
        if (args.rollbackOnNewErrors === true && verification.newErrors > 0) {
          restorePathSnapshots(snapshots);
          verification.rolledBack = true;
          verification.restoredFiles = snapshots.filter((x) => x.existed).map((x) => x.relativePath);
          return { ...base, previewOnly: false, applied: false, rolledBack: true, rolledBackReason: 'new LSP errors after file delete (' + verification.newErrors + '); restored files', verification, appliedSummary: appliedEdit };
        }
      }
      return {
        ...base, previewOnly: false, applied: true, rolledBack: false, deleted: true,
        appliedSummary: appliedEdit, ...(verification ? { verification } : {}),
      };
    } catch (e) {
      if (appliedEdit || fs.existsSync(source) === false) { try { restorePathSnapshots(snapshots); } catch (_) { /* ignore */ } }
      throw e;
    }
  }

  async function workspaceEditApply(args) {
    args = args || {};
    if (!args.edit || typeof args.edit !== 'object' || Array.isArray(args.edit)) throw new Error('edit (WorkspaceEdit object) is required');
    const summary = normalizeWorkspaceEdit(args.edit);
    const diffs = previewDiffsFor(summary.files);
    const base = { ok: true, previewOnly: args.apply !== true, applied: false, ...summary, ...(diffs.length ? { diffs } : {}) };
    if (args.apply !== true) return base;
    const out = await applyWithOptionalVerification(summary, args);
    return {
      ...base, previewOnly: false, applied: out.applied, rolledBack: !!out.rolledBack,
      ...(out.rolledBack ? { rolledBackReason: out.rolledBackReason } : {}),
      appliedSummary: out.appliedSummary,
      ...(out.verification ? { verification: out.verification } : {}),
    };
  }

  async function semanticCandidates(file, args) {
    const info = languageForFile(file);
    if (!info) throw new Error('unsupported language/file type: ' + path.basename(file));
    const byId = new Map(matchingRecipesForFile(file).list.map((r) => [r.id, r]));
    const wanted = Array.isArray(args && args.servers) ? args.servers.map(String) : (args && args.server ? [String(args.server)] : []);
    if (wanted.length) {
      const rs = recipes();
      for (const id of wanted) {
        const r = rs.find((x) => x.id === id && x.enabled && x.resolvedCommand);
        if (r) byId.set(r.id, r);
      }
      for (const id of [...byId.keys()]) if (!wanted.includes(id)) byId.delete(id);
    }
    const list = [...byId.values()];
    if (!list.length) throw new Error('no enabled available LSP server for ' + info.language + (wanted.length ? ' (' + wanted.join(', ') + ')' : ''));
    return { info, list };
  }

  async function definitionAll(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const position = pos(args);
    const { info, list } = await semanticCandidates(file, args);
    const servers = [];
    const errors = [];
    const seen = new Map();
    for (const r of list) {
      try {
        const s = await sessionFor(r); await s.start(); s.touch();
        const doc = await s.ensureOpen(file, info.languageId);
        const res = await s.request('textDocument/definition', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
        const rawList = Array.isArray(res) ? res : (res ? [res] : []);
        const locs = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
        let added = 0;
        for (const loc of locs) {
          const key = path.resolve(loc.file) + ':' + loc.start.line + ':' + loc.start.character + ':' + loc.end.line + ':' + loc.end.character;
          if (!seen.has(key)) { seen.set(key, { ...loc, server: r.id, servers: [r.id] }); added += 1; }
          else if (!seen.get(key).servers.includes(r.id)) seen.get(key).servers.push(r.id);
        }
        servers.push({ server: r.id, ok: true, count: locs.length, added });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        errors.push({ server: r.id, error: msg });
        servers.push({ server: r.id, ok: false, error: msg });
      }
    }
    const locations = [...seen.values()].slice(0, MAX_RESULTS);
    return { ok: servers.some((x) => x.ok), file, relativePath: relFor(file, projectDir), position: { line: position.line + 1, character: position.character + 1 }, serverCount: servers.length, servers, count: locations.length, locations, errors };
  }

  async function referencesAll(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const position = pos(args);
    const includeDeclaration = args.includeDeclaration !== false;
    const { info, list } = await semanticCandidates(file, args);
    const servers = [];
    const errors = [];
    const seen = new Map();
    for (const r of list) {
      try {
        const s = await sessionFor(r); await s.start(); s.touch();
        const doc = await s.ensureOpen(file, info.languageId);
        const res = await s.request('textDocument/references', { textDocument: { uri: doc.uri }, position, context: { includeDeclaration } }, Number(cfg.requestTimeoutMs) || 20000);
        const rawList = Array.isArray(res) ? res : (res ? [res] : []);
        const locs = rawList.map(normalizeLocation).filter(Boolean).slice(0, MAX_RESULTS);
        let added = 0;
        for (const loc of locs) {
          const key = path.resolve(loc.file) + ':' + loc.start.line + ':' + loc.start.character + ':' + loc.end.line + ':' + loc.end.character;
          if (!seen.has(key)) { seen.set(key, { ...loc, server: r.id, servers: [r.id] }); added += 1; }
          else if (!seen.get(key).servers.includes(r.id)) seen.get(key).servers.push(r.id);
        }
        servers.push({ server: r.id, ok: true, count: locs.length, added });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        errors.push({ server: r.id, error: msg });
        servers.push({ server: r.id, ok: false, error: msg });
      }
    }
    const locations = [...seen.values()].slice(0, MAX_RESULTS);
    return { ok: servers.some((x) => x.ok), file, relativePath: relFor(file, projectDir), includeDeclaration, position: { line: position.line + 1, character: position.character + 1 }, serverCount: servers.length, servers, count: locations.length, locations, errors };
  }

  async function hoverAll(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const position = pos(args);
    const { info, list } = await semanticCandidates(file, args);
    const servers = [];
    const errors = [];
    for (const r of list) {
      try {
        const s = await sessionFor(r); await s.start(); s.touch();
        const doc = await s.ensureOpen(file, info.languageId);
        const res = await s.request('textDocument/hover', { textDocument: { uri: doc.uri }, position }, Number(cfg.requestTimeoutMs) || 20000);
        const contents = res ? hoverToString(res.contents) : '';
        servers.push({ server: r.id, ok: true, empty: !contents, contents: contents.length > 12000 ? contents.slice(0, 12000) + '\n...[truncated]' : contents, ...(res && res.range ? { range: normalizeRange1(res.range) } : {}) });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        errors.push({ server: r.id, error: msg });
        servers.push({ server: r.id, ok: false, error: msg });
      }
    }
    const combined = servers.filter((x) => x.ok && x.contents).map((x) => '### ' + x.server + '\n' + x.contents).join('\n\n');
    return { ok: servers.some((x) => x.ok), file, relativePath: relFor(file, projectDir), position: { line: position.line + 1, character: position.character + 1 }, serverCount: servers.length, servers, contents: combined, errors };
  }

  async function saveDocument(args) {
    args = args || {};
    const file = resolveFilePath(args.path);
    const { session, recipe, doc } = await sessionForFile(file);
    const includeText = args.includeText === true;
    const text = includeText ? fs.readFileSync(file, 'utf8') : undefined;
    if (!session.connection || session.state !== 'ready') throw new Error('LSP server session is not ready');
    session.connection.notify('textDocument/didSave', { textDocument: { uri: doc.uri }, ...(includeText ? { text } : {}) });
    session.touch();
    return { ok: true, file, relativePath: relFor(file, projectDir), server: recipe.id, saved: true, includeText, ...(includeText ? { bytes: Buffer.byteLength(text, 'utf8') } : {}) };
  }

  async function smoke(args) {
    args = args || {};
    const rs = recipes();
    const wanted = Array.isArray(args.servers) && args.servers.length ? new Set(args.servers.map(String)) : (args.server ? new Set([String(args.server)]) : null);
    const live = args.live === true;
    const rows = [];
    for (const r of rs) {
      if (wanted && !wanted.has(r.id)) continue;
      const sample = (r.fileNames && r.fileNames.length) ? r.fileNames[0] : ('sample' + ((r.extensions && r.extensions[0]) || ('.' + r.id)));
      const info = languageForFile(sample);
      const mapped = !!(info && info.recipe === r.id);
      const kind = r.install ? r.install.kind : 'manual';
      const supported = LSP_INSTALL_PROVIDERS.includes(kind);
      const hasSettings = !!(r.settings && Object.keys(r.settings).length);
      const hasInitOptions = !!(r.initOptions && Object.keys(r.initOptions).length);
      let hasGuide = !!r.installHint;
      if (kind === 'manual') {
        try { const g = getManualGuide(r.id); hasGuide = !!(g && g.summary); } catch (_) { hasGuide = false; }
      }
      rows.push({
        id: r.id, name: r.name, language: (r.languages && r.languages[0]) || r.id, sample,
        mapped, enabled: r.enabled, available: !!r.resolvedCommand,
        state: (sessions.get(r.id) || {}).state || (r.enabled ? 'stopped' : 'disabled'),
        installer: kind, supported, requires: (r.install && r.install.requires) || [],
        hasGuide, hasSettings, hasInitOptions,
        smoke: !r.enabled ? 'disabled' : (!r.resolvedCommand ? 'missing' : 'available'),
      });
    }
    let liveRan = 0; let livePassed = 0; let liveFailed = 0;
    if (live) {
      for (const row of rows) {
        if (!row.enabled || !row.available) continue;
        const r = rs.find((x) => x.id === row.id);
        const t0 = Date.now();
        try {
          const s = await sessionFor(r);
          await s.start();
          liveRan += 1; livePassed += 1;
          row.live = { ok: true, initialized: s.state === 'ready', serverInfo: s.serverInfo || null, syncKind: s.syncKind, ms: Date.now() - t0 };
        } catch (e) {
          liveRan += 1; liveFailed += 1;
          row.live = { ok: false, error: e && e.message ? e.message : String(e), ms: Date.now() - t0 };
        }
      }
    }
    const installerCounts = {};
    for (const row of rows) installerCounts[row.installer] = (installerCounts[row.installer] || 0) + 1;
    const mappingFailed = rows.filter((r) => !r.mapped).map((r) => r.id);
    const settingsFailed = rows.filter((r) => !r.hasSettings || !r.hasInitOptions).map((r) => r.id);
    const guidesMissing = rows.filter((r) => r.installer === 'manual' && !r.hasGuide).map((r) => r.id);
    return {
      ok: mappingFailed.length === 0 && settingsFailed.length === 0 && guidesMissing.length === 0 && liveFailed === 0,
      live, total: rows.length, available: rows.filter((r) => r.available).length, mapped: rows.filter((r) => r.mapped).length,
      mappingFailed, settingsFailed, guidesMissing, installerCounts, liveRan, livePassed, liveFailed, rows,
    };
  }

  async function stopAll() {
    const list = [...sessions.values()];
    sessions.clear();
    await Promise.all(list.map((s) => s.stop().catch(() => s.destroy())));
  }
  function dispose() {
    if (evictTimer) { try { clearInterval(evictTimer); } catch (_) { /* ignore */ } evictTimer = null; }
    for (const s of sessions.values()) { try { s.destroy(); } catch (_) { /* ignore */ } }
    sessions.clear();
  }

  const guide = '# Marina LSP orchestration\n\nMarina lazily starts locally installed language servers over LSP stdio (no downloads, no edits applied). Read-only queries (1-based line/character positions):\n\n- `lsp_status` — server availability/state/install hints\n- `lsp_diagnostics` — diagnostics with counts, generation, tags/relatedInformation/codeDescription and optional symbol grouping\n- `lsp_diagnostics_all` — aggregate diagnostics across every matching server (or explicit servers), with per-server counts/errors and combined results\n- `lsp_definition`, `lsp_declaration`, `lsp_type_definition`, `lsp_references`, `lsp_implementation`, `lsp_hover`\n- `lsp_document_symbols` — nested + flat symbols with namePath/relativePath (cached by file mtime + hash)\n- `lsp_workspace_symbols` — running server(s), a specific `server`, or `all: true`\n- `lsp_completion`, `lsp_signature_help`\n- `lsp_code_actions`, `lsp_prepare_rename` (renameability/range/placeholder), `lsp_rename_preview`, `lsp_format_preview` — preview only\n- `lsp_rename`, `lsp_rename_file`, `lsp_create_file`, `lsp_delete_file`, `lsp_workspace_edit_apply`, `lsp_format_document`, `lsp_code_action_apply` — preview by default (diffs included for multi-file refactors); `apply:true` applies guarded WorkspaceEdits inside allowed roots (gated by modes/policy, audited). `lsp_rename_file`/`lsp_create_file`/`lsp_delete_file` query workspace/willRenameFiles|willCreateFiles|willDeleteFiles and perform file operations with did*/watched-file updates; `lsp_workspace_edit_apply` supports raw WorkspaceEdit text edits + ordered documentChanges + resource operations (create/rename/delete) + changeAnnotations atomically; `lsp_code_action_apply` supports 1-based ranges and codeAction/resolve; optional verify/rollbackOnNewErrors re-checks real LSP diagnostics and restores files/paths on new errors\n- `lsp_find_symbol` — workspace/document/cache symbol search with namePath\n- `lsp_safe_delete`, `lsp_move_symbol`, `lsp_inline_symbol` — own clean-room refactors (preview by default; apply:true guarded; safe_delete blocks external refs unless force:true; inline supports simple single-line initializers; move accepts optional new target file)\n- `lsp_call_hierarchy`, `lsp_type_hierarchy` — call/type hierarchy (incoming/outgoing calls, supertypes/subtypes, depth 1-3)\n- `lsp_inlay_hints`, `lsp_code_lens`, `lsp_folding_ranges`, `lsp_document_links` — code intelligence (hints/lenses/folding/links; read-only, server commands never executed)\n- `lsp_semantic_tokens` - decoded full-file semantic tokens using the server legend (type + modifiers + ranges)\n- `lsp_document_highlights` - occurrence highlights at a position (text/read/write kinds)\n- `lsp_selection_ranges` - nested smart selection range chain at a position\n- `lsp_workspace_diagnostics` - bounded workspace diagnostics across matching project files (server/path/pattern filters; read-only)\n- `lsp_range_formatting_preview`, `lsp_on_type_formatting_preview` - read-only formatting previews for a 1-based range or trigger character\n- `lsp_document_colors`, `lsp_color_presentation` - document color ranges (hex/rgba) and color presentation previews (read-only)\n- `lsp_semantic_tokens_range` - decoded semantic tokens for a validated 1-based range\n- `lsp_definition_all`, `lsp_references_all`, `lsp_hover_all` — multi-server semantic aggregation with per-server status and deduped locations/combined hover\n- `lsp_document_link_resolve` — documentLink/resolve when supported (index/range/link selection)\n- `lsp_semantic_tokens_delta` — semanticTokens/full/delta with cached resultId and incremental edit application\n- `lsp_save_document` — textDocument/didSave notification (optional includeText)\n- `lsp_code_intelligence` now optionally includes diagnosticsAll, signatureHelp, codeActions, documentHighlights, semanticTokens, inlayHints, callHierarchy, typeHierarchy, selectionRanges, documentDiagnostic and completion\n- Pull diagnostics cache resultId and send previousResultId for unchanged shortcuts; signatureHelp supports triggerKind/triggerCharacter/isRetrigger context\n- `lsp_diagnostics_summary` — project diagnostics health aggregate (by server/source/severity/code/top files, clean vs dirty); `lsp_workspace_diagnostics` supports allServers/servers\n- `lsp_organize_imports` / `lsp_fix_all` — request organize-imports or combine/resolve all matching source.fixAll code-actions into one WorkspaceEdit with preview/diff/apply/verify/rollback\n- `lsp_linked_editing_ranges` - linked editing ranges at a position (tags/regions)\n- `lsp_inline_values` - inline debugger values for a 1-based range\n- `lsp_monikers` - moniker identifiers for a position\n- `lsp_completion_resolve`, `lsp_code_action_resolve`, `lsp_code_lens_resolve`, `lsp_inlay_hint_resolve`, `lsp_workspace_symbol_resolve` - server resolve enrichment previews (read-only; commands/edits never executed)\n- `lsp_document_diagnostic` - explicit pull diagnostics for one document (kind/resultId/unchanged-aware)\n- `lsp_workspace_diagnostic` - protocol workspace pull diagnostics across servers (per-server capability errors isolated)\n- `lsp_set_trace` - set $/setTrace verbosity (off/messages/verbose) on a server session\n- `lsp_restart_server` / `lsp_stop_server` - restart or stop a language-server session by recipe id (denied in read-only modes)\n- `lsp_will_save_edits` - preview willSaveWaitUntil edits for a document (reason 1 manual | 2 after-delay | 3 before-focus-change; never applied)\n- `lsp_send_configuration` - push workspace/didChangeConfiguration settings to a server session (custom settings or recipe defaults; denied in read-only modes)\n- `lsp_smoke` — per-recipe catalog smoke matrix (mapping/settings/guide/install checks; optional live:true initializes available servers)\n\nIncremental ranged didChange sync is used when a server advertises textDocumentSync change=2; created files get a didOpen+didClose discovery workaround; idle sessions are evicted after idleTimeoutMs and the pool is capped by maxRunning; multiple roots from config roots are scanned, initialized as workspaceFolders and resolved for relative paths. Missing servers fall back to Marina own heuristic tools (`semantic`, `code-tools`). Configure overrides under the `lsp` adapter `servers` key (command, args, initOptions, settings). File changes are synced via didChange and workspace/didChangeWatchedFiles; the symbol cache lives under $MARINA_HOME/lsp-cache.\n';

  return {
    projectDir,
    recipes: () => recipes().map((r) => ({ id: r.id, name: r.name, languages: r.languages, extensions: r.extensions, command: r.command, args: r.args, installHint: r.installHint, enabled: r.enabled, available: !!r.resolvedCommand, binary: r.resolvedCommand, settings: r.settings, initOptions: r.initOptions, installer: r.install ? publicInstaller(r) : { kind: 'manual', supported: false, hint: r.installHint || '' } })),
    status,
    diagnostics,
    diagnosticsAll,
    diagnosticsSummary,
    documentLinkResolve,
    semanticTokensDelta,
    definitionAll,
    referencesAll,
    hoverAll,
    saveDocument,
    organizeImports,
    fixAll,
    renameFile,
    createFile,
    deleteFile,
    workspaceEditApply,
    definition,
    declaration,
    typeDefinition,
    references,
    hover,
    documentSymbols,
    workspaceSymbols,
    implementation,
    completion,
    signatureHelp,
    codeActions,
    prepareRename,
    renamePreview,
    rename,
    formatPreview,
    rangeFormattingPreview,
    onTypeFormattingPreview,
    formatDocument,
    codeActionApply,
    findSymbol,
    safeDeleteSymbol,
    moveSymbol,
    inlineSymbol,
    callHierarchy,
    typeHierarchy,
    inlayHints,
    codeLens,
    foldingRanges,
    documentLinks,
    semanticTokensRange,
    linkedEditingRanges,
    inlineValues,
    monikers,
    workspaceDiagnostics,
    documentDiagnostic,
    workspaceDiagnostic,
    setTrace,
    restartServer,
    stopServer,
    willSaveEdits,
    sendConfiguration,
    completionResolve,
    codeActionResolve,
    codeLensResolve,
    inlayHintResolve,
    workspaceSymbolResolve,
    documentColors,
    colorPresentation,
    semanticTokens,
    documentHighlights,
    selectionRanges,
    smoke,
    evictIdle,
    invalidateRecipesCache,
    matchLanguages,
    syncWatchedFiles,
    stopAll,
    dispose,
    guide,
  };
}

module.exports = {
  createLspService,
  languageForFile,
  findExecutable,
  buildSpawnSpec,
  RECIPES,
  FILE_MAP,
  managedLspRoot,
  managedLspBinDirs,
  recipeIdsForLanguage,
  LSP_INSTALL_PROVIDERS,
};
