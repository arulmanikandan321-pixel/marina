---
name: query-persist-restored-state
description: Persisting and restoring TanStack Query cache state — persistQueryClient, hydrate/dehydrate, async storage persisters, staleTime-after-restore, shouldDehydrateQuery controls, SSR hydration, and the restored-state UX (showing cached data while refetching). Use when implementing offline-first caching with TanStack Query, restoring query state across reloads/sessions, or debugging "restored data flashes loading" / over-refetching issues.
license: MIT
metadata:
  category: library
  language: typescript
---

# Query Persist & Restored State (TanStack Query)

## Core flow

```ts
import { persistQueryClient, persistQueryClientRestore, persistQueryClientSubscribe } from "@tanstack/query-persist-client";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { QueryClient } from "@tanstack/react-query";

const queryClient = new QueryClient({
  defaultOptions: { queries: { gcTime: 1000 * 60 * 60 * 24 } }, // must exceed persister maxAge
});

const persister = createAsyncStoragePersister({
  storage: window.localStorage, // or AsyncStorage (RN) / IndexedDB via idb-keyval
  key: "QUERY_CACHE",
  throttleTime: 1000,
});

// restore before render (or let the plugin do it)
await persistQueryClientRestore({ queryClient, persister });
persistQueryClientSubscribe({ queryClient, persister });
```

React apps usually use `PersistQueryClientProvider` instead of manual calls.

## The rules that actually matter

1. **gcTime > maxAge** — persisted entries older than `maxAge` (default 24h)
   are dropped on restore; but if `gcTime` is shorter than `maxAge`, garbage
   collection evicts data you just paid to restore. Set both deliberately.
2. **Restored ≠ fresh** — restore puts data in the cache as-is; staleness is
   judged by each query's `staleTime`. Default `staleTime: 0` means every
   restored query refetches on next mount. For offline-first:
   ```ts
   defaultOptions: { queries: { staleTime: 1000 * 60 * 5 } }
   ```
3. **What gets dehydrated** — by default only *successful* queries. To include
   pending/errored ones:
   ```ts
   dehydrate(queryClient, {
     shouldDehydrateQuery: (q) => q.state.status === "success" || q.state.status === "pending",
     shouldRedactErrors: false,
   })
   ```
4. **Mutations are not persisted** by default; queue them separately
   (e.g., your own outbox) if offline writes matter.

## Restored-state UX pattern

Show restored data immediately while refetching:

```tsx
const { data, isPlaceholderData, isFetching } = useQuery({
  queryKey: ["orders"],
  queryFn: fetchOrders,
});
// data === restored value on first paint; isFetching tells you a refresh is running
```

Never gate rendering on `isLoading` alone for persisted queries — after
restore, `isLoading` may be false (data exists), so use it only to distinguish
"no data ever".

## SSR / streaming

Server: build a per-request `QueryClient`, prefetch, `dehydrate()`, embed into
markup. Client: create a fresh client and `hydrate(client, dehydratedState)`
**before** mounting. Never reuse a module-level server QueryClient.

## Debugging checklist

| Symptom | Cause |
|---------|-------|
| Restored data vanishes instantly | `gcTime < maxAge` |
| Always refetches despite persistence | `staleTime: 0` |
| Nothing persists | Persister never subscribed, or all queries errored/pending |
| Storage quota errors | Cache too big — cap with `dehydrate` filters or prune old keys |
| Stale closures in persister | Recreated persister per render — memoize it |
