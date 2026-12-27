---
name: marina-api-design
description: "Marina clean-room API design skill. Use when designing or changing HTTP/JSON APIs. Covers naming, validation, errors, versioning, pagination, idempotency, and backward compatibility."
---

# API Design (Marina)

## Principles
- Consistent resource naming, predictable methods/status codes.
- Backward compatible by default; version or feature-flag breaking changes.
- Validate inputs at boundary; return clear error shapes.

## Checklist
- Auth/authz explicit; least privilege.
- Idempotency for retried creates/payments (idempotency key).
- Pagination/filter/sort for lists; stable ordering.
- Timeouts/retries/rate limits considered.
- Sensitive fields never logged or over-exposed.
- Document request/response, errors, examples.