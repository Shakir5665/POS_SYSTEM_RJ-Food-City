# Phase 9A — Startup Optimization & POS Card/Cart Compact Sizing

Branch: `perfrom`  
Base Reference: Phase 8 Hotfix (`56d5fcc`) -> Phase 9A (`edd9b31` + working tree updates)

---

## 1. Phase 9A–9E Architecture Plan Summary (Incorporating All 15 Mandatory Corrections)

1. **Delta Sync Correctness (Phase 9B):** Do not rely on a fixed 5-second overlap window as a completeness guarantee for late-committing PostgreSQL transactions; pair composite cursor (`updated_at`, `id`) pagination with authoritative periodic full/chunked reconciliation.
2. **Incremental IndexedDB Persistence (Phase 9B):** Persist unfinished cart changes incrementally on state mutations and track durable write acknowledgment; never rely on async IndexedDB calls completing inside `pagehide` or `beforeunload`.
3. **Cart Draft & Idempotency Key Linkage (Phase 9B/9D):** Bind each draft to its active checkout `idempotency_key` so committed sales cannot be replayed or restored as new unfinished bills after refresh or dropped responses.
4. **Cashier Price Override Preservation (Phase 9B/9D):** Distinguish intentional authorized cashier overrides from stale catalog prices and validate all final financial totals on the server.
5. **Bounded Network Deadline Navigation (Phase 9C):** Service worker navigation requests will race against a bounded timeout with cached app-shell fallback.
6. **Versioned Precache Manifest (Phase 9C):** Generate precache manifests from production Vite build hashes while preserving backward compatibility for open sessions during rolling deployments.
7. **Sensitive Data & Storage Boundaries (Phase 9B/9C):** Never persist access/refresh tokens, credentials, or unnecessary sensitive PII/cost fields in persistent client caches when unauthorized; treat user/store IDB scoping as organization rather than security isolation.
8. **StrictMode & Concurrent Auth Deduplication (Phase 9A):** Prevent React 18 `StrictMode` double-invocation and concurrent retry attempts from cancelling in-flight startup requests or doubling `/api/auth/refresh` traffic.
9. **Cashier-Priority Scheduling (Phase 9C):** Enforce bounded concurrency, request cancellation, and priority scheduling so background sync never starves active barcode scanning or checkout.
10. **Multi-Tab Draft Coordination (Phase 9B):** Coordinate active cart drafts across browser tabs (e.g., tab/lock tokens or `BroadcastChannel`/storage events) to prevent silent overwrites or duplicate drafts.
11. **Zero External Font Dependency (Phase 9A):** Remove external Google Fonts requests and render immediately with local system UI typography.
12. **Explicit Service Worker Rollback (Phase 9C):** Include an explicit kill-switch / unregistration and versioned cache purge mechanism before introducing SW caching.
13. **Phase 8 Safeguard Preservation (Phase 9A–9D):** Retain SKU prefix ambiguity checks, UOM conversion accuracy, active cashier price editing guards, composite cursor delta sync, and bulk checkout revalidation.
14. **Separated Startup Waterfall Measurement (Phase 9A):** Measure BEFORE vs AFTER separately across frontend asset download, authentication, backend response/compression headers, database execution, and initial catalog hydration.
15. **Evidence-Based Operational Claims (Phase 9A–9E):** Never claim unverified live hosting behavior or database migrations without direct command/observation evidence.

---

## 2. Phase 9A Implemented Changes

### Backend Startup, Auth & HTTP Optimization

- **`server/src/services/authService.js` (`refreshToken`) & `server/src/controllers/authController.js` (`refresh`):**
  - Replaced sequential `prisma.user.findUnique` + `assertAccessEnabled` queries with a single `LEFT JOIN` SQL query across `"User"` and `"SystemControl"`.
  - Returned sanitized `{ accessToken, user }` (`id`, `username`, `email`, `full_name`, `role`, `is_active`, `created_at` — omitting `password_hash` and `token_version`) from `POST /api/auth/refresh`, eliminating the mandatory `GET /api/auth/me` round trip on app startup while keeping `GET /api/auth/me` intact for compatibility.
  - Preserved `is_active`, `token_version` revocation enforcement (`401`), `SUPERADMIN` exception, `SystemControl` pause checks (`423`), and `AuthLog` `TOKEN_REFRESH` auditing.
