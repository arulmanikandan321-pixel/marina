---
name: marina-performance-pass
description: "Marina clean-room performance skill. Use when code is slow, memory-heavy, or expensive. Emphasizes measurement, bottleneck isolation, and safe optimization."
---

# Performance Pass (Marina)

## Method
1. **Measure first**: baseline metric (time/memory/CPU/queries/bytes).
2. **Find bottleneck**: profile/log/trace; avoid guessing.
3. **Fix biggest cause**: algorithm/data shape, N+1 queries, unnecessary work, caching with invalidation.
4. **Re-measure**: confirm improvement and no regression.

## Common Wins
- Batch/paginate queries; add missing indexes (with migration care).
- Avoid repeated parsing/serialization in loops.
- Stream large data; cap payloads.
- Memoize pure expensive work with clear TTL/keys.
- Keep correctness: caching/concurrency can change behavior.