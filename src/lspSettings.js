'use strict';
/**
 * Language-specific default LSP `settings` and `initializationOptions` for
 * every recipe in Marina's own catalog (MIT). These are sent to each server on
 * initialize / workspace/configuration; user overrides in
 * adapters.lsp.servers.<id>.settings / .initOptions replace them.
 */
const FORMATTER = { provideFormatter: true };

const LSP_SETTINGS = {
  typescript: {
    initOptions: { hostInfo: 'marina', tsserver: { logVerbosity: 'off' } },
    settings: { typescript: { inlayHints: { parameterNames: { enabled: 'literals' } }, updateImportsOnFileMove: { enabled: 'always' } }, javascript: { inlayHints: { parameterNames: { enabled: 'literals' } } } },
  },
  python: {
    initOptions: { python: { analysis: { typeCheckingMode: 'basic', autoSearchPaths: true, useLibraryCodeForTypes: true } } },
    settings: { python: { analysis: { typeCheckingMode: 'basic', autoSearchPaths: true, useLibraryCodeForTypes: true, diagnosticMode: 'openFilesOnly' }, venvPath: '.', venv: '.venv' }, pyright: { disableOrganizeImports: false } },
  },
  go: {
    initOptions: { usePlaceholders: true },
    settings: { gopls: { usePlaceholders: true, analyses: { unusedparams: true }, staticcheck: true } },
  },
  dart: {
    initOptions: { onlyAnalyzeProjectsWithOpenFiles: false, suggestFromUnimportedLibraries: true },
    settings: { dart: { analysisExcludedFolders: ['.dart_tool', 'build'] } },
  },
  bash: {
    initOptions: { hostInfo: 'marina' },
    settings: { bashIde: { globPattern: '*', shellcheckEnabled: true, explainshellEnabled: true } },
  },
  terraform: {
    initOptions: { index: { ignoreDirectoryNames: ['.terraform'] } },
    settings: { terraform: { experimentalFeatures: { validateOnSave: true }, indexing: { ignoreDirectoryNames: ['.terraform'] } } },
  },
  yaml: {
    initOptions: { yaml: { validate: true, schemaStore: { enable: true } } },
    settings: { yaml: { validate: true, schemaStore: { enable: true }, format: { enable: true } } },
  },
  json: {
    initOptions: FORMATTER,
    settings: { json: { validate: { enable: true }, format: { enable: true }, schemas: [] } },
  },
  css: {
    initOptions: FORMATTER,
    settings: { css: { validate: true, lint: { unknownAtRules: 'ignore' } }, scss: { validate: true }, less: { validate: true } },
  },
  html: {
    initOptions: FORMATTER,
    settings: { html: { suggest: { html5: true }, validate: { scripts: true, styles: true } } },
  },
  c: {
    initOptions: { clangdFileStatus: true },
    settings: { clangd: { arguments: ['--background-index', '--clang-tidy'], fallbackFlags: ['-std=c++17'], compilationDatabasePath: 'build' } },
  },
  rust: {
    initOptions: { cargo: { allFeatures: false, buildScripts: { enable: true } }, checkOnSave: true, procMacro: { enable: true } },
    settings: { 'rust-analyzer': { checkOnSave: true, cargo: { allFeatures: false }, inlayHints: { typeHints: true } } },
  },
  kotlin: {
    initOptions: FORMATTER,
    settings: { kotlin: { languageServer: { autoUpdate: false }, compiler: { jvmTarget: '17' } } },
  },
  swift: {
    initOptions: FORMATTER,
    settings: { swift: { sourcekitLsp: { backgroundIndexing: true }, formatting: { enabled: true } } },
  },
  dockerfile: {
    initOptions: FORMATTER,
    settings: { docker: { languageserver: { formatter: { tabSize: 4 } } } },
  },
  markdown: {
    initOptions: FORMATTER,
    settings: { markdown: { validate: true, formatter: { enabled: true } } },
  },
  sql: {
    initOptions: { lowerCaseKeywords: false },
    settings: { sqls: { lowerCaseKeywords: false, connections: [] } },
  },
  java: {
    initOptions: { settings: { java: { signatureHelp: { enabled: true }, contentProvider: { preferred: 'fernflower' } } } },
    settings: { java: { signatureHelp: { enabled: true }, configuration: { updateBuildConfiguration: 'automatic' }, import: { gradle: { enabled: true }, maven: { enabled: true } } } },
  },
  csharp: {
    initOptions: FORMATTER,
    settings: { csharp: { maxProjectFileCountForDiagnosticAnalysis: 1000 } },
  },
  fsharp: {
    initOptions: FORMATTER,
    settings: { FSharp: { diagnostics: { simplifyNames: true, unusedOpens: true, unusedDeclarations: true } } },
  },
  ruby: {
    initOptions: { formatter: 'auto', diagnostics: true },
    settings: { rubyLsp: { formatter: 'auto', diagnostics: true } },
  },
  php: {
    initOptions: FORMATTER,
    settings: { phpactor: { language_server_php_cs_fixer_enabled: true, language_server_worse_reflection_fallback: true } },
  },
  lua: {
    initOptions: FORMATTER,
    settings: { Lua: { runtime: { version: 'Lua 5.4' }, diagnostics: { globals: [] }, hint: { enable: true } } },
  },
  luau: {
    initOptions: FORMATTER,
    settings: { 'luau-lsp': { fflags: {}, platform: 'standard' } },
  },
  elixir: {
    initOptions: FORMATTER,
    settings: { elixirLS: { dialyzerEnabled: false, fetchDeps: false, suggestSpecs: true } },
  },
  clojure: {
    initOptions: FORMATTER,
    settings: { 'clojure-lsp': { showDocsOnHover: true, hover: { arityOnHover: true } } },
  },
  scala: {
    initOptions: FORMATTER,
    settings: { metals: { showImplicitArguments: true, showInferredType: true } },
  },
  haskell: {
    initOptions: FORMATTER,
    settings: { haskell: { plugin: { rename: { config: { diff: false } } }, formattingProvider: 'ormolu' } },
  },
  elm: {
    initOptions: FORMATTER,
    settings: { elmLS: { elmAnalyseTrigger: 'change', elmFormatPath: 'elm-format' } },
  },
  vue: {
    initOptions: { vue: { compiler: { target: 3 } } },
    settings: { vue: { inlayHints: { ref: true }, takeBuiltinDirectives: true } },
  },
  svelte: {
    initOptions: { typescript: { enable: true } },
    settings: { svelte: { plugin: { svelte: { enable: true } }, typescript: { enable: true } } },
  },
  astro: {
    initOptions: { configuration: { typescript: { enabled: true } } },
    settings: { astro: { typescript: { enabled: true }, diagnostics: { enabled: true } } },
  },
  toml: {
    initOptions: FORMATTER,
    settings: { evenBetterToml: { schema: { enabled: true } }, taplo: { formatter: { alignEntries: true } } },
  },
  tex: {
    initOptions: FORMATTER,
    settings: { texlab: { build: { onSave: false }, chktex: { onOpenAndSave: false }, diagnostics: { ignoredWarnings: [] } } },
  },
  nix: {
    initOptions: FORMATTER,
    settings: { nix: { server: { path: 'nixd' }, formatting: { command: ['nixfmt'] } } },
  },
  zig: {
    initOptions: FORMATTER,
    settings: { zls: { enable_semantic_tokens: true, enable_inlay_hints: true } },
  },
  ocaml: {
    initOptions: FORMATTER,
    settings: { ocaml: { codelens: { enabled: true }, extendedHover: { enabled: true } } },
  },
  erlang: {
    initOptions: FORMATTER,
    settings: { erlang_ls: { diagnostics: { enabled: true }, indexes: { enabled: true } } },
  },
  gleam: {
    initOptions: FORMATTER,
    settings: { gleam: { lsp: { diagnostics: true }, formatter: 'gleam format' } },
  },
  crystal: {
    initOptions: FORMATTER,
    settings: { scry: { mainFile: 'src/main.cr', includeImplicitNil: true } },
  },
  ada: {
    initOptions: FORMATTER,
    settings: { ada: { projectFile: '', defaultCharset: 'utf-8' } },
  },
  pascal: {
    initOptions: FORMATTER,
    settings: { pascal: { formatter: { enabled: true }, suggest: { enabled: true } } },
  },
  groovy: {
    initOptions: FORMATTER,
    settings: { groovy: { diagnostics: true, formatting: { enabled: true } } },
  },
  haxe: {
    initOptions: FORMATTER,
    settings: { haxe: { enableCodeLens: true, enableDiagnostics: true } },
  },
  lean: {
    initOptions: FORMATTER,
    settings: { lean4: { typeInlayHints: true, showGoalImmediately: true } },
  },
  matlab: {
    initOptions: FORMATTER,
    settings: { matlab: { lint: true, indexWorkspace: true } },
  },
  fortran: {
    initOptions: FORMATTER,
    settings: { fortls: { hover_signature: true, use_signature_help: true, lowercase_intrinsics: false }, fortran: { freeFormDialect: 'auto' } },
  },
  r: {
    initOptions: FORMATTER,
    settings: { r: { languageserver: { diagnostics: true }, brackets: { complete: true } } },
  },
  perl: {
    initOptions: FORMATTER,
    settings: { perlnavigator: { perlPath: 'perl', perltidyProfile: '', includePaths: [] } },
  },
  qml: {
    initOptions: FORMATTER,
    settings: { qml: { qmlls: { useLatest: true }, format: { enabled: true } } },
  },
  gdscript: {
    initOptions: FORMATTER,
    settings: { godot: { editor: { lsp: { port: 6005, enabled: true } } } },
  },
  solidity: {
    initOptions: FORMATTER,
    settings: { solidity: { formatter: 'forge', validate: true } },
  },
  svg: {
    initOptions: FORMATTER,
    settings: { xml: { format: { enabled: true }, validation: { enabled: true, noGrammar: 'ignore' } } },
  },
  graphql: {
    initOptions: FORMATTER,
    settings: { graphql: { validate: true, schema: [] } },
  },
  fish: {
    initOptions: FORMATTER,
    settings: { fish: { diagnostic: { enabled: true }, formatter: { enabled: true } } },
  },
  typst: {
    initOptions: FORMATTER,
    settings: { typst: { formatter: 'typstyle', diagnostics: true } },
  },
  vhdl: {
    initOptions: FORMATTER,
    settings: { vhdl: { standard: '2008', workspace: '.', libraries: {} } },
  },
  asm: {
    initOptions: FORMATTER,
    settings: { asm: { architecture: 'x86_64', syntax: 'intel' } },
  },
  d: {
    initOptions: FORMATTER,
    settings: { serveD: { formatter: 'dfmt' } },
  },
  tcl: {
    initOptions: FORMATTER,
    settings: { tcl: { diagnostics: true, formatter: true } },
  },
  vala: {
    initOptions: FORMATTER,
    settings: { vala: { diagnostics: true, formatting: true } },
  },
  jsonnet: {
    initOptions: FORMATTER,
    settings: { jsonnet: { format: { enabled: true }, diagnostics: true } },
  },
  'golang-html': {
    initOptions: { usePlaceholders: true },
    settings: { gopls: { usePlaceholders: true, templateExtensions: ['.gotmpl', '.tmpl', '.tpl'] } },
  },
  powershell: {
    initOptions: FORMATTER,
    settings: { powershell: { enableFormatter: true, codeLens: { referencesCodeLens: { enabled: true } } } },
  },
  xeus: {
    initOptions: FORMATTER,
    settings: { esbonio: { server: { logLevel: 'warning' }, sphinx: { enabled: true } } },
  },
  jinja: {
    initOptions: FORMATTER,
    settings: { jinja: { diagnostics: true, format: true } },
  },
  cmake: {
    initOptions: FORMATTER,
    settings: { cmake: { format: { enabled: true }, lint: { enabled: true } } },
  },
  proto: {
    initOptions: FORMATTER,
    settings: { protobuf: { compileOnSave: true, diagnostics: true } },
  },
  'yaml-ansible': {
    initOptions: FORMATTER,
    settings: { ansible: { validation: { enabled: true }, completion: { provide: true } } },
  },
  angular: {
    initOptions: FORMATTER,
    settings: { angular: { trace: { server: 'off' }, schematics: { enabled: true } } },
  },
  'docker-compose': {
    initOptions: FORMATTER,
    settings: { docker: { languageserver: { formatter: { tabSize: 2 } }, compose: { validate: true } } },
  },
  cuda: {
    initOptions: { clangdFileStatus: true },
    settings: { clangd: { arguments: ['--background-index', '--compile-commands-dir=build'], fallbackFlags: ['-x', 'cuda'], compilationDatabasePath: 'build' } },
  },
  opencl: {
    initOptions: { clangdFileStatus: true },
    settings: { clangd: { arguments: ['--background-index'], fallbackFlags: ['-x', 'cl', '-cl-std=CL2.0'] } },
  },
  systemverilog: {
    initOptions: FORMATTER,
    settings: { systemverilog: { lint: { enabled: true }, format: { enabled: true } } },
  },
  nushell: {
    initOptions: FORMATTER,
    settings: { nushell: { lsp: { enable: true, diagnostics: true } } },
  },
  racket: {
    initOptions: FORMATTER,
    settings: { racket: { langserver: { enabled: true }, formatter: { enabled: true } } },
  },
  scheme: {
    initOptions: FORMATTER,
    settings: { scheme: { diagnostics: true, format: true } },
  },
  vbnet: {
    initOptions: FORMATTER,
    settings: { omnisharp: { enableEditorConfigSupport: true, organizeImports: false } },
  },
  wolfram: {
    initOptions: FORMATTER,
    settings: { wolfram: { diagnostics: true, format: true } },
  },
};

function settingsForRecipe(id) {
  const e = LSP_SETTINGS[id];
  if (!e) return { settings: {}, initOptions: {} };
  return { settings: e.settings || {}, initOptions: e.initOptions || {} };
}

module.exports = { LSP_SETTINGS, settingsForRecipe };
