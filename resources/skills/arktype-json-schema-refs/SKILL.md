---
name: arktype-json-schema-refs
description: Handling $ref (references) in ArkType's @ark/json-schema — known limitations of jsonSchemaToType with $ref, workarounds (pre-resolution, inlining, scopes), and toJsonSchema cyclic-type fallbacks. Use when converting JSON Schema to ArkType types, hitting "must have at least one of the keys type/enum/const/allOf/anyOf/oneOf/not" errors, or generating JSON Schema from ArkType.
license: MIT
metadata:
  category: library
  language: typescript
---

# ArkType JSON Schema $refs

## The core limitation

`@ark/json-schema`'s `jsonSchemaToType` **does not resolve `$ref`** — this was a
deliberate early-scoping decision (arktypeio/arktype#1485). Passing a schema
whose root or nested nodes are bare `$ref` objects throws:

```
ParseError: Provided JSON Schema must have at least one of the keys
'type', 'enum', 'const', 'allOf', 'anyOf', 'oneOf' and 'not'
```

Internal `$defs`-style references inside an otherwise-typed node are likewise
not followed.

## Workarounds

### 1. Pre-resolve refs before conversion
Use a generic resolver, then feed the fully-inlined schema:

```ts
import { jsonSchemaToType } from "@ark/json-schema"
// e.g. @apidevtools/json-schema-ref-parser or fastify json-schema-ref-resolver
const resolved = await $RefParser.dereference(rawSchema)
const T = jsonSchemaToType(resolved)
```

Trade-off: inlining large schemas with many shared refs explodes payload size
(10MB+ is realistic for big APIs) and costs sync parse time on the frontend.

### 2. Split manually via scope
Convert each referenced subschema separately, then compose in a scope:

```ts
import { scope } from "arktype"
import { jsonSchemaToType } from "@ark/json-schema"

const Address = jsonSchemaToType(addressSubschema)
const User = jsonSchemaToType(userSubschema)

const types = scope({ Address, User }).export()
```

### 3. Generate TS types instead
If refs come from codegen pipelines, generate TypeScript directly and cast:

```ts
export const User = parseJsonSchema(userSchema).as<UserT>()
```

## Reverse direction: toJsonSchema()

`type.toJsonSchema()` handles cycles via configurable fallbacks:

```ts
const json = T.toJsonSchema({ target: "draft-2020-12" })
// or granular fallback handling:
const json2 = T.toJsonSchema({
  fallback: {
    default: ctx => ctx.base // or throw / ignore per fallback code
  }
})
```

Unsupported features throw by default — register fallback codes
(`cyclic`, `date`, `symbol`, etc.) to downgrade deliberately rather than crash.

## Decision guide

| Situation | Approach |
|-----------|----------|
| Few refs, small schema | Inline (option 1) |
| Large API surface, perf-sensitive | Scope split (option 2) or TS codegen (option 3) |
| Authoring new validation | Prefer native ArkType scopes; avoid JSON Schema as source |
| Need JSON Schema *output* | `toJsonSchema()` + explicit fallback config |

Check the README limitations list (`dependencies`, `if`/`then`/`else`) before
committing to conversion — `$ref` is not the only gap.
