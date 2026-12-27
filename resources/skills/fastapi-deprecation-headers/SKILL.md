---
name: fastapi-deprecation-headers
description: Deprecating FastAPI endpoints properly — OpenAPI deprecated flag, RFC 8594 Sunset and draft Deprecation response headers, middleware vs per-route decoration, versioned routers, and client-migration signaling. Use when sunsetting API endpoints, marking routes deprecated, or communicating removal timelines to API consumers.
license: MIT
metadata:
  category: library
  language: python
---

# FastAPI Deprecation Headers

## Three layers of deprecation

1. **OpenAPI docs** — `@router.get(..., deprecated=True)` marks the operation
   as deprecated in `/docs` (strikethrough) and the generated spec
   (`"deprecated": true`). Zero runtime effect.
2. **Deprecation header** (IETF draft `draft-dalal-deprecation-header`) —
   `Deprecation: true` (or `@<timestamp>` in newer drafts). Machine-readable.
3. **Sunset header** (RFC 8594) — `Sunset: <HTTP-date>` — the definitive
   removal date. Parsers/monitoring can alert on it.

## Per-route approach

```python
from fastapi import APIRouter, Response

router = APIRouter()

@router.get("/orders", deprecated=True)
async def list_orders_v1(response: Response):
    response.headers["Deprecation"] = "true"
    response.headers["Sunset"] = "Sat, 31 Dec 2026 23:59:59 GMT"
    response.headers["Link"] = '</v2/orders>; rel="successor-version"'
    return old_implementation()
```

## Middleware approach (many routes)

```python
DEPRECATED_PATHS = {
    "/api/v1": ("true", "Wed, 30 Sep 2026 00:00:00 GMT"),
}

@app.middleware("http")
async def deprecation_headers(request, call_next):
    response = await call_next(request)
    for prefix, (dep, sunset) in DEPRECATED_PATHS.items():
        if request.url.path.startswith(prefix):
            response.headers.setdefault("Deprecation", dep)
            response.headers.setdefault("Sunset", sunset)
    return response
```

Prefer middleware when whole versions are deprecated; per-route when individual
endpoints die at different times.

## Conventions that work well

| Signal | Where | Purpose |
|--------|-------|---------|
| `deprecated=True` | route decorator | Swagger UI + codegen clients |
| `Deprecation` header | response | Generic client detection |
| `Sunset` header | response | Removal date; drives client alerts |
| `Link rel="successor-version"` | response | Points to replacement |
| Warning log / metric | server | Count calls to deprecated routes before removal |

## Gotchas

- **Response-model mismatch:** `deprecated=True` doesn't change schema
  generation — keep the response model accurate until actual removal.
- **CORS:** custom headers must be listed in
  `CORSMiddleware(expose_headers=["Deprecation", "Sunset"])` or browsers hide
  them from JS clients.
- **Versioned routers:** put the middleware on the app, keyed by path prefix —
  mounting separate routers makes header injection per-router awkward.
- **Removal day:** return `410 Gone` with a JSON body pointing at the successor,
  not a bare 404 — distinguishable and self-documenting.
- **Track usage first:** log deprecated-route hit counts (with
  client-id/user-agent) so removal decisions are evidence-based.
