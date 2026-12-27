---
name: delivery-chat-subsystem
description: Chat subsystem of the Delivery App — bot chat (BotSession/BotMessage/intents), P2P support chat, order chat, live chat, escalation rules, message sanitization (stripHtml/sanitize-html), locks/delivery states/rate-limit dedup, and the CHAT-1..14 security hardening. Use when working on chat routes/consumers, debugging bot sessions or escalations, adding chat features, or touching message ingress paths.
license: MIT
metadata:
  category: delivery-app
  domain: support
---

# Chat Subsystem

## Surfaces

| Surface | Storage | Notes |
|---------|---------|-------|
| Bot chat | BotSession, BotMessage, BotEscalation, BotCommand, BotRateLimit, BotMetrics | intent engine → response formatter; escalation on failure/keywords |
| Order chat | per-order messages via `/api/chats/:chatId/message` | participation-checked |
| P2P / live chat | REST + socket `sendMessage` | history read audited (`P2P_CHAT_HISTORY_READ`) |
| Broadcasts | BotBroadcast | targetRole whitelist |

## Ingress security (CHAT-1..14 — do not regress)

1. **Every** message path runs `stripHtml()` (sanitize-html,
   `allowedTags: []`) before persist + socket emit — senderName too. Server-side
   sanitize REMOVES markup (keeps text); never "re-unescape" entities back.
2. Length cap 2000 chars on P2P REST + order chat + socket.
3. Numeric-chatId auto-create validates the target user EXISTS (404) — closes
   enumeration/injection.
4. Message send routes rate-limited via shared `maybeNotifyLimiter` (10/min/IP).
5. Escalation resolve audits with `req.user.id`; assignedTo must be admin/support.

## Middleware chain (`middlewares/chat.*`)

- `chat.validation.js` — validateMessage/validateTyping/validateEscalate/
  validateSessionId + `sanitize()` flags (control chars, emoji overflow).
- `chat.guard.js` — 30s-cached SystemSetting gate (`chatbotEnabled`,
  `chatbotMaintenance`); missing settings default to enabled;
  `setEnabled/setMaintenance` upsert then update cache; DB errors serve from
  cache.
- `lock.guard.js` — per-resource lock acquisition populating `req.lock`;
  releases on res finish/close; heartbeat errors never break the request.
- `chat-state-machine.js` — session states with idempotent transitions;
  `cleanupExpiredSessions` purges expired + stale sessions plus metrics/rate-limit
  residue.

## Delivery states

`markSent` (ackSeq starts at 1) → `markDelivered` → `markRead`, each gated by the
previous state (wrong state returns null); `markRetrying` appends attempts;
`retryPendingMessages` respects max-retries → FAILED and skips when the
distributed lock isn't acquired. Stats aggregate by status for dashboards.

## Socket events

Bot push via `pushBotMessage` (emits to `user_{id}` room, null-io safe);
registered for ~11 event types + BOT_ESCALATION through the outbox consumer
engine (auto runWithContext). XSS strip happens inside push too.

## Known accepted gaps

- Chat persistence is JSON-file-backed in places (documented debt, single-node OK).
- `closeEscalation` exported but route-exposed nowhere (dead until needed).
- CSRF: cookie-authed chat POSTs covered by global double-submit middleware;
  Bearer-header clients exempt by design.

## Tests
`tests/unit/chat-*.test.js` — validation (20), lock (13), delivery (11),
state machine, response formatter, rate-limit dup, escalation overdue/assign,
metrics fallback, guard, session cleanup, bot consumer.
