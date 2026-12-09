# Phase 2 — Search, barcode processing and catalog caching

Branch: `perfrom`. Findings: C07, M01–M04, M07–M09, N01. No automated tests executed. No measured speedup claimed.

## Root causes, changes and expected benefits

| Finding | Before | After / eliminated work | Expected benefit |
| --- | --- | --- | --- |
| C07 | A single uncached barcode blocked every subsequent lookup. | Up to four lookup jobs resolve concurrently; cached products can resolve while those jobs run. A separate consumer commits additions strictly in queue order. Duplicate codes share a network request but retain separate addition jobs. Product lookups have a five-second absolute deadline, including time waiting for authentication refresh. | Overlap independent network latency without changing scan order or the synchronous stock checks used to commit each addition. |
| M01 | Search results accumulated indefinitely in the displayed product array. | Session-owned `PosCatalog` stores normalized records by ID. Discovery capacity is 1,000 plus live cart IDs, with FIFO eviction of unpinned records during merges. Query results are ID lists, capped at 50 entries, with five-second TTL; product freshness TTL is 30 seconds. Displayed results are independently limited to 100. | Bounds discovery memory and displayed candidate work; active cart records are retained. |
| M02 | Every keystroke lowercased every product and fully sorted all matches. | Fields are normalized when records change; exact SKU/barcode and prefix indexes are maintained incrementally. Existing local SKU/name/barcode/category ranking compares a bounded candidate set and retains the best 100 through bounded insertion. | Removes repeated normalization and full-result sorting. Local substring matching remains a linear scan of the bounded cache. |
| M03 | Picker requests used a materialized full match/count query and a second hydration query. | Authenticated `/products/pos-search` runs one parameterized query, orders exact codes first, returns at most 100 selected product fields and omits total counts and relation hydration. | Less database and serialization work per product search. Management pagination remains on its original endpoint. |
| M04 | Debounced search and Enter fallback issued independent requests. | Both use `catalog.search`, sharing normalized query keys, pending promises and short-lived query results. At most four independent text searches run concurrently. Subscriber cancellation does not cancel another subscriber's Enter request. | Eliminates simultaneous duplicate query requests. |
| M07 | Products waited for categories and customers through `Promise.all`. | Product readiness is controlled by its own request; categories and customers load independently with cancellation. Secondary failures do not hold the product loading state. | Product readiness no longer depends on secondary endpoint latency. |
| M08 | Customer picker fetched management counts, relationship counts and a separate debt query; parent and selector both fetched initial customers. | Authenticated `/customers/pos-search` limits candidates first and aggregates current outstanding debt in the same SQL statement. Parent alone fetches initial customers; the selector refreshes on opening/search and replaces its bounded result set. | Removes duplicate startup loads and unrelated customer aggregates. Debt status filters and SQL numeric aggregation are retained. |
| M09 | Existing cached IDs were ignored; late responses could overwrite or preserve stale stock/prices. | Incoming rows merge by server `updated_at`, request sequence and invalidation generation. Superseded generations are discarded; interrupted reads retry once against the latest generation. Known sales events, product/inventory events and window focus invalidate freshness. Expired product additions refresh before committing. | Fresh search/barcode records replace old records; older responses cannot overwrite newer cached versions. |
| N01 | Startup, barcode discovery, checkout refreshes and render-time memoization independently rebuilt indexes. | One catalog owns ID, SKU, barcode and prefix indexes, updated as records merge or leave the cache. | Removes duplicate complete index construction and inconsistent ref/state updates. |

## Modified files

- `client/src/utils/posCatalog.js`: bounded catalog, incremental indexes, freshness, shared requests, cancellation and deadlines.
- `client/src/hooks/useProductSearch.js`: debounced subscriber to the shared catalog search.
- `client/src/pages/POSPage.jsx`: independent startup, bounded local ranking, ordered lookup/commit queue, deferred-click handling, customer picker and cache integration.
- `client/src/services/products.js`, `client/src/services/customers.js`: picker APIs and product read deadlines.
- `server/src/services/productSearch.js`, `server/src/services/customerService.js`: dedicated limited picker queries.
- `server/src/routes/products.js`, `server/src/routes/customers.js`: validated picker routes after existing authentication and before `/:id`.

## Safety and architecture

Resolution can finish out of order; cart mutations cannot. The queue still drains before checkout. Expired product clicks/Enter additions also join this queue, so checkout cannot overtake an outstanding refresh. Session invalidation releases queued promises and prevents cancelled sessions from adding products. A lookup failure is reported explicitly; a failure encountered while preparing checkout stops that checkout attempt for cashier review. Only reads retry after invalidation, never sale submission.

Cached products are hints for responsive interaction, not a replacement for server stock and authorization checks. Financial calculations, Decimal database fields, UOM conversions, transaction atomicity and inventory logging were not changed. SQL uses parameters and preserves archived/inactive filters. Picker routes inherit the existing authentication/system-access checks. No migrations or dependencies were added.

Post-bill refreshes now merge into the common cache instead of replacing it. Their existing awaited timing remains for Phase 3 (C05). Cache freshness invalidation has been integrated with existing sale broadcasts. Cross-device changes without events are discovered on expiry/read or focus; real-time push across separate devices is not introduced here.

## Remaining limits and verification required

- Production client compilation, backend JavaScript syntax checks and whitespace review passed. Automated tests, live database queries, scanner hardware checks and performance benchmarks were **not** run.
- Verify delayed first scans followed by cached/uncached scans, repeated identical codes, 404s, timeouts, authentication refresh, invalidation, clear/customer/modal changes, unmount/remount, and checkout during pending scans. Confirm exact ordering, quantities, error handling and one audible confirmation per successful addition.
- Verify stale product clicks immediately followed by checkout, inactive/deleted products, renamed codes, prefix collisions, cache eviction with active cart products, old responses after newer updates, same-timestamp responses and Strict Mode mounting.
- Verify both new routes with cashier/manager/admin, inactive users and system locking. Compare debt balances for pending, partial, completed and refunded sales; check archived customers, empty queries, wildcard characters, Unicode and case handling.
- Compare existing rank order within the bounded candidates. Broad queries return at most 100 products/customers; narrowing the query is required beyond that set. Customer display remains top 10 and product dropdown top 8. Initial category views are capped at 100 cached matches.
- Exact-code ordering does not make substring SQL scans constant-time. Inspect real query plans and measure database time on representative catalog sizes before claiming a database speedup. No indexes changed in this phase.
- Ordered commits necessarily wait for an earlier unresolved barcode. Concurrency removes sequential lookup latency, not that ordering requirement. One invalidation retry may extend a read beyond the initial five-second deadline.
- TTL caching can still reflect another terminal's changes until invalidation or refresh; authoritative billing validation remains essential. Customer results are refreshed when the picker opens/searches and are informational; no balance cache is used to calculate a bill.
- Measure scan throughput, input latency, request counts, cache size and heap usage in sustained sessions. Large bundle warning remains assigned to Phase 6.
