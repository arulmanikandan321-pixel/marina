---
name: helm-unified-manifest-stream
description: Treating Helm template output as a unified manifest stream — piping `helm template` into kubectl, multi-document YAML handling, ordering/CRD caveats, namespace injection, diffing and CI validation of the whole stream. Use when rendering charts for GitOps, applying rendered manifests without Tiller-side state, validating full output in CI, or debugging "helm template | kubectl apply" flows.
license: MIT
metadata:
  category: library
  language: yaml
---

# Helm Unified Manifest Stream

`helm template` renders a chart to one multi-document YAML **stream**. That
stream is itself a deployable artifact — apply it directly, diff it, or split it.

## Core patterns

### Apply the stream directly

```bash
helm template myapp ./chart \
  --namespace prod \
  --values values-prod.yaml \
  | kubectl apply -f -
```

- `--namespace` injects `.Release.Namespace` into templates that use it — but
  does NOT add `namespace:` fields to resources that hardcode none. Ensure
  templates use `{{ .Release.Namespace }}` or rely on kubectl's `-n`.
- CRDs first: real Helm installs render `crds/` separately; raw streams don't.
  Pre-apply CRDs explicitly:

```bash
kubectl apply -f ./chart/crds/
helm template ... | kubectl apply -f -
```

### Diff before apply (CI gate)

```bash
helm template myapp ./chart -f values.yaml > new.yaml
# helm-diff plugin, or:
diff <(kubectl get -f new.yaml -o yaml 2>/dev/null) new.yaml
```

Better: `helm diff upgrade myapp ./chart -f values.yaml --no-hooks`.

### Split the stream per-resource (GitOps repos)

```bash
helm template myapp ./chart | yq eval-all --inplace 'splitDoc' rendered/
# or with kubectl-style tooling:
kustomize cfg cat   # alternative consumer of unified streams
```

## Ordering caveats

| Resource kind | Stream-order risk |
|---------------|-------------------|
| CRDs | Must pre-exist; not ordered by template stream |
| Namespaces | Create before namespaced resources |
| Secrets/ConfigMaps | Referenced by pods at schedule time — same-stream apply is fine (reconcile loop retries) |
| Jobs/Hooks | `helm install` runs hooks; raw stream applies them as plain resources — decide if hook resources should be excluded (`helm.hook` annotations) |

## Template hygiene for clean streams

1. Start every file with `---` separators; end files without trailing junk so
   document boundaries stay parseable by `yq`/`kubeconform`.
2. Empty conditional blocks: guard with `{{- if }}` including the leading `-`
   to avoid emitting empty documents (kubectl tolerates them; strict linters
   don't).
3. Validate the whole stream, not samples:

```bash
helm template ... | kubeconform -strict -summary
```

## When to prefer this over `helm upgrade`

- **GitOps (Argo/Flux):** commit rendered output; cluster reconciles from git.
- **No release state desired:** pure declarative apply, no Helm storage secret.
- Trade-off: you lose `helm rollback`, hooks semantics, and release history —
  mitigate with GitOps history + pre-apply diff gates.