- **`server/src/middleware/compression.js` & `server/src/app.js`:**
  - Implemented built-in Node `zlib` Brotli (`br`, quality `4`) / Gzip (`gzip`, level `6`) response compression middleware (respecting `Vary: Accept-Encoding`, `1024`-byte threshold, compressible MIME types, `Range`, `no-transform`, SSE exclusion, weak ETag conversion `W/...`, and proper `compressor` -> `res` `'drain'` backpressure propagation).
  - Configured static asset cache policies in `app.js`:
    - `/api/*`: `Cache-Control: no-store`
    - `/assets/*` (hashed Vite bundles): `public, max-age=31536000, immutable`
    - `index.html` & SPA fallback: `no-cache`
    - `/uploads/*` and root public static assets (`/logo.png`, `/sounds/bell.mp3`, `/boot-handoff.js`): `public, max-age=86400, stale-while-revalidate=604800`
  - Updated Helmet CSP `media-src` to `["'self'", 'blob:']` to allow single-fetch blob playback for the scanner confirmation audio without CSP violations.

### Frontend Startup & Asset Pipeline Optimization

- **`client/index.html` & `client/tailwind.config.js`:**
  - Removed blocking external `fonts.googleapis.com` and `fonts.gstatic.com` tags and configured `fontFamily.sans` to system UI fonts (`system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`).
- **`client/vite.config.js`:**
  - Added Rolldown `manualChunks(id)` splitting `vendor-react` (`react`, `react-dom`, `react-router`, `react-router-dom`, `scheduler`) and `vendor-net` (`axios`, `react-hot-toast`, `goober`) for long-term vendor cache stability and parallel chunk loading.
- **`client/src/context/AuthContext.jsx`:**
  - Consumes `data.data.user` directly from `POST /api/auth/refresh` (with `GET /api/auth/me` fallback when `user` is omitted by legacy callers or mocks).
  - Deduplicates React 18 `StrictMode` remounts via `pendingInitRef`, `mountedRef`, and deferred abort cleanup (`setTimeout(..., 0)`), preventing cancelled in-flight auth requests and duplicate `/api/auth/refresh` calls.
- **`client/src/context/SettingsContext.jsx`:**
  - Added `inFlightFetchRef` and `fetchedSessionRef` guards so StrictMode double-mounts do not duplicate `/api/settings` requests.
- **`client/src/hooks/useSuccessBell.js`:**
  - Deferred scanner bell initialization off the critical first paint path (`requestIdleCallback` / `setTimeout`) while initializing immediately on `prime()` or `play()`.
  - Fetches `/sounds/bell.mp3` once and reuses a single `Blob` object URL across the 4 pooled `Audio` players + warmup player, eliminating the 5 parallel `/sounds/bell.mp3` requests seen previously.
- **`client/src/pages/POSPage.jsx` & `client/src/hooks/usePOSKeyboard.js`:**
  - Prevented React `StrictMode` unmount cleanup from aborting in-flight initial `catalog.browse(category, 0)` requests via `catalogMountActiveRef`, `catalogDisposeTimerRef`, and `inFlightBrowseRef` deduplication.
  - Deferred noncritical `customersService.posSearch('')` preload via `requestIdleCallback` (`timeout: 1000`) / `setTimeout(..., 250)` so initial catalog rows get bandwidth priority on slow links, while keeping category pills loading immediately.
  - Added `width="36" height="36" decoding="async"` to the POS header logo image.
  - **Compact POS Card & Cart Item Sizing (`POSPage.jsx`, `usePOSKeyboard.js`):**
    - Reduced `ProductCard` fixed height (`POS_PRODUCT_CARD_HEIGHT` `336px -> 248px`, `POS_PRODUCT_ROW_GAP` `12px -> 10px`, updated matching loading skeleton), tightened inner spacing/font sizes, and narrowed card width via updated grid column breakpoints in `getPosProductColumnCount` (`<440: 2`, `<640: 3`, `<840: 4`, `<1160: 5`, `>=1160: 6`), preserving exact card structure and wordings (`cost price:`, `Qty:`, `In Stock`, `Low`, `Out`).
    - Compacted `CartItem` containers (`124px` measured height at `1366x768`, down padding/gaps/typography) while preserving exact structure, active edit border highlights, checkboxes, unit controls, price editing, and exact labels (`Cost:`, `සා.මිල:`, `Discount`, `Standard`, `Wholesale`, `Active`, `Out of stock`, `/{unit}`).

