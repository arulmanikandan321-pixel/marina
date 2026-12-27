---
name: marina-backend-services
description: "Marina clean-room backend service skill. Use for handlers, business logic, jobs, integrations, and service reliability."
---

# Backend Services (Marina)

## Design
- Clear boundaries: transport/validation -> business logic -> data access.
- Explicit contracts and error types.
- Idempotent handlers/jobs where retries happen.

## Reliability
- Timeouts, retries with backoff, circuit limits for external calls.
- Structured logs with correlation ids (no secrets).
- Metrics for latency/errors/queue depth.

## Data Safety
- Validate inputs; enforce authz.
- Transactions for invariants.
- Safe migrations and feature flags for rollout.