---
name: meriyah-explicit-resource-decl
description: Parsing Explicit Resource Management (`using` / `await using` declarations) with the Meriyah JavaScript parser — AST node shapes, parse options, disambiguation from identifiers, and tooling integration gotchas. Use when AST-parsing modern JS/TS containing `using` declarations, building linters/codemods over resource-management syntax, or hitting Meriyah parse errors on `using`.
license: MIT
metadata:
  category: library
  language: javascript
---

# Meriyah: Explicit Resource Declarations

Explicit Resource Management (`using x = ...`, `await using y = ...`) adds
deterministic disposal to JS (Symbol.dispose/Symbol.asyncDispose). Meriyah,
the lightweight self-hosted JS parser, supports parsing this syntax.

## Basic usage

```js
import * as meriyah from "meriyah";

const ast = meriyah.parse(`
  function read() {
    using handle = acquire();        // disposed at block exit
    return handle.read();
  }
  async function load() {
    await using conn = open(url);    // asyncDispose at block exit
  }
`, {
  next: true,          // enable next-stage syntax where gated
  module: false,
});
```

If a plain parse throws on `using`, enable forward-compat flags (`next`) or
upgrade Meriyah — support for stage-3 syntax lands behind options before it
becomes default-on.

## AST shape

- `using x = init` → node type **`UsingDeclaration`** (kind `"using"`)
- `await using x = init` → an **`AwaitExpression`** wrapping the declaration in
  some parser versions; verify against your pinned version's output rather than
  assuming.
- Declarations live inside a `VariableDeclaration`-like wrapper with
  `declarations` entries of type `VariableDeclarator`.

Always dump one real example through the parser first:

```js
console.log(JSON.stringify(ast.body[0].body.body[0], null, 2))
```

## Disambiguation trap

`using` is context-sensitive — it remains a valid **identifier**:

```js
let using = 1;            // 'using' as variable name — legal!
using = using + 1;
using(x);                 // call expression, not a declaration
```

A declaration is only parsed as such when followed directly by a binding
identifier + `=`. Linters/codemods must check the actual node type, never the
token text.

## Tooling notes

| Concern | Guidance |
|---------|----------|
| Codemods | Match on node `type === "UsingDeclaration"` (or the awaited wrapper), not source regex |
| Ranges | Enable `ranges: true` / `loc: true` in parse options for precise edits |
| TS sources | Meriyah parses JS only; for `.ts` with `using`, use typescript-eslint's parser or strip types first |
| Runtime | Parsing ≠ support: execution needs a runtime implementing `Symbol.dispose` (or a transpiler/polyfill) |
| Version pinning | AST shapes for new syntax can shift between minor versions — pin exact versions in tooling tests |

## Common errors

- `Unexpected token using` — old Meriyah or missing `next` option.
- `await using` outside async — correct behavior, same as native engines.
- Silent mis-parse of `using(x)` — you wrote a regex-based transform instead of
  using the AST.