---

## 3. Static Review & React Hook / TDZ Initialization Audit

- Inspected initialization order across `AuthContext.jsx`, `SettingsContext.jsx`, `useSuccessBell.js`, `usePOSKeyboard.js`, and `POSPage.jsx`.
- All newly introduced refs (`mountedRef`, `pendingInitRef`, `pendingAbortTimerRef`, `inFlightFetchRef`, `fetchedSessionRef`, `objectUrlRef`, `initPromiseRef`, `catalogMountActiveRef`, `catalogDisposeTimerRef`, `inFlightBrowseRef`) are declared via `useRef` at hook top level before effects/callbacks referencing them.
- `usePOSKeyboard` continues to run cleanly with `POSPage.jsx`'s `setActiveZoneRef` + `useLayoutEffect` bridge preserved from Phase 8; `handleAddProductRef` remains initialized before use.
- **Checks run after final edit:**
  - `node --check` passed on `compression.js`, `app.js`, `authService.js`, `authController.js`.
  - `npx prisma validate` passed (`The schema at prisma\schema.prisma is valid`).
  - `npx eslint` passed (`0` errors on modified JS/JSX files; `index.html` emitted expected ignored-file warning when passed explicitly).
  - `npm run build` in `client/` passed cleanly in `2.67s`.
  - `git diff --check` passed cleanly (`0` whitespace errors).

---

## 4. Startup Waterfall & Performance Measurements (BEFORE vs AFTER Phase 9A)

> **Scope note:** Database timings were measured read-only against `neondb` (`zero` DB writes). Browser startup, header, and layout measurements were collected against the real Express server (`server/src/app.js`) serving production `client/dist` builds in headless Chrome, with `/api/*` payloads mocked at deterministic local JSON latency so production data remained untouched. Slow 3G was emulated via CDP (`50,000 B/s` down/up ≈ `400 kbps`, `250 ms` RTT). Live Neon WAN latency + remote hosting behavior cannot be equated 1:1 with mocked local API responses; both parts are reported separately below.

### 4.1 Database Execution & Auth Query Timing (Read-Only against `neondb`)

| Query / Operation | BEFORE Phase 9A | AFTER Phase 9A | Change |
|---|---:|---:|---:|
| Startup auth refresh user lookup | `170.19 ms` | Merged into single join | Eliminated |
| Startup auth `SystemControl` lookup | `162.24 ms` | Merged into single join | Eliminated |
| Startup `/auth/me` middleware join | `297.80 ms` | Not called on startup | Eliminated (`-297.80 ms`) |
| Startup `/auth/me` `getMe()` lookup | `167.12 ms` | Not called on startup | Eliminated (`-167.12 ms`) |
| Combined `refreshToken` `User + SystemControl` join | N/A | **`337.97 ms`** | 4 queries across 2 calls -> 1 query across 1 call (`-57.6%` total sequential DB time vs `797.35 ms`) |
| `settings_cold_db` | `164.24 ms` | `147.56 ms` | Unchanged query (DB variance) |
| `pos_search_page0_100` (`100` rows) | `316.54 ms` | `295.23 ms` | Unchanged query |
| `categories_list` | `161.75 ms` | `138.30 ms` | Unchanged query |
| `customers_pos_search_empty` (`8` rows) | `152.43 ms` | `169.09 ms` | Deferred off initial render in client |

### 4.2 Frontend Download, Auth Waterfall & POS Hydration (Headless Chrome + Local Express `app.js`)

