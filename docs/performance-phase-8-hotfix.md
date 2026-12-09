# Phase 8 — Critical Regression Fix (Hotfix)

Branch: `perfrom` (based on commit `a083f6b`). This hotfix resolves the regressions and review findings identified in Phase 8 while preserving Phase 1–7 optimizations, financial calculations, stock validation, UOM conversions, keyboard shortcuts, scanner accuracy, and checkout idempotency.

No automated test suites (`vitest`, `jest`, `playwright test`) were executed, no database migration was applied, and no production data was read or modified. No measured performance improvement is claimed.

## Summary of Fixes (Severity Order)

### Critical

| # | Issue | Root cause / before | Fix / after |
| --- | --- | --- | --- |
| 1 | `POSPage.jsx` line 1995 `ReferenceError: Cannot access 'setActiveZone' before initialization` | `enqueueBarcodeScan` referenced `setActiveZone` in its `useCallback` dependency array before `usePOSKeyboard()` initialized `setActiveZone`. | Introduced `setActiveZoneRef` and `handleAddProductRef` before `enqueueBarcodeScan` / `processBarcodeQueue` in `client/src/pages/POSPage.jsx`, removed `setActiveZone` from `enqueueBarcodeScan`'s dependency array, and synchronized both refs via `useLayoutEffect` immediately after `usePOSKeyboard()`. Synchronous cached barcode addition is preserved. |
| 2 | Product delta sync cursor pagination | `syncPosProducts()` only filtered `updated_at > since` with `LIMIT` (default 200), and `PosCatalog.syncDelta()` advanced `lastSyncServerTime` to `server_time` after a single page, skipping remaining updates when > `limit` products changed. | Updated `syncPosProducts()` in `server/src/services/productSearch.js` and `GET /api/products/pos-sync` to support composite keyset pagination `(updated_at, id) > (since, after_id)` with `has_more` and `next_cursor` (fetching `limit + 1` rows) backed by an additive `"Product_updated_at_id_idx"` index. Updated `PosCatalog.syncDelta()` in `client/src/utils/posCatalog.js` to loop across every pending page until `has_more` is false without jumping past unfetched updates. |

### Major

| # | Issue | Root cause / before | Fix / after |
| --- | --- | --- | --- |
| 3 | Individual stale-product refresh requests at checkout | `handleOpenPayment()` issued one `catalog.refreshProduct(id)` HTTP request per stale cart item (`Promise.allSettled`). | Added `findPosProductsByIds()` in `server/src/services/productSearch.js`, `POST /api/products/pos-bulk` in `server/src/routes/products.js` / `productController.js`, `productsService.posBulk` in `client/src/services/products.js`, and `PosCatalog.refreshProductsBulk()` in `client/src/utils/posCatalog.js` (chunked at 200 IDs with targeted invalidation protection). `handleOpenPayment()` now validates all stale cart items in one bulk request. |
| 4 | Premature automatic SKU addition when longer codes exist outside local cache | When a shorter SKU was in the local cache and a longer matching SKU existed outside the cache, `useProductSearch` skipped server verification and `auto-add` fired at `0` ms before the cashier finished typing. | Added `PosCatalog.hasFreshQuery()` and `verifyExactCodeWithServer` in `client/src/hooks/useProductSearch.js`. In `client/src/pages/POSPage.jsx`, when uncached catalog items may exist (`browsePage > 0 || browseHasMore || catalogError`) and input was not pasted/fast-burst, `useProductSearch` checks the server once before allowing `0` ms auto-add; `auto-add` also guards against firing at `0` ms before server prefix verification. |
| 5 | Cart item price and metadata reconciliation on refresh | Refreshed product metadata and prices from `PosCatalog` did not reconcile into existing cart items, and `CartContext` lacked explicit tracking of manual cashier price overrides. | Added `manual_price_override` tracking in `client/src/context/CartContext.jsx` (`UPDATE_OUR_PRICE`, reset on `TOGGLE_PREDEFINED_DISCOUNT` / `TOGGLE_WHOLESALE`), reconciled metadata/prices on `ADD_ITEM` for existing lines, and added `RECONCILE_PRODUCTS` / `reconcileProducts()` to sync refreshed names, SKUs, UOMs, stock availability, and mode-appropriate catalog prices while preserving intentional manual cashier overrides. `POSPage.jsx` reconciles cart items after `allProducts` updates (when `isMetadataFresh(id)` is true) and after `handleOpenPayment()` bulk validation, notifying the cashier if catalog prices updated before billing. |
| 6 | Unnecessary exact-code queries on ordinary product-name searches | `searchPosProducts()` ran a separate 4-branch `UNION ALL` exact-code pre-query on every `pos-search` call before running the `ILIKE` query. | Updated `searchPosProducts()` in `server/src/services/productSearch.js` to skip exact-code SQL branches on ordinary multi-word or single-char searches (`/\s/.test(query) || query.length < 2`), use a single SQL query for general text search, and reserve the dedicated exact-code B-tree pre-lookup for `GET /api/products/pos-exact` and `limit === 1` exact checks. |

