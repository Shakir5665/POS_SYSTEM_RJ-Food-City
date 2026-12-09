# Phase 1 — POS cart engine optimization

Branch: `perfrom`. Scope: C03, C04, M06, N02, N04 from `report.md`.

## Changes and expected benefits

| Finding | Root cause / before | Implementation / after | Eliminated work and expected benefit |
| --- | --- | --- | --- |
| C03 | Every memoized cart row received the changing full cart array and a catalog object. | `POSPage.jsx` passes a scalar `maxStock` plus the existing immutable item and stable callbacks. | Unchanged rows can skip rendering during unrelated quantity, price, discount and unit edits. Selection, focus, stock changes and shifted row positions still render where required. |
| C04 | Each row and each checkout validation scanned the cart for stock reservations, producing quadratic work across rows. | `uom.js` builds one product reservation Map per immutable cart snapshot. POS rows, provider validations and checkout reuse it. Reservations use integer thousandths after the existing `toBaseQuantity` rounding, excluding the current row by identity. | One linear index build and constant-time stock lookup per row replace repeated full-cart scans. Missing stock, unit factors and availability conversion retain their existing rules. |
| M06 | Provider renders ran four reductions and recalculated unchanged line amounts; item actions repeatedly used `find` and `map`. | `CartContext.jsx` memoizes totals and uses a product-to-position Map with targeted immutable row replacement and no-op detection. `money.js` aggregates in one pass and caches line amounts by immutable row identity. | Removes repeated item searches, predicate checks across the array on edits, recalculation of unchanged lines, and totals calculation on customer-only changes. Existing integer money formulas, rounding order, discounts, wholesale handling, tax and additional charges are retained. |
| N02 | Cart, product and callback changes removed and registered the global keyboard listener again. | `usePOSKeyboard.js` installs one listener and forwards to the latest committed handler through a ref updated in a layout effect. | Removes listener registration churn while retaining shortcut branches, modal guards, input guards and clamped selection. |
| N04 | Each addition created another success toast, reset focus state even for scanner additions, and scheduled delayed smooth scrolling plus a highlight reset. | `POSPage.jsx` reuses one toast ID, skips unchanged scanner focus state and consumes one pending scroll request after the React commit. It scrolls only when the added row is outside the cart viewport. Audible confirmation remains per successful add. | Prevents toast stacking, unnecessary focus state changes, timer backlogs and animated scrolling during scan bursts. Recent-item emphasis stays until the next addition/removal; active editing styling still takes priority. |

## Architecture and limits

The synchronous cart state ref remains authoritative for every action, including back-to-back scans before React renders. Indexed lookup always uses that snapshot. Updates copy the array and only the changed row; other row identities remain stable. Position indexes are reused on edits, extended on additions and rebuilt after removals. WeakMap caches are tied to live immutable arrays/items and can be garbage collected with obsolete snapshots.

Cart updates still require an array copy and a linear aggregate pass. A changed snapshot can require a linear reservation-index build. These changes do not claim constant-time complete cart updates. Removal also changes the keyboard indexes of following rows, so those rows legitimately rerender.

No backend, authorization, checkout transaction, database schema, inventory audit or financial formula changes were made. Server validation and transaction safeguards remain in place. This phase does not address stale catalog data or billing concurrency findings assigned to later phases.

## Verification performed

- Production client compilation (`npm run build`) passed.
- Static diff review and whitespace checks completed.
- **No automated tests were executed.** No latency, throughput or React render-count improvements have been measured.
- Vite still reports a large application bundle; route splitting is assigned to Phase 6.

## Required subsequent verification

1. Compare monetary totals before/after for fractional quantities, half-cent rounding, price drafts, predefined discounts on/off, manual discounts, wholesale switching, tax changes and additional charges. Compare displayed and submitted amounts with server results.
2. Exercise COUNT, WEIGHT, VOLUME and LENGTH unit switches at stock boundaries. Check shared-product reservations, current-row exclusion, missing-stock behavior and thousandth-unit rounding.
3. Rapidly scan the same product and mixed products before React commits, including the last available stock unit, rejected additions, removal and clear/re-add. Confirm no lost scans, duplicate additions or overselling. Backend concurrent-cashier checks still require later verification.
4. Check quantity drafts (`''`, `0.`, decimals), price drafts, focus transitions, add/remove at the beginning and end of long carts, and all F-key, S, arrow, Tab, Enter, +/−, Delete and U shortcuts with each modal open/closed.
5. Use React Profiler on representative cart sizes to confirm only affected rows render. Measure addition/edit latency and heap behavior across repeated large cart sessions. Verify scrolling for visible/offscreen rows, rapid scanner bursts, audible confirmation and the single success toast.
6. Update any component fixtures that supplied removed `CartItem` props `allCartItems` / `productData` to supply the computed `maxStock` prop. Future code must continue treating cart snapshots and row objects as immutable for cache correctness.

## Workspace notes

The existing `render.yaml` deletion and supplied untracked `report.md` were left untouched. Work used the provided local POS checkout on `perfrom`; its configured origin retains the repository name `https---github.com-Shakir5665-POS_SYSTEM_NEW`. No remote or branch configuration was changed.
