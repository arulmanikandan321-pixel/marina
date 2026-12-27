---
name: anko-typed-variable-bindings
description: Working with typed variable bindings in Anko (Go embedded scripting VM) — defining Go values into script envs, type inference pitfalls, struct/method access, and safe execution patterns. Use when embedding Anko scripts in Go apps, binding host variables/functions, debugging "type not supported" or nil-binding errors.
license: MIT
metadata:
  category: library
  language: go
---

# Anko Typed Variable Bindings

Anko is an embeddable interpreter written in Go. Host applications bind Go
values into the script environment; the interpreter works with those values
dynamically but preserves their underlying Go types.

## Defining bindings

```go
import (
    "github.com/mattn/anko/env"
    "github.com/mattn/anko/vm"
)

e := env.NewEnv()

// Primitive — type inferred from the Go value
e.Define("timeout", 30)          // int
e.Define("rate", 0.25)           // float64
e.Define("label", "checkout")    // string

// Functions — signature must match what the script passes
e.Define("fetchUser", func(id int64) (string, error) {
    return users[id].Name, nil
})

// Structs — exported fields/methods are reachable from script
e.Define("cart", &Cart{Items: []Item{{SKU: "A1", Qty: 2}}})
```

## Key rules

| Rule | Detail |
|------|--------|
| Type fidelity | Bindings keep their exact Go type (`int` != `int64`). Script arithmetic between mismatched numeric kinds fails — normalize to `int64`/`float64` before Define. |
| Exported only | Only exported fields/methods (`Name`, not `name`) are accessible from script code. |
| Errors as second return | Multi-return functions should end in `error`; the script sees the first value, and a non-nil error aborts execution. |
| Nil safety | Binding a typed-nil pointer still lets scripts call methods that handle nil receivers; untyped `nil` makes the variable unusable for member access. |
| Env scoping | `e.NewEnv()` creates child scopes — define shared bindings on the root, per-run state on children. |

## Execution pattern

```go
result, err := vm.Execute(e, nil, `
    total = 0
    for i in range(len(cart.Items)) {
        total += cart.Items[i].Qty * fetchPrice(cart.Items[i].SKU)
    }
    total
`)
```

## Common pitfalls

1. **`invalid type` at Define time** — channel/func-typed values need matching
   script call signatures; complex generics may not be reflect-friendly.
2. **Silent zero results** — script assigns to a new var instead of the bound
   pointer's field; pass pointers and mutate through them deliberately.
3. **Timeouts** — always run untrusted scripts with `vm.Context`/deadline
   options; Anko has no built-in loop guard.
4. **Concurrency** — share one `*env.Env` across goroutines only if bindings
   are read-only; create per-request child envs otherwise.
