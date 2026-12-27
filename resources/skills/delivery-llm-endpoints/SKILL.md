---
name: delivery-llm-endpoints
description: >-
  Working LLM inference endpoints, models, and quota gotchas for this machine.
  Captures which OpenAI-compatible endpoints/models reliably return content for
  extraction/prompting tasks (NVIDIA build.nvidia.com, Google Gemini), the
  Gemini free-tier per-model request quota, and the content-format bug
  (array-vs-string) that silently returns empty content. Use whenever a task
  needs an LLM call (knowledge-graph generation, extraction, summarization) or
  when a model returns empty/None content. Cross-references
  mem:delivery-knowledge-graph.
---

# Delivery LLM Endpoints

Verified working LLM inference configuration for this Windows machine. Avoids
re-discovering the endpoint/model/quota issues hit while generating the
delivery-app knowledge graph.

## Available credentials (env, never commit)
- `GEMINI_API_KEY` — Google Gemini (native + OpenAI-compat endpoints)
- `OPENROUTER_API_KEY` — OpenRouter (currently INVALID: 401 "User not found")
- `TOKENROUTER_API_KEY` — host does not resolve (unusable)
- NVIDIA key — from user, OpenAI-compatible `https://integrate.api.nvidia.com/v1/chat/completions` (works)

## NVIDIA (build.nvidia.com) — RECOMMENDED, no hard quota
- Base URL (OpenAI-compatible): `https://integrate.api.nvidia.com/v1/chat/completions`
- Auth: `Authorization: Bearer <nvapi-key>`
- Request format: OpenAI `messages` payload.
- **Content MUST be a plain string, NOT an array.** Sending
  `content: [{'type':'text','text':...}]` returns **empty/null content**.
  Send `content: "prompt text"` (string) to get output.
- Tested models (real 300-word extraction latency / quality):
  - `meta/llama-3.1-8b-instruct` — **~5s, most detailed** (3662 chars) — BEST for extraction
  - `openai/gpt-oss-20b` — ~8s, clean JSON
  - `z-ai/glm-5.2` — ~7s, good
  - `openai/gpt-oss-120b` — ~79s (too slow)
  - `nvidia/llama-3.1-nemotron-nano-8b-v1` — times out
  - `stepfun-ai/step-3.7-flash` — **REASONING model**: returns empty content for
    large extraction prompts (burns tokens thinking, hits max_tokens) and is
    very slow (45s+). AVOID for extraction.
- Sustained per-call latency for real extraction is ~25-100s (varies). Batch
  jobs need many calls; budget accordingly or use larger chunks + fallback.

## Google Gemini (native endpoint — recommended over OpenAI-compat)
- Native: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key=<KEY>`
  Payload: `{"contents":[{"parts":[{"text": ...}]}], "generationConfig": {"maxOutputTokens": N, "temperature": T}}`
  Response: `data['candidates'][0]['content']['parts'][0]['text']`
- OpenAI-compat: `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`
  **NOTE:** Gemini 3.x thinking models return EMPTY `message.content` on the
  OpenAI-compat path — use the NATIVE endpoint instead.
- **Free-tier quota:** `generate_content_free_tier_requests, limit: 20, per model`.
  Rolling ~50s window (error says "retry in Ns"). Spread requests across models
  (each has its own 20 bucket): `gemini-3.5-flash`, `gemini-3.1-flash-lite`,
  `gemini-flash-lite-latest` (non-thinking, work); `gemini-3.6-flash`,
  `gemini-3.7-flash` (thinking — wasteful for extraction).
- 429 body: `Quota exceeded ... Please retry in Ns` — parse N and sleep N+3.

## Key gotchas
1. **content format** — NVIDIA returns empty for `content` arrays; use plain string.
2. **reasoning/thinking models** — `stepfun-ai/step-3.7-flash`, `gemini-3.6/3.7-flash`
   spend tokens on reasoning → empty content for big prompts + slow. Use
   non-reasoning models for extraction.
3. **chunk size threshold** — even good models return empty/truncated content if
   the extraction output exceeds `max_tokens`. Use chunks ~300-500 words for
   reliable extraction; larger chunks risk empty content (mitigate with a
   deterministic fallback extractor).
4. **retry/backoff** — on 429/503, honor the "retry in Ns" hint + exponential
   backoff; don't give up after a few tries (free tiers are bursty).
5. **multi-model rotation** — for batch work, rotate across non-thinking models
   to spread per-model quotas and avoid single-model throttling.
6. **secrets hygiene** — keys belong in scratch config/env, never committed to the
   repo (gitleaks pre-commit guards this). Repo stays clean.

## Use
- Knowledge-graph generation: see `mem:delivery-knowledge-graph`.
- Any ad-hoc LLM call (extraction, summarization): use NVIDIA
  `meta/llama-3.1-8b-instruct` with plain-string content.
