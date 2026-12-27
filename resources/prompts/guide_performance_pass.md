---
name: guide_performance_pass
description: Improve performance by measuring first, finding the bottleneck, applying a safe optimization, and re-measuring.
argument: task | Slow path, workload or performance concern
argument: budget | Optional target metric/time/memory budget
---
Run a measured performance pass.

Target: {{task}}
Budget: {{budget}}

Method:
1. Define a repeatable baseline measurement.
2. Profile or inspect to identify the real bottleneck (CPU, IO, queries, memory, payload).
3. Apply the smallest optimization that addresses the main cause.
4. Re-measure and run correctness tests; watch for regressions.
Report baseline vs result, tradeoffs and anything still unmeasured.