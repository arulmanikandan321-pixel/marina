---
name: marina-observability-logging
description: "Marina clean-room observability skill. Use for logs, metrics, traces, alerts, and debugging production behavior."
---

# Observability & Logging (Marina)

## Logs
- Structured, actionable, level-appropriate.
- Include correlation/request/job ids; never secrets/PII.
- Log decisions/failures, not noisy success spam.

## Metrics
- Latency, traffic, errors, saturation (or domain equivalents).
- Alert on symptoms users care about; avoid paging noise.

## Traces/Debug
- Propagate trace context across boundaries.
- Make failures reproducible with context.