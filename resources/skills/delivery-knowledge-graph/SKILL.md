---
name: delivery-knowledge-graph
description: >-
  Complete workflow for generating an interactive knowledge graph from the
  Delivery App's documentation (AGENTS.md, docs/, skills) using the
  robert-mcdermott/ai-knowledge-graph tool. Covers the Python 3.12 + uv setup,
  the required llm.py patches (Gemini-native endpoint support, {model} rotation,
  retry/backoff on 429, fallback deterministic extractor), visualization fixes
  (tooltipDelay, window.network, template), and how to run it against our docs.
  Cross-references mem:delivery-llm-endpoints.
---

# Delivery Knowledge Graph

Generate an interactive, color-coded knowledge graph (SPO triples) from the
Delivery App's unstructured docs. Uses the third-party `ai-knowledge-graph`
tool, patched for the LLM/visualization issues hit in practice.

## Setup (scratch dir, NOT the repo)
```powershell
$scratch = "C:\Users\arulm\AppData\Local\Temp\opencode\ai-knowledge-graph"
git clone --depth 1 https://github.com/robert-mcdermott/ai-knowledge-graph.git $scratch
cd $scratch
uv venv --python 3.12 .venv          # project requires-python >= 3.12
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
```

## Required llm.py patches (in $scratch\src\knowledge_graph\llm.py)
1. **Gemini-native endpoint support** — the OpenAI-format branch returns EMPTY
   content for Gemini 3.x thinking models. Detect `generativelanguage.googleapis.com`
   in base_url and build a native `generateContent` payload:
   `{"contents":[{"parts":[{"text":...}]}], "generationConfig":{"maxOutputTokens":N,"temperature":T}}`,
   key via `?key=` query param, parse `data['candidates'][0]['content']['parts'][0]['text']`.
2. **`{model}` placeholder + rotation** — support `model` as a comma-separated
   list (each model = its own free-tier 20-req bucket). base_url can contain
   `{model}` which gets substituted per call; round-robin via a module counter.
3. **retry/backoff** — on 429/5xx, parse `Please retry in Ns` and sleep N+3 with
   exponential backoff; max_attempts ~60.
4. **fallback extractor** (`fallback_extract_triples`) — deterministic, LLM-free
   SPO extraction (section headers, `- SKILL: X -- desc`, key:value bullets,
   `Subject verb Object` prose) used when the LLM is unavailable so no chunk is
   ever lost. Wire into `main.py:process_with_llm` try/except.

## OpenAI-compat content format (critical)
For the standard OpenAI branch (e.g. NVIDIA), `content` MUST be a plain STRING,
not `[{'type':'text','text':...}]` — NVIDIA returns empty/null content for the
array form.

## Visualization fixes (template + visualization.py)
The generated HTML had 3 JS bugs (all fixed in source so regeneration is clean):
- `tooltipDelay` duplicated under `nodes` (invalid) — remove; keep in `interaction`.
- top-level `network.once("stabilizationIterationsDone", ...)` referenced `network`
  before creation → ReferenceError. Fix: add global `var network = null;`, assign
  `window.network = network` after `new vis.Network(...)` (via replace in
  `visualization.py:_save_and_modify_html`), and wrap the listeners in a
  `window.addEventListener('load', ...)` that waits for `window.network`.
- duplicate top-level `network.once` block — remove one.

## Config (config.toml)
```toml
[llm]
model = "meta/llama-3.1-8b-instruct"          # or comma-list for rotation
api_key = "<KEY>"
base_url = "https://integrate.api.nvidia.com/v1/chat/completions"
# Gemini native: base_url = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
max_tokens = 8192
temperature = 0.2
[chunking]
chunk_size = 500          # 300-500 is reliable; >500 risks empty content
overlap = 30
[standardization] enabled = true;  use_llm_for_entities = false
[inference] enabled = true;  use_llm_for_inference = false;  apply_transitive = true
```

## Build input + run
- Input: assemble AGENTS.md key sections + docs/adr/*.md + docs/security/*.md +
  docs/api + skill frontmatter into `data/delivery_input.txt`. Extract YAML
  `description` from skill SKILL.md files (handle `description: >-` block scalar
  and no-frontmatter skills via title+first-paragraph).
- Run:
```powershell
$env:PYTHONPATH = $scratch
& $scratch\.venv\Scripts\python.exe -u $scratch\generate-graph.py --input $scratch\data\delivery_input.txt --output $scratch\delivery-kg.html
```
- LLM passes run first (N chunks); keep `use_llm_for_* = false` so standardization
  and inference are rule-based (no extra LLM calls). Output: `delivery-kg.html`
  (interactive) + `delivery-kg.json` (raw triples).

## View / verify
- Serve locally (Playwright blocks file://): `.venv\Scripts\python.exe -m http.server 8765`
  then open `http://loopback-host:8765/delivery-kg.html`. Check console for 0 errors
  (only benign favicon 404); `window.network.body.nodes.length` > 0; toggle
  Hide Labels / Stats works.
- JS syntax: extract inline `<script>` blocks and `node --check` each.

## Notes
- Free-tier Gemini: 20 req/model per ~50s window — batch must pace or rotate.
- NVIDIA `meta/llama-3.1-8b-instruct` has no hard quota and ~5-100s/call (varies);
  a large corpus (500KB) = many calls, so it runs as a long background job.
- All work stays in scratch; the repo is never modified. Keys stay out of the repo.
