---
name: igel-persist-feature-schema
description: Persisting the feature schema (column order, dtypes, encoders, preprocessing pipeline) alongside trained Igel models so inference inputs match training exactly. Use when training models with the Igel AutoML CLI/framework and hitting train/serve skew — unknown categories at predict time, column-order mismatches, or re-fitted scalers producing different results.
license: MIT
metadata:
  category: library
  language: python
---

# Igel: Persisting the Feature Schema

Igel drives training/prediction from a YAML experiment config. The model it
saves is only half the artifact — **the feature schema is the other half**, and
skipping its persistence is the #1 cause of train/serve skew.

## What must be persisted

| Artifact | Why |
|----------|-----|
| Column order | Row-based models (and most sklearn estimators) are positional |
| Dtypes per column | A stringly-typed `age` at serve time silently changes encoding |
| Fitted encoders | LabelEncoders / OneHot learned categories must be reused, never re-fit on serving data |
| Fitted scaler/imputer | Scaler means/stddev come from training data only |
| Target mapping | Class index → label map for decoding predictions |

## Pattern: bundle everything

```python
import joblib

# during training (after Igel fit / your preprocessing)
bundle = {
    "model_path": "results/model.pkl",       # what Igel wrote
    "feature_columns": X.columns.tolist(),
    "dtypes": {c: str(t) for c, t in X.dtypes.items()},
    "preprocessors": {
        "scaler": scaler,        # fitted objects, not configs
        "encoder": encoder,
    },
    "target_classes": le.classes_.tolist(),
}
joblib.dump(bundle, "artifacts/feature_schema.joblib")
```

## Serving contract

```python
def prepare_for_inference(raw_df, bundle):
    df = raw_df.reindex(columns=bundle["feature_columns"])   # order + presence
    df = df.astype(bundle["dtypes"])                          # dtype parity
    X = bundle["preprocessors"]["scaler"].transform(df)       # reuse, don't refit
    return X
```

## Gotchas

1. **Re-fit trap** — calling `fit_transform` at prediction time re-learns
   statistics; always `transform` with the persisted object.
2. **Unknown categories** — encoders raise on unseen labels. Persist either the
   category list to pre-map (`unknown → "__other__"`) or use
   `OneHotEncoder(handle_unknown="ignore")` *before* fitting.
3. **Igel's own artifacts** — Igel writes results/models under its configured
   paths; treat them as immutable and version your schema bundle beside them
   (same commit/hash).
4. **Version pinning** — record library versions in the bundle; unpickled
   estimators are not guaranteed compatible across major versions.
5. **Schema validation gate** — validate incoming rows against the persisted
   dtypes/columns *before* transform; fail loudly rather than predict garbage.
