---
name: marina-concurrency-reliability
description: "Marina clean-room concurrency/reliability skill. Use for races, deadlocks, async bugs, queues, locks, and distributed consistency."
---

# Concurrency & Reliability (Marina)

## Watch For
- Shared mutable state, TOCTOU, double-submit, lost updates.
- Deadlocks/lock ordering, long transactions.
- Retry storms, duplicate messages, out-of-order events.

## Practices
- Prefer immutable data; narrow critical sections.
- Use atomic DB operations/unique constraints/optimistic locking.
- Make consumers idempotent; dedupe by key.
- Add timeouts/cancellation; handle partial failure.
- Test with concurrent/race scenarios where possible.