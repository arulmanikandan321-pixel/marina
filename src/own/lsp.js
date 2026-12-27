'use strict';
/**
 * Marina own LSP adapter (MIT): exposes language-server queries, guarded
 * preview/apply refactors, and the per-recipe smoke matrix.
 * Lazily starts installed LSP servers; never downloads servers at startup/status.
 */
const { text, errResult, promptArg } = require('./filesystem');
const { createLspService } = require('../lsp');

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function str(desc) { return { type: 'string', description: desc }; }
function num(desc) { return { type: 'number', description: desc }; }
function bool(desc) { return { type: 'boolean', description: desc }; }

function wrap(handler) {
  return async (args) => {
    try { return await handler(args || {}); }
    catch (e) { return errResult(e && e.message ? e.message : String(e)); }
  };
}

function createLspOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const service = createLspService(cfg, ctx);
  const posProps = { path: str('File path (absolute or relative to project root)'), line: num('1-based line number'), character: num('1-based column/character number') };

  const tools = [
    {
      name: 'lsp_status',
      description: 'Report configured LSP servers: availability on PATH, install hints, running state, binary paths and server info. Read-only; lazily starts nothing.',
      inputSchema: { type: 'object', properties: {} },
      handler: wrap(async () => jsonText(service.status())),
    },
    {
      name: 'lsp_diagnostics',
      description: 'Get LSP diagnostics (errors, warnings, info, hints) for a file using its installed language server. Read-only. Calls missing servers return install hints.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path (absolute or relative to project root)'),
          severity: str('Optional severity filter: error|warning|information|hint'),
          maxDiagnostics: num('Max diagnostics to return (default 200, max 500)'),
          groupBySymbol: bool('Group diagnostics by owning symbol (default true)'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.diagnostics(a))),
    },
    {
      name: 'lsp_diagnostics_all',
      description: 'Aggregate real LSP diagnostics for one file across every matching enabled/available language server (or explicit servers filter). Preserves tags, relatedInformation and codeDescription; reports per-server counts/source/errors. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path (absolute or relative to project root)'),
          servers: { type: 'array', items: { type: 'string' }, description: 'Optional explicit server ids to include' },
          server: str('Optional single server id'),
          severity: str('Optional severity filter: error|warning|information|hint'),
          maxDiagnostics: num('Max diagnostics overall (default 200, max 500)'),
          groupBySymbol: bool('Group diagnostics by owning symbol (default true)'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.diagnosticsAll(a))),
    },
    {
      name: 'lsp_diagnostics_summary',
      description: 'Compact real-world project diagnostics health summary across bounded workspace files and all matching servers (or explicit servers): severity/server/source/code aggregates, top files/codes, clean vs dirty counts, errors. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('Optional relative path prefix filter'),
          pattern: str('Optional relative path substring filter'),
          server: str('Optional single server id'),
          servers: { type: 'array', items: { type: 'string' }, description: 'Optional explicit server ids' },
          severity: str('Optional severity filter: error|warning|information|hint'),
          maxFiles: num('Max workspace files to scan (default 100, max 200)'),
          allServers: bool('Query all matching servers per file (default true; false = first matching server)'),
        },
      },
      handler: wrap(async (a) => jsonText(await service.diagnosticsSummary(a))),
    },
    {
      name: 'lsp_workspace_diagnostics',
      description: 'Get bounded workspace diagnostics across matching project files (optional server/path/pattern/severity filters, maxFiles 1-50). Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          server: str('Optional LSP recipe/server id'), servers: { type: 'array', items: { type: 'string' }, description: 'Optional explicit server ids to query per file' },
          allServers: bool('Aggregate diagnostics from all matching servers per file (default false = first matching server)'),
          path: str('Optional relative path prefix filter'), pattern: str('Optional relative path substring filter'),
          severity: str('Optional severity filter: error|warning|information|hint'), maxFiles: num('Max files to scan (default 10, max 200)'), maxDiagnostics: num('Max diagnostics per file (default 50, max 500)'),
        },
      },
      handler: wrap(async (a) => jsonText(await service.workspaceDiagnostics(a))),
    },
    {
      name: 'lsp_document_diagnostic',
      description: 'Pull diagnostics for one document via textDocument/diagnostic (supports identifier/previousResultId chaining; kind/resultId returned). Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path'), identifier: str('Optional diagnostic identifier'), previousResultId: str('Optional previous result id (unchanged shortcut)'),
          maxDiagnostics: num('Max diagnostics (default 200, max 500)'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.documentDiagnostic(a))),
    },
    {
      name: 'lsp_workspace_diagnostic',
      description: 'Pull workspace diagnostics via workspace/diagnostic from available server(s) (optional single server filter). Read-only; unsupported servers are reported per-server.',
      inputSchema: {
        type: 'object',
        properties: {
          server: str('Optional single LSP recipe/server id'), identifier: str('Optional diagnostic identifier'), previousResultId: str('Optional previous workspace result id'),
          limit: num('Max diagnostics shown overall (default 200, max 2000)'),
        },
      },
      handler: wrap(async (a) => jsonText(await service.workspaceDiagnostic(a))),
    },
    {
      name: 'lsp_definition',
      description: 'Find go-to-definition locations for a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: posProps, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.definition(a))),
    },
    {
      name: 'lsp_definition_all',
      description: 'Multi-server aggregate go-to-definition for a position: queries every matching enabled/available language server (or explicit servers/server filter), dedupes locations and records which servers contributed. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, server: str('Optional single server id'), servers: { type: 'array', items: { type: 'string' }, description: 'Optional explicit server ids' } }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.definitionAll(a))),
    },
    {
      name: 'lsp_declaration',
      description: 'Find declaration locations for a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: posProps, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.declaration(a))),
    },
    {
      name: 'lsp_type_definition',
      description: 'Find type definition locations for a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: posProps, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.typeDefinition(a))),
    },
    {
      name: 'lsp_references',
      description: 'Find symbol references for a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, includeDeclaration: bool('Include declaration (default true)') }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.references(a))),
    },
    {
      name: 'lsp_references_all',
      description: 'Multi-server aggregate symbol references for a position: queries all matching servers (or explicit filter), dedupes locations with contributing servers metadata. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, includeDeclaration: bool('Include declaration (default true)'), server: str('Optional single server id'), servers: { type: 'array', items: { type: 'string' } } }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.referencesAll(a))),
    },
    {
      name: 'lsp_hover',
      description: 'Get type/documentation hover info for a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: posProps, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.hover(a))),
    },
    {
      name: 'lsp_hover_all',
      description: 'Multi-server aggregate hover/type/documentation at a position: returns per-server hover payloads plus a combined markdown document. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, server: str('Optional single server id'), servers: { type: 'array', items: { type: 'string' } } }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.hoverAll(a))),
    },
    {
      name: 'lsp_document_symbols',
      description: 'List document symbols (classes/functions/variables) for a file using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: { path: str('File path (absolute or relative to project root)'), noCache: bool('Bypass persistent symbol cache') }, required: ['path'] },
      handler: wrap(async (a) => jsonText(await service.documentSymbols(a))),
    },
    {
      name: 'lsp_implementation',
      description: 'Find implementation locations for a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: posProps, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.implementation(a))),
    },
    {
      name: 'lsp_completion',
      description: 'Get completion suggestions at a position (1-based line/character) using an installed LSP server. Read-only; capped and summarized.',
      inputSchema: { type: 'object', properties: { ...posProps, triggerCharacter: str('Optional trigger character'), limit: num('Max completion items (default 50, max 200)') }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.completion(a))),
    },
    {
      name: 'lsp_signature_help',
      description: 'Get signature help at a position (1-based line/character) using an installed LSP server. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, triggerKind: { type: 'number', description: 'Trigger kind 1=invoked, 2=triggerCharacter, 3=contentChange' }, triggerCharacter: str('Single trigger character for triggerKind 2'), isRetrigger: bool('Is retrigger'), activeSignatureHelp: { type: 'object', description: 'Previous SignatureHelp for retrigger context' } }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.signatureHelp(a))),
    },
    {
      name: 'lsp_code_actions',
      description: 'List code actions (quick fixes/refactors) at a position or range using an installed LSP server. Read-only preview; actions are not executed.',
      inputSchema: {
        type: 'object',
        properties: {
          ...posProps,
          range: { type: 'object', description: 'Optional range {start:{line,character}, end:{line,character}} (1-based)' },
          only: str('Optional code action kind filter (e.g. quickfix)'),
          diagnostics: { type: 'array', description: 'Optional LSP diagnostics context' },
          limit: num('Max actions to return (default 50, max 100)'),
        },
        required: ['path', 'line', 'character'],
      },
      handler: wrap(async (a) => jsonText(await service.codeActions(a))),
    },
    {
      name: 'lsp_prepare_rename',
      description: 'Check whether the symbol at a position is renameable and return the range/placeholder without renaming. Read-only.',
      inputSchema: { type: 'object', properties: posProps, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.prepareRename(a))),
    },
    {
      name: 'lsp_rename_preview',
      description: 'Preview a workspace-wide rename WorkspaceEdit (1-based line/character + newName) without applying any file changes. Returns per-file edits and root containment flags.',
      inputSchema: { type: 'object', properties: { ...posProps, newName: str('New symbol name') }, required: ['path', 'line', 'character', 'newName'] },
      handler: wrap(async (a) => jsonText(await service.renamePreview(a))),
    },
    {
      name: 'lsp_format_preview',
      description: 'Preview document formatting edits using an installed LSP server without applying them. Returns edits in 1-based ranges.',
      inputSchema: { type: 'object', properties: { path: str('File path'), tabSize: num('Tab size (default 2)'), insertSpaces: bool('Use spaces (default true)') }, required: ['path'] },
      handler: wrap(async (a) => jsonText(await service.formatPreview(a))),
    },
    {
      name: 'lsp_range_formatting_preview',
      description: 'Preview formatting edits for a 1-based range {start:{line,character}, end:{line,character}} without applying them. Read-only preview.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), range: { type: 'object', description: '1-based range {start:{line,character}, end:{line,character}}' }, tabSize: num('Tab size (default 2)'), insertSpaces: bool('Use spaces (default true)') },
        required: ['path', 'range'],
      },
      handler: wrap(async (a) => jsonText(await service.rangeFormattingPreview(a))),
    },
    {
      name: 'lsp_on_type_formatting_preview',
      description: 'Preview formatting edits triggered by typing a single character at a 1-based position, without applying them. Read-only preview.',
      inputSchema: {
        type: 'object',
        properties: { ...posProps, ch: str('Single trigger character (e.g. ; or })'), tabSize: num('Tab size (default 2)'), insertSpaces: bool('Use spaces (default true)') },
        required: ['path', 'line', 'character', 'ch'],
      },
      handler: wrap(async (a) => jsonText(await service.onTypeFormattingPreview(a))),
    },
    {
      name: 'lsp_find_symbol',
      description: 'Find symbols across workspace symbols, document symbols (optional path) and the persistent symbol cache. Returns namePath/relativePath/line/column; read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          query: str('Symbol name or substring'),
          path: str('Optional file path to search document symbols in'),
          server: str('Optional LSP server id (or "all")'),
          all: bool('Query all enabled available LSP servers'),
          limit: num('Max symbols (default 100, max 300)'),
        },
        required: ['query'],
      },
      handler: wrap(async (a) => jsonText(await service.findSymbol(a))),
    },
    {
      name: 'lsp_rename',
      description: 'Rename a symbol via LSP. Previews the workspace-wide WorkspaceEdit + unified diffs by default (applied:false); set apply:true to apply edits atomically inside allowed roots (requires adapters.lsp.allowWrite=true). Optional verify/rollbackOnNewErrors uses real LSP diagnostics to detect regressions and restore files.',
      inputSchema: {
        type: 'object',
        properties: {
          ...posProps, newName: str('New symbol name'), apply: bool('Apply edits (default false = preview only)'),
          verify: bool('After apply, re-query LSP diagnostics for touched files and report delta (default false)'),
          rollbackOnNewErrors: bool('If verification finds new errors, restore all touched files (implies verify)'),
        },
        required: ['path', 'line', 'character', 'newName'],
      },
      handler: wrap(async (a) => jsonText(await service.rename(a))),
    },
    {
      name: 'lsp_rename_file',
      description: 'LSP-backed file rename/move refactor: queries workspace/willRenameFiles on capable language servers, previews resulting import/reference WorkspaceEdit + diffs, and with apply:true applies text edits then renames the file atomically inside allowed roots (requires adapters.lsp.allowWrite=true; sends didRenameFiles/watched-file events). Optional verify/rollbackOnNewErrors uses real LSP diagnostics.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('Existing source file path (absolute or relative to project root)'),
          targetPath: str('Destination file path (absolute or relative to project root; parent dir must exist)'),
          overwrite: bool('Allow replacing an existing regular target file (default false)'),
          apply: bool('Apply previewed edits and rename the file (default false = preview only)'),
          verify: bool('After apply, verify touched files with LSP diagnostics'),
          rollbackOnNewErrors: bool('Rollback file rename and text edits if verification finds new LSP errors'),
        },
        required: ['path', 'targetPath'],
      },
      handler: wrap(async (a) => jsonText(await service.renameFile(a))),
    },
    {
      name: 'lsp_create_file',
      description: 'LSP-backed file creation: queries workspace/willCreateFiles, previews resulting import/reference edits + diffs, then with apply:true applies those edits and creates the file with provided content inside allowed roots (requires adapters.lsp.allowWrite=true). Supports overwrite guard and verify/rollbackOnNewErrors LSP diagnostics verification.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('Target file path (absolute or relative to project root)'),
          content: str('Initial file content (default empty)'),
          overwrite: bool('Allow replacing an existing regular file (default false)'),
          apply: bool('Create the file and apply previewed edits (default false = preview only)'),
          verify: bool('Verify touched files with real LSP diagnostics after apply'),
          rollbackOnNewErrors: bool('Restore files if verification finds new LSP errors'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.createFile(a))),
    },
    {
      name: 'lsp_delete_file',
      description: 'LSP-backed file deletion: queries workspace/willDeleteFiles, previews resulting import/reference edits + diffs, then with apply:true applies edits and deletes the regular file inside allowed roots (requires adapters.lsp.allowWrite=true; refuses directories/symlinks/hardlinks). Notifies watched files + didDeleteFiles; optional verify/rollbackOnNewErrors restores files on new LSP errors.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('Existing regular file path (absolute or relative to project root)'),
          apply: bool('Apply previewed edits and delete the file (default false = preview only)'),
          verify: bool('Verify remaining touched files with real LSP diagnostics after apply'),
          rollbackOnNewErrors: bool('Restore deleted/edited files if verification finds new LSP errors'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.deleteFile(a))),
    },
    {
      name: 'lsp_format_document',
      description: 'Format a document via LSP. Previews text edits by default (applied:false); set apply:true to apply atomically inside allowed roots (requires adapters.lsp.allowWrite=true; gated by modes/policy).',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), tabSize: num('Tab size (default 2)'), insertSpaces: bool('Use spaces (default true)'), apply: bool('Apply edits (default false = preview only)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.formatDocument(a))),
    },
    {
      name: 'lsp_code_action_apply',
      description: 'Apply/resolve a code action by title or index at a position or 1-based selection range (selection-range extract/refactor actions supported; codeAction/resolve enriched when data + resolveProvider present). Previews WorkspaceEdit + unified diffs by default; set apply:true to apply atomically inside allowed roots (requires adapters.lsp.allowWrite=true). Optional verify/rollbackOnNewErrors checks LSP diagnostics after apply. Server commands are not executed.',
      inputSchema: {
        type: 'object',
        properties: {
          ...posProps,
          range: { type: 'object', description: 'Optional 1-based range {start:{line,character},end:{line,character}} for selection/refactor.extract code actions (line/character optional when range.start is supplied)' },
          title: str('Action title or substring'), index: num('Action index (default 0)'),
          only: { type: 'array', items: { type: 'string' }, description: 'Optional code action kinds filter (e.g. ["refactor.extract"], ["source.organizeImports"], ["quickfix"])' },
          triggerKind: num('Code action trigger kind (1 invoked, 2 automatic; default 1)'),
          diagnostics: { type: 'array', description: 'Optional diagnostics context' },
          resolve: bool('Resolve action via codeAction/resolve when data + resolveProvider present (default true)'),
          apply: bool('Apply edits (default false = preview only)'),
          verify: bool('After apply, re-query LSP diagnostics for touched files'),
          rollbackOnNewErrors: bool('If verification finds new errors, restore all touched files'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.codeActionApply(a))),
    },
    {
      name: 'lsp_organize_imports',
      description: 'Request the language server organize-imports code action (kind source.organizeImports). Previews WorkspaceEdit + unified diffs by default; apply:true applies atomically inside allowed roots (requires adapters.lsp.allowWrite=true), optional verify/rollbackOnNewErrors.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), apply: bool('Apply edits (default false preview)'), verify: bool('Verify with LSP diagnostics after apply'), rollbackOnNewErrors: bool('Restore files if verification finds new errors') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.organizeImports(a))),
    },
    {
      name: 'lsp_fix_all',
      description: 'Collect, resolve and combine all matching code actions (default kind source.fixAll; configurable only/range/title filters) into one WorkspaceEdit with unified diffs; preview by default, apply:true atomically applies inside allowed roots with optional verify/rollbackOnNewErrors.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path'), range: { type: 'object', description: 'Optional 1-based range {start:{line,character}, end:{line,character}}' },
          line: num('Optional 1-based line (when no range)'), character: num('Optional 1-based character'),
          only: { type: 'array', items: { type: 'string' }, description: 'Code action kinds to collect (default ["source.fixAll"])' },
          resolve: bool('Resolve actions with data via codeAction/resolve (default true)'),
          diagnostics: { type: 'array', description: 'Optional diagnostics context' },
          apply: bool('Apply merged edits (default false preview)'), verify: bool('Verify with LSP diagnostics after apply'), rollbackOnNewErrors: bool('Restore files if verification finds new errors'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.fixAll(a))),
    },
    {
      name: 'lsp_workspace_edit_apply',
      description: 'Preview or atomically apply a raw LSP WorkspaceEdit object inside allowed roots: text edits, ordered documentChanges and resource operations (create/rename/delete files with options), changeAnnotations, unified diff previews, dry preview by default; apply:true requires adapters.lsp.allowWrite=true and supports verify/rollbackOnNewErrors with real LSP diagnostics. Paths are validated/confined to configured roots; symlinks/hardlinks refused.',
      inputSchema: {
        type: 'object',
        properties: {
          edit: { type: 'object', description: 'LSP WorkspaceEdit JSON: {changes} or {documentChanges:[TextDocumentEdit|CreateFile|RenameFile|DeleteFile], changeAnnotations}' },
          apply: bool('Apply operations atomically (default false = preview only)'),
          verify: bool('After apply, verify touched existing files with LSP diagnostics'),
          rollbackOnNewErrors: bool('Restore all touched paths if verification finds new LSP errors'),
        },
        required: ['edit'],
      },
      handler: wrap(async (a) => jsonText(await service.workspaceEditApply(a))),
    },
    {
      name: 'lsp_workspace_symbols',
      description: 'Search workspace symbols using running LSP servers, or a specific server / first available server. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          query: str('Symbol search query (empty lists available symbols)'),
          server: str('Optional LSP server id (e.g. typescript, python, dart, bash, terraform, go) or "all"'),
          all: bool('Query all enabled available LSP servers (starts them lazily)'),
          limit: num('Max symbols to return (default 50, max 200)'),
        },
      },
      handler: wrap(async (a) => jsonText(await service.workspaceSymbols(a))),
    },
    {
      name: 'lsp_safe_delete',
      description: 'Safely delete a symbol declaration via its LSP document symbol range. Previews references and deletion edits by default (applied:false). Apply requires adapters.lsp.allowWrite=true, is blocked when references exist outside the declaration unless force:true; apply:true applies atomically inside allowed roots (gated by modes/policy).',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path (absolute or relative to a project root)'),
          line: num('1-based line of the symbol (optional if symbol/namePath given)'),
          character: num('1-based column of the symbol (optional)'),
          symbol: str('Symbol name or namePath to locate (optional)'),
          force: bool('Allow deletion even when external references exist (default false)'),
          apply: bool('Apply deletion (default false = preview only)'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.safeDeleteSymbol(a))),
    },
    {
      name: 'lsp_move_symbol',
      description: 'Move a symbol declaration text to another file (existing or new inside allowed roots). Previews source deletion + target insertion edits by default (applied:false); set apply:true to apply atomically (requires adapters.lsp.allowWrite=true). Moves declaration text only; imports/references are not rewritten.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('Source file path'),
          line: num('1-based line of the symbol (optional if symbol/namePath given)'),
          character: num('1-based column (optional)'),
          symbol: str('Symbol name or namePath (optional)'),
          targetPath: str('Target file path (relative or absolute; may not exist yet)'),
          apply: bool('Apply edits (default false = preview only)'),
        },
        required: ['path', 'targetPath'],
      },
      handler: wrap(async (a) => jsonText(await service.moveSymbol(a))),
    },
    {
      name: 'lsp_inline_symbol',
      description: 'Inline a simple single-line symbol declaration (initializer/arrow/value expression) into all matching references and remove the declaration. Previews edits by default (applied:false); set apply:true to apply atomically inside allowed roots (requires adapters.lsp.allowWrite=true; gated by modes/policy). Unsupported declarations return a clear error.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path'),
          line: num('1-based line of the symbol (optional)'),
          character: num('1-based column (optional)'),
          symbol: str('Symbol name or namePath (optional)'),
          apply: bool('Apply edits (default false = preview only)'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.inlineSymbol(a))),
    },
    {
      name: 'lsp_call_hierarchy',
      description: 'Show incoming/outgoing calls for the symbol at a position (call hierarchy; depth 1-3, bounded). Read-only.',
      inputSchema: {
        type: 'object',
        properties: { ...posProps, direction: str('incoming | outgoing | both (default both)'), depth: num('Hierarchy depth 1-3 (default 1)'), limit: num('Max call edges per expansion (default 50, max 200)') },
        required: ['path', 'line', 'character'],
      },
      handler: wrap(async (a) => jsonText(await service.callHierarchy(a))),
    },
    {
      name: 'lsp_type_hierarchy',
      description: 'Show supertypes/subtypes for the symbol at a position (type hierarchy; depth 1-3, bounded). Read-only.',
      inputSchema: {
        type: 'object',
        properties: { ...posProps, direction: str('supertypes | subtypes | both (default both)'), depth: num('Hierarchy depth 1-3 (default 1)'), limit: num('Max hierarchy edges per expansion (default 50, max 200)') },
        required: ['path', 'line', 'character'],
      },
      handler: wrap(async (a) => jsonText(await service.typeHierarchy(a))),
    },
    {
      name: 'lsp_inlay_hints',
      description: 'Get inlay hints (inferred types, parameter names) for a file or optional 1-based range. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), range: { type: 'object', description: 'Optional 1-based range {start:{line,character}, end:{line,character}}' }, limit: num('Max hints (default 100, max 500)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.inlayHints(a))),
    },
    {
      name: 'lsp_code_lens',
      description: 'List code lenses (references/implementations/test run indicators) for a file. Read-only; server commands are never executed.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), limit: num('Max lenses (default 100, max 500)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.codeLens(a))),
    },
    {
      name: 'lsp_folding_ranges',
      description: 'List folding ranges for a file. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), limit: num('Max ranges (default 200, max 1000)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.foldingRanges(a))),
    },
    {
      name: 'lsp_document_links',
      description: 'List document links (imports, includes, URLs and target files) for a file. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), limit: num('Max links (default 200, max 1000)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.documentLinks(a))),
    },
    {
      name: 'lsp_document_link_resolve',
      description: 'Resolve a document link via documentLink/resolve when the server advertises resolveProvider; select by index, 1-based range or matching link. Read-only.',
      inputSchema: { type: 'object', properties: { path: str('File path'), index: num('0-based link index from lsp_document_links'), range: { type: 'object', description: '1-based range {start:{line,character}, end:{line,character}}' }, link: { type: 'object', description: 'Optional link object from lsp_document_links (range/target/tooltip)' } }, required: ['path'] },
      handler: wrap(async (a) => jsonText(await service.documentLinkResolve(a))),
    },
    {
      name: 'lsp_document_colors',
      description: 'List document colors with ranges, normalized RGBA, hex/hex8 and rgba() strings for a file. Read-only.',
      inputSchema: { type: 'object', properties: { path: str('File path'), limit: num('Max colors (default 100, max 500)') }, required: ['path'] },
      handler: wrap(async (a) => jsonText(await service.documentColors(a))),
    },
    {
      name: 'lsp_color_presentation',
      description: 'Preview color presentations for a 1-based range and color (RGBA object or hex). Read-only; returns labels/text edits without applying.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path'), range: { type: 'object', description: '1-based range {start:{line,character}, end:{line,character}}' },
          color: { type: 'object', description: 'Color {red,green,blue,alpha?} each 0..1' }, hex: str('Alternative to color: #rrggbb or #rrggbbaa'),
        },
        required: ['path', 'range'],
      },
      handler: wrap(async (a) => jsonText(await service.colorPresentation(a))),
    },
    {
      name: 'lsp_semantic_tokens',
      description: 'Get decoded semantic tokens for a file using the server legend (token types, modifiers, 1-based positions and ranges). Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), limit: num('Max tokens (default 500, max 5000)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.semanticTokens(a))),
    },
    {
      name: 'lsp_semantic_tokens_delta',
      description: 'Get semantic token deltas via textDocument/semanticTokens/full/delta using cached resultId from a previous full call (auto-boots full result when no cached resultId exists); applies incremental edits and returns decoded tokens. Read-only.',
      inputSchema: { type: 'object', properties: { path: str('File path'), previousResultId: str('Optional explicit previous resultId'), limit: num('Max tokens (default 500, max 5000)') }, required: ['path'] },
      handler: wrap(async (a) => jsonText(await service.semanticTokensDelta(a))),
    },
    {
      name: 'lsp_semantic_tokens_range',
      description: 'Get decoded semantic tokens within a validated 1-based range (uses the server legend). Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), range: { type: 'object', description: '1-based range {start:{line,character}, end:{line,character}}' }, limit: num('Max tokens (default 500, max 5000)') },
        required: ['path', 'range'],
      },
      handler: wrap(async (a) => jsonText(await service.semanticTokensRange(a))),
    },
    {
      name: 'lsp_linked_editing_ranges',
      description: 'Find linked editing ranges (e.g. tag/region editing) at a 1-based position. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, limit: num('Max ranges (default 100, max 1000)') }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.linkedEditingRanges(a))),
    },
    {
      name: 'lsp_inline_values',
      description: 'Get inline debugger values for a 1-based range. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), range: { type: 'object', description: '1-based range {start:{line,character}, end:{line,character}}' }, limit: num('Max values (default 100, max 1000)') },
        required: ['path', 'range'],
      },
      handler: wrap(async (a) => jsonText(await service.inlineValues(a))),
    },
    {
      name: 'lsp_monikers',
      description: 'Get moniker identifiers (language-neutral identity) for the symbol at a 1-based position. Read-only.',
      inputSchema: { type: 'object', properties: { ...posProps, limit: num('Max monikers (default 100, max 1000)') }, required: ['path', 'line', 'character'] },
      handler: wrap(async (a) => jsonText(await service.monikers(a))),
    },
    {
      name: 'lsp_document_highlights',
      description: 'Find document highlights (all occurrences of the symbol at a position with text/read/write kinds). Read-only.',
      inputSchema: {
        type: 'object',
        properties: { ...posProps, limit: num('Max highlights (default 200, max 1000)') },
        required: ['path', 'line', 'character'],
      },
      handler: wrap(async (a) => jsonText(await service.documentHighlights(a))),
    },
    {
      name: 'lsp_selection_ranges',
      description: 'Get the nested smart selection range chain (innermost to outermost) at a position. Read-only.',
      inputSchema: {
        type: 'object',
        properties: posProps,
        required: ['path', 'line', 'character'],
      },
      handler: wrap(async (a) => jsonText(await service.selectionRanges(a))),
    },
    {
      name: 'lsp_completion_resolve',
      description: 'Resolve a completion item (detail/documentation/insert text) via the server. Read-only; nothing is inserted.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path (context document)'), item: { type: 'object', description: 'Raw completion item {label, kind?, detail?, data?}' } },
        required: ['path', 'item'],
      },
      handler: wrap(async (a) => jsonText(await service.completionResolve(a))),
    },
    {
      name: 'lsp_code_action_resolve',
      description: 'Resolve a code action (edit/command) via the server. Read-only preview; edits and commands are never executed.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path (context document)'), action: { type: 'object', description: 'Raw code action {title, kind?, data?}' } },
        required: ['path', 'action'],
      },
      handler: wrap(async (a) => jsonText(await service.codeActionResolve(a))),
    },
    {
      name: 'lsp_code_lens_resolve',
      description: 'Resolve a code lens (e.g. reference counts) via the server. Read-only; lens commands are never executed.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), lens: { type: 'object', description: 'Raw code lens {range, command?, data?}' } },
        required: ['path', 'lens'],
      },
      handler: wrap(async (a) => jsonText(await service.codeLensResolve(a))),
    },
    {
      name: 'lsp_inlay_hint_resolve',
      description: 'Resolve an inlay hint (lazy tooltip/label detail) via the server. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), hint: { type: 'object', description: 'Raw inlay hint {position (0-based LSP), label, kind?}' } },
        required: ['path', 'hint'],
      },
      handler: wrap(async (a) => jsonText(await service.inlayHintResolve(a))),
    },
    {
      name: 'lsp_workspace_symbol_resolve',
      description: 'Resolve a workspace symbol (full location/documentSymbol) via the server. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path (context document)'), item: { type: 'object', description: 'Raw workspace symbol {name, kind?, location?}' } },
        required: ['path', 'item'],
      },
      handler: wrap(async (a) => jsonText(await service.workspaceSymbolResolve(a))),
    },
    {
      name: 'lsp_set_trace',
      description: 'Set $/setTrace verbosity (off | messages | verbose) on a language-server session (by server id or file path).',
      inputSchema: {
        type: 'object',
        properties: { server: str('Optional LSP recipe/server id'), path: str('Optional file path to resolve the server'), value: str('Trace value: off | messages | verbose') },
        required: ['value'],
      },
      handler: wrap(async (a) => jsonText(await service.setTrace(a))),
    },
    {
      name: 'lsp_restart_server',
      description: 'Restart a language-server session by recipe id (stop, then lazily start + initialize again). Denied in read-only modes.',
      inputSchema: { type: 'object', properties: { server: str('LSP recipe/server id') }, required: ['server'] },
      handler: wrap(async (a) => jsonText(await service.restartServer(a))),
    },
    {
      name: 'lsp_stop_server',
      description: 'Stop a running language-server session by recipe id. Denied in read-only modes.',
      inputSchema: { type: 'object', properties: { server: str('LSP recipe/server id') }, required: ['server'] },
      handler: wrap(async (a) => jsonText(await service.stopServer(a))),
    },
    {
      name: 'lsp_save_document',
      description: 'Notify the language server that a document was saved via textDocument/didSave (optional includeText), useful for servers that publish diagnostics or run formatters on save. Read-only with respect to project files.',
      inputSchema: { type: 'object', properties: { path: str('File path'), includeText: bool('Include full document text in didSave (default false)') }, required: ['path'] },
      handler: wrap(async (a) => jsonText(await service.saveDocument(a))),
    },
    {
      name: 'lsp_will_save_edits',
      description: 'Preview willSaveWaitUntil text edits for a file (reason: 1 manual, 2 after-delay, 3 before-focus-change). Read-only preview; edits are never applied.',
      inputSchema: {
        type: 'object',
        properties: { path: str('File path'), reason: num('Save reason 1|2|3 (default 1 = manual)') },
        required: ['path'],
      },
      handler: wrap(async (a) => jsonText(await service.willSaveEdits(a))),
    },
    {
      name: 'lsp_send_configuration',
      description: 'Push workspace/didChangeConfiguration settings to a language-server session (by server id or file path; custom settings object or recipe defaults).',
      inputSchema: {
        type: 'object',
        properties: { server: str('Optional LSP recipe/server id'), path: str('Optional file path to resolve the server'), settings: { type: 'object', description: 'Settings object to send (defaults to recipe settings)' } },
      },
      handler: wrap(async (a) => jsonText(await service.sendConfiguration(a))),
    },
    {
      name: 'lsp_code_intelligence',
      description: 'One-call read-only code-intelligence summary for a file (and optional 1-based position): diagnostics, optional diagnosticsAll, document symbols, and when position is given: hover, definition, declaration, type definition, references, signatureHelp, codeActions, documentHighlights, semanticTokens, inlayHints, callHierarchy, typeHierarchy, selectionRanges, documentDiagnostic and completion. Reports unavailable sections per item instead of failing the whole call.',
      inputSchema: {
        type: 'object',
        properties: {
          path: str('File path (absolute or relative to project root)'),
          line: num('Optional 1-based line number'),
          character: num('Optional 1-based character/column number'),
          include: { type: 'array', items: { type: 'string', enum: ['diagnostics', 'diagnosticsAll', 'symbols', 'hover', 'definition', 'declaration', 'typeDefinition', 'references', 'signatureHelp', 'codeActions', 'documentHighlights', 'semanticTokens', 'inlayHints', 'callHierarchy', 'typeHierarchy', 'selectionRanges', 'documentDiagnostic', 'completion'] }, description: 'Optional subset of sections to gather (default all applicable basic sections)' },
          maxDiagnostics: num('Max diagnostics (default 100, max 500)'),
          maxSymbols: num('Max document symbols (default 200, max 500)'),
          maxReferences: num('Max references (default 100, max 500)'),
        },
        required: ['path'],
      },
      handler: wrap(async (a) => {
        const p = String(a.path || '').trim();
        if (!p) return errResult('path is required');
        const line = Number(a.line), character = Number(a.character);
        const hasPos = Number.isInteger(line) && line >= 1 && Number.isInteger(character) && character >= 1;
        const include = Array.isArray(a.include) && a.include.length ? new Set(a.include.map((x) => String(x))) : new Set(['diagnostics', 'symbols', 'hover', 'definition', 'declaration', 'typeDefinition', 'references']);
        const maxDiagnostics = Math.min(Math.max(Number(a.maxDiagnostics) || 100, 1), 500);
        const maxSymbols = Math.min(Math.max(Number(a.maxSymbols) || 200, 1), 500);
        const maxReferences = Math.min(Math.max(Number(a.maxReferences) || 100, 1), 500);
        const result = { ok: true, path: p, position: hasPos ? { line, character } : null, sections: {}, errors: [] };
        const calls = [
          ['diagnostics', () => service.diagnostics({ path: p, maxDiagnostics, groupBySymbol: true })],
          ['diagnosticsAll', () => service.diagnosticsAll({ path: p, maxDiagnostics, groupBySymbol: true })],
          ['symbols', () => service.documentSymbols({ path: p })],
        ];
        if (hasPos) {
          const pos = { path: p, line, character };
          calls.push(['hover', () => service.hover(pos)]);
          calls.push(['definition', () => service.definition(pos)]);
          calls.push(['declaration', () => service.declaration(pos)]);
          calls.push(['typeDefinition', () => service.typeDefinition(pos)]);
          calls.push(['references', () => service.references({ ...pos, includeDeclaration: true })]);
          calls.push(['signatureHelp', () => service.signatureHelp(pos)]);
          calls.push(['codeActions', () => service.codeActions({ ...pos, limit: 50 })]);
          calls.push(['documentHighlights', () => service.documentHighlights(pos)]);
          calls.push(['semanticTokens', () => service.semanticTokens({ path: p })]);
          calls.push(['inlayHints', () => service.inlayHints({ path: p })]);
          calls.push(['callHierarchy', () => service.callHierarchy({ ...pos, direction: 'both', depth: 1 })]);
          calls.push(['typeHierarchy', () => service.typeHierarchy({ ...pos, direction: 'both', depth: 1 })]);
          calls.push(['selectionRanges', () => service.selectionRanges(pos)]);
          calls.push(['documentDiagnostic', () => service.documentDiagnostic({ path: p, maxDiagnostics })]);
          calls.push(['completion', () => service.completion({ ...pos, limit: 50 })]);
        }
        for (const [name, fn] of calls) {
          if (!include.has(name)) continue;
          try {
            let value = await fn();
            if (name === 'symbols' && value && typeof value === 'object') {
              if (Array.isArray(value.symbols)) value = { ...value, symbols: value.symbols.slice(0, maxSymbols), symbolsTruncated: value.symbols.length > maxSymbols };
              if (Array.isArray(value.symbolsFlat)) value = { ...value, symbolsFlat: value.symbolsFlat.slice(0, maxSymbols), symbolsFlatTruncated: value.symbolsFlat.length > maxSymbols };
            }
            if (name === 'references' && value && typeof value === 'object') {
              for (const key of ['locations', 'references']) {
                if (Array.isArray(value[key])) value = { ...value, [key]: value[key].slice(0, maxReferences), [`${key}Truncated`]: value[key].length > maxReferences };
              }
            }
            result.sections[name] = value;
          } catch (e) {
            result.errors.push({ section: name, error: e && e.message ? e.message : String(e) });
          }
        }
        result.ok = Object.keys(result.sections).length > 0;
        return jsonText(result);
      }),
    },
    {
      name: 'lsp_smoke',
      description: 'Per-recipe catalog smoke matrix for all 79 LSP recipes: language mapping, installer provider/availability, manual guide presence, default settings/initializationOptions flags. Set live:true to lazily initialize every available enabled server and report startup timing/errors. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          server: str('Optional single recipe id to check'),
          servers: { type: 'array', items: { type: 'string' }, description: 'Optional recipe ids to check' },
          live: bool('Lazily start available servers and verify initialize handshake (default false)'),
        },
      },
      handler: wrap(async (a) => jsonText(await service.smoke(a))),
    },
  ];

  const resourcesList = [
    { uri: 'lsp://servers', name: 'LSP servers status', description: 'Availability, running state and install hints for configured language servers.', mimeType: 'application/json' },
    { uri: 'lsp://guide', name: 'LSP orchestration guide', description: 'How Marina lazily starts language servers and which read-only LSP tools are exposed.', mimeType: 'text/markdown' },
  ];

  async function readResource(uri) {
    const raw = String(uri || '');
    if (raw === 'lsp://servers') return { contents: [{ uri: raw, mimeType: 'application/json', text: JSON.stringify(service.status(), null, 2) }] };
    if (raw === 'lsp://guide') return { contents: [{ uri: raw, mimeType: 'text/markdown', text: service.guide }] };
    return { contents: [{ uri: 'lsp://unknown', mimeType: 'text/plain', text: 'Unknown LSP resource' + (promptArg(raw, 120) ? ': ' + promptArg(raw, 120) : '') }] };
  }

  function prompts() {
    return [{ name: 'check_diagnostics', description: 'Check language-server diagnostics (errors/warnings) for a file or the whole project', arguments: [{ name: 'path', description: 'Optional file to check (default: whole project)', required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'check_diagnostics') return null;
    const target = promptArg(args && args.path, 300);
    const text = 'Check language diagnostics using Marina LSP tools' + (target ? ' for: ' + target : ' for the whole active project') + ':\n\n1. ' + (target ? 'lsp_diagnostics for that file.' : 'lsp_workspace_diagnostics for the project (add lsp_diagnostics per file for detail).') + '\n2. Group findings by error/warning with file and line references.\n3. If a server is missing, report its install hint from lsp_status instead of guessing.\nSummarize what is broken, what is only a warning, and what is clean.';
    return { description: 'Guided diagnostics check via language servers', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return {
    id: 'lsp',
    tools,
    resources: () => resourcesList,
    readResource,
    service,
    prompts,
    getPrompt,
    dispose: () => service.dispose(),
  };
}

module.exports = { createLspOwnAdapter };