| Metric | BEFORE (Fast) | AFTER (Fast) | BEFORE (Slow 3G) | AFTER (Slow 3G) |
|---|---:|---:|---:|---:|
| External font blocking (`fonts.googleapis.com`) | `4,700.4 ms` (`1,042 B`) | **`0 ms` (`0` requests)** | `675.3 ms` | **`0 ms` (`0` requests)** |
| `domContentLoaded` (cold) | `4,877.9 ms` | **`161.0 ms`** (`-96.7%`) | `22,258.2 ms` | **`5,517.3 ms`** (`-75.2%`) |
| Cold Time-to-Interactive (`product-card` rendered) | `5,290.0 ms` | **`498.27 ms`** (`-90.6%`) | `22,617.0 ms` | **`5,708.29 ms`** (`-74.8%`) |
| Repeat Refresh Time-to-Interactive | `901.0 ms` | **`254.34 ms`** (`-71.8%`) | `24,967.0 ms` | **`5,572.78 ms`** (`-77.7%`) |
| HTML transfer (`/pos`) | `5,183 B` | **`2,155 B`** (`br`) | `5,183 B` | **`2,155 B`** (`br`) |
| Main JS wire transfer (initial critical chunks) | `463,404 B` (1 bundle, uncompressed) | **`148,023 B`** total across 5 `br` chunks (`-68.1%`) | `463,404 B` (`21,793.2 ms`) | **`148,023 B`** (max chunk `5,173.5 ms`) |
| Main CSS wire transfer | `118,593 B` (uncompressed) | **`20,735 B`** (`br`, `-82.5%`) | `118,593 B` (`7,345.6 ms`) | **`20,735 B`** (`2,637.2 ms`) |
| Auth requests across cold + reload (2 loads) | `4` (`/refresh` + `/me` x2) | **`2`** (`/refresh` x2, **`0`** `/me`) | `4` | **`2`** (`0` `/me`) |
| `/sounds/bell.mp3` requests per cold load | `5` parallel (`86,205 B` total) | **`1`** deferred (`17,241 B`) | `5` | **`1`** |
| Chrome `pageErrors` / `consoleErrors` | Not asserted cleanly | **`[]` / `[]`** | Not asserted cleanly | **`[]` / `[]`** |

### 4.3 Compact POS UI Layout Metrics (`1366x768` Chromium Viewport)

- Grid columns at `1366px` viewport: **`5` columns**
- ProductCard rendered size: **`167 px` wide x `248 px` tall** (down from `336 px` height and 3-column wide cards)
- CartItem rendered height (with Discount + Wholesale bar): **`124 px`**
- Structure & wording verification: `cost price:`, `Qty:`, `In Stock`, `Cost:`, `සා.මිල:`, `Discount`, `Wholesale`, `/pcs` all verified present (`true`).

### 4.4 Backend Auth & Header Verification (Isolated Local Express Process, Zero DB Writes)

- `POST /api/auth/refresh`:
  - Missing cookie -> `401`
  - Stale `tokenVersion` -> `401`
  - Inactive user (`is_active: false`) -> `401`
  - System paused (`access_enabled: false`) -> `423` (`SYSTEM_ACCESS_PAUSED`)
  - Valid cookie & active user -> `200` with `{ accessToken, user }` (omitting `password_hash` and `token_version`), `Cache-Control: no-store`, and `TOKEN_REFRESH` `AuthLog` invoked.
- Static compression & caching headers verified:
  - `/pos` (`index.html`): `Content-Encoding: br`, `Cache-Control: no-cache`
  - `/assets/index-*.js`: `Content-Encoding: br`, `Cache-Control: public, max-age=31536000, immutable`
  - `/logo.png`: `Cache-Control: public, max-age=86400, stale-while-revalidate=604800`

---

## 5. Remaining Risks & Rollback Notes (Prior to Phase 9B)

- **Large `/logo.png` asset (`1,058,085 B`):** Although now cacheable (`max-age=86400`), cold first-time loads still transfer `~1.06 MB` for the PNG header/boot logo (non-blocking for DOM/interactive readiness, but compressing/resizing the logo image in `client/public/logo.png` would cut cold byte weight significantly).
- **Repeat navigation on Slow 3G:** HTTP `immutable` caching avoids re-downloading `/assets/*` in standard browser refreshes, yet HTML + uncached catalog/auth API responses still require ~`300–600 ms+` per round trip over live mobile/WAN links until Phase 9B (IndexedDB persistent catalog) and Phase 9C (Service Worker app-shell precache + prioritized background sync) are implemented.
- **Custom compression middleware:** While tested under multi-chunk static streams (`173 kB` JS bundle), JSON API payloads, and Brotli/Gzip negotiation, reverse proxies (Nginx/Cloudflare) in production may also handle compression; ensure upstream proxies do not double-compress or strip `ETag` unexpectedly.
- **Rollback:** Phase 9A requires no database migrations; reverting these commits or disabling `compressionMiddleware` in `server/src/app.js` restores prior behavior cleanly.