### Normal

| # | Issue | Root cause / before | Fix / after |
| --- | --- | --- | --- |
| 7 | Unsupported `<link rel="preload" as="audio">` in `client/index.html` | `client/index.html` declared `<link rel="preload" href="/sounds/bell.mp3" as="audio" type="audio/mpeg" />`, which triggers a browser preload warning. | Removed the unsupported `<link rel="preload" ... as="audio">` tag from `client/index.html`. Scanner confirmation audio continues to preload and play through `client/src/hooks/useSuccessBell.js`. |
| 8 | `RouteLoadBoundary` misreporting render errors as chunk failures | `RouteLoadBoundary` in `client/src/App.jsx` logged `'Page chunk failed to load:'` and showed the chunk-load fallback for all runtime/render exceptions. | Added `isChunkLoadError(error)` in `client/src/App.jsx` so `RouteLoadBoundary` distinguishes dynamic import/chunk failures from component render errors in both `console.error` logging and fallback UI. |

## Temporal Dead Zone (TDZ) & Hook Ordering Static Review

- Audited `client/src/pages/POSPage.jsx`, `client/src/hooks/useProductSearch.js`, `client/src/utils/posCatalog.js`, `client/src/context/CartContext.jsx`, and `client/src/App.jsx`.
- Confirmed `enqueueBarcodeScan`, `processBarcodeQueue`, `handleAddProduct`, `useProductSearch`, `rankedProducts`, `products`, `usePOSKeyboard`, `useLayoutEffect` ref synchronization, and auto-add `useEffect` reference only symbols initialized prior to evaluation in render or dependency arrays.

## Verification Completed

- `node --check` passed on `server/src/services/productSearch.js`, `server/src/controllers/productController.js`, and `server/src/routes/products.js`.
- `npx prisma validate` passed on `server/prisma/schema.prisma`.
- `npx eslint` passed with `0` errors on all modified server and client files (`0` warnings on modified client files; 4 pre-existing unused-import warnings in `server/src/routes/products.js`).
- `npm run build` (Vite) passed in `client/`.
- Manual headless Chrome verification against `vite preview` at `/pos` (with `/api/**` requests mocked in-browser; zero backend or production data touched) confirmed `#pos-product-search` and product cards mounted cleanly with `pageErrors: []` and `consoleMessages: []`.
- `git diff --check` pending after writing this document.

## Remaining Verification Requirements

1. Apply additive migration `20261212000400_product_updated_at_id_idx` (alongside Phase 8 migrations `20261212000100`–`20261212000300`) in staging/production and regenerate Prisma Client.
2. Execute `vitest` and `jest` suites plus staging integration checks for multi-page `pos-sync` (`> limit` concurrent changes), `POST /api/products/pos-bulk` at checkout, longer-SKU prefix discovery outside cache, cart price reconciliation with and without manual cashier price overrides, and `RouteLoadBoundary` behavior on chunk vs render errors.
