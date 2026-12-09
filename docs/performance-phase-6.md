# Phase 6 — Frontend loading and rendering

Branch: `perfrom`. Findings: M05, M13, N03, N05. No automated tests were run. The production client build passed. No before/after benchmark was taken, so no measured performance improvement is claimed.

## Findings and changes

| Finding | Root cause / before | Implementation / after | Expected benefit |
| --- | --- | --- | --- |
| M05 | The POS grid mounted every matching product card and image. Keyboard scrolling relied on a DOM node existing for the selected product. | Replaced the full grid render with a fixed-row virtual grid. It renders the visible rows plus two overscan rows, keeps product IDs and selection state, and scrolls the selected keyboard item into view before rendering. No virtualization dependency was added. | Reduces mounted card and image elements to a viewport-sized subset, lowering React reconciliation and browser layout/paint work for large lists. |
| M13 | `App.jsx` eagerly imported all manager, reporting and administration pages into the application entry. | Noncritical pages now use `React.lazy()` and a route-level `Suspense` fallback. Login, POS and the system-lock page remain eager. A small error boundary offers a refresh action if a route chunk fails to load. | Defers page code until navigation. The production build emits separate page chunks, including Dashboard, Reports, Migration and Purchases. |
| N03 | POS cards and cart lines repeatedly composited backdrop blur, large shadows, glow effects and hover transforms during frequent updates. | Removed backdrop blur, heavy idle shadows, the cart-line blur decoration and product-card scaling transitions. Simplified the cart panel and totals effects while retaining the dark cart design and the thick green editing border with a light green glow. | Reduces repeated blur/shadow compositing while keeping the active edit and selected-item feedback. |
| N05 | Product-card images had no native loading or decode hints and no intrinsic dimensions. | Product images now use `loading="lazy"`, `decoding="async"`, and fixed intrinsic dimensions. Search suggestion images use the same loading/decode hints. | Defers offscreen image requests and decoding and reserves image space before load. |

## Modified files

- `client/src/App.jsx`: lazy route imports, accessible route loading fallback and chunk-load error recovery.
- `client/src/pages/POSPage.jsx`: virtual product grid, keyboard-selection scroll handling, lazy image hints, lighter product/cart effects and removal of a redundant customer-search state reset.
- `client/src/hooks/usePOSKeyboard.js`: aligned the 3-column keyboard-navigation range through 1199px with the existing 3-column tablet layout.

## Architecture and safeguards

The grid uses the same 2/3/4-column breakpoints as keyboard navigation, with 336px card rows and a 12px gap. Selection still uses the full product-array index; when an arrow key moves the selection outside the mounted window, the scroll viewport moves to that row and the card is rendered. The existing search result ordering, product click handler, disabled out-of-stock cards and add-to-cart behavior are unchanged.

The customer selector now clears its resolved-query state when it opens instead of synchronously resetting state in a search effect. Subsequent query changes naturally stop matching the previous resolved query, avoiding an extra effect-driven state update while typing.

Login and POS remain in the initial route graph to keep sign-in and cashier entry direct. The other page modules load only when their route is rendered. Role checks and route paths remain unchanged.

Product uploads are stored and served as original local files, and this repository has no thumbnail-generation endpoint or image-processing dependency. Lazy loading avoids fetching offscreen files, but visible images still transfer their original file bytes.

## Remaining risks and required verification

- The virtualizer relies on the card's fixed 336px height. Verify it at narrow mobile widths, with long localized prices and stock labels, and across 2/3/4-column breakpoints. Confirm keyboard arrows, Enter, category/search changes, dropdown selection and direct scroll still bring the selected product into view.
- Run cashier flows on a lower-powered terminal and a large catalog to measure card counts, scroll responsiveness and image requests. A production image thumbnail path is still needed to reduce bytes for large uploaded images.
- The POS page remains eager by design and the built main JS entry is 437.17 kB (135.14 kB gzip). Route-specific chunks were emitted, but no baseline build was recorded, so the initial-download reduction was not measured. The chart vendor chunk remains 319.41 kB and is deferred with its route.
- Regular ESLint on `POSPage.jsx` reports three existing hook-dependency warnings. ESLint passes for `App.jsx`, `usePOSKeyboard.js` and POSPage without suppressing the state-in-effect rule.
- Exercise direct navigation to each lazy route under its allowed role and simulate a failed chunk request to verify the fallback and refresh action.

## Verification completed

- `npm run build` passed and emitted separate chunks for the lazy page routes.
- ESLint passed for all three changed client source files; the three existing POS hook-dependency warnings remain.
- `git diff --check` passed.
- No automated tests were run, and no performance benchmark or browser flow verification was performed.
