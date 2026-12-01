# NexTill POS security assessment

**Scope.** A read-only review of the local React client, Express API and route permissions, Prisma-backed services, Paystack integration, file imports and exports, authentication, backup tooling, Docker Compose and Render configuration. Findings are based on source and local file metadata. The review did not inspect customer records or secret values, contact a deployed POS, process payments, or run attack simulations. Production firewall rules, database grants, image distribution, installed versions and historical access remain unverified. Dependency coverage was selective.

**Priority.** Address cashier access to other staff members’ sales, unverified electronic payment edits, and database backups entering Docker builds first. These affect customer privacy, reconciliation and the confidentiality of an entire database respectively.

| Severity | Findings | Interpretation |
|---|---:|---|
| Severe | 0 established | Widespread compromise with few prerequisites. The source review did not establish this level of exposure in a running deployment. |
| High | 6 | Material data exposure, financial integrity loss, or disruption of checkout. Conditions appear below. |
| Moderate | 6 | Meaningful impact with additional access, configuration, or timing requirements. |
| Low | 1 | Limited disclosure that assists diagnosis of the internal environment. |

## High

### H1. Cashier ownership checks stop at the sales list

The API restricts a cashier’s sales list to that cashier. Sale detail, receipt, invoice PDF and payment-history handlers fetch by sale ID without passing the requesting user into the lookup. A signed-in cashier who knows another sale’s ID can therefore cross the ownership boundary enforced by the list. Receipts and payment records can reveal customer and transaction details. Evidence in `server/src/controllers/salesController.js`, lines 54, 69, 95, 104 and 147, and the compatibility PDF route in `server/src/app.js`.

**Fix and acceptance check.** Centralize the sale visibility rule in the service query. Use it for every representation, including PDF aliases. With two synthetic cashier accounts, verify that each can read and print their own sale, that cross-cashier lookups return no record, and that authorized managers retain store-wide access.

### H2. Sale edits can record electronic settlement without provider confirmation

New card and mobile-money sales require a successful Paystack verification and a matching amount. The manager/admin sale-edit flow accepts a payment method and amount, recalculates payment status and writes the payment record without the same verification. Its existing settlement guard protects the total of a previously verified sale, but does not bind the payment method and paid amount to the provider record. This can make the ledger report a completed electronic payment that cannot be reconciled. Evidence in `server/src/routes/sales.js` and `server/src/services/salesService.js`, lines 210–243 and 1093–1192.

**Fix and acceptance check.** Route all electronic settlement changes through one provider-verified service. Preserve settled entries and record corrections as audited adjustments. Test that ordinary edits preserve a settled tender and that a payment-method change cannot create an electronic settlement without confirmation. Exercise existing cash and credit corrections separately.

### H3. Database backups enter the API image build context

The backup script writes under `server/backups`. The API image builds from `server`, its Dockerfile copies the whole context, and its Docker ignore file omits the backups directory. Seven files with the database dump extension were present during review. Building with this context can embed them in the image, exposing their contents to anyone with image access. Distribution or access to a previously built image is unverified. Evidence in `server/scripts/backup.js`, `server/Dockerfile`, `server/.dockerignore` and `docker-compose.yml`.

**Fix and acceptance check.** Exclude backups from the build context and move their destination outside the source tree. Verify a clean image and its layers contain no dump files. Inventory previously distributed images and build caches, restrict affected artifacts, and assess actual access before deciding on incident response.

### H4. Large request bodies are parsed before authentication

The server accepts up to 150 MB of JSON for requests with the migration prefix and up to 150 MB of URL-encoded data globally. These parsers execute before the route authenticates the caller. Parsing consumes memory and CPU in the same Node process that handles checkout. An upstream body limit could reduce exposure. Evidence in `server/src/app.js`, lines 53–73 and the subsequent router mounts.

**Fix and acceptance check.** Keep small global limits. Authenticate and authorize the exact import routes before their larger parser runs. Set an ingress limit and bound concurrent imports. Verify middleware ordering with a parser spy and small fixtures, then confirm legitimate imports and Paystack signature verification still work.

### H5. Workbook inspection can remove files outside temporary storage

The superadmin-only inspection controller accepts a server-side path, reads it with the API process’s permissions, and uses the same variable for cleanup even when parsing fails. An operator error or compromised privileged session could disclose parseable local data or delete a file the API account can remove. Application superadmin access currently confers filesystem powers beyond the import task. Evidence in `server/src/controllers/universalMigrationController.js`, lines 106–116 and 157–165, and `server/src/routes/migration.js`.

**Fix and acceptance check.** Remove caller-selected filesystem paths from the HTTP contract. Track only temporary files created by the upload middleware for cleanup. Use a disposable directory in unit tests to confirm a pre-existing fixture survives both a successful import and a parse error.

### H6. Development Compose exposes database and signing defaults

The development database uses a fixed superuser credential and publishes its port without a loopback binding. The API also has predictable signing-key fallbacks. If another machine can reach this stack, the database default puts all records at risk. The checked-in Render configuration uses generated signing secrets. Evidence in `docker-compose.yml` under the database and API services and in `render.yaml`.

**Fix and acceptance check.** Keep PostgreSQL on the private Compose network unless host access is required, then bind it to loopback. Require generated credentials and signing secrets. Separate the migration role from the runtime database role. Inspect resolved port bindings and grants, and rotate defaults on any stack previously shared across machines.

## Moderate

| Finding and evidence | Impact and prerequisites | Remediation and acceptance check |
|---|---|---|
| **M1. Logout leaves issued tokens valid.** Logout records an event and clears the cookie. Refresh checks the account token version but logout does not change it. See `server/src/services/authService.js:111` and `server/src/controllers/authController.js:36`. | A previously copied refresh token survives sign-out until expiry or another revocation event. The configured Render lifetime is seven days. | Track and revoke individual sessions on logout, rotate refresh tokens, and reject reuse. Verify a signed-out session cannot refresh while a separate authorized till session still works. |
| **M2. Imported workbooks share public image storage.** See `server/src/middleware/uploadExcel.js:7`, `server/src/app.js:79` and the inspection controller’s cleanup block. | A workbook is under the unauthenticated static mount until cleanup. Disclosure requires knowledge of its generated name and availability during that interval. Interrupted cleanup can extend the window. | Stage uploads in a private directory outside the static tree. Serve only intended public assets and expire abandoned uploads. Verify a staged fixture has no public URL while product images still load. |
| **M3. Backup failure output can disclose the database credential.** The backup utility embeds the connection URI in a shell command and logs the exception message. See `server/scripts/backup.js:29`. | A process observer or reader of failed-job logs may receive the URI and its embedded password, depending on host access and logging. | Launch the executable directly with argument separation, use a protected PostgreSQL credential file, and sanitize failure output. With dummy credentials, verify argument lists and error logs omit the password. |
| **M4. Multipart upload dependency has a published availability flaw.** The server lockfile resolves Multer 1.4.5-lts.2. Product, settings and migration uploads use it after authorization. | The pinned version is affected by a stream resource leak. The application’s upload-role checks reduce reachability, but the uploader shares a process with checkout. [Multer maintainer advisory](https://github.com/expressjs/multer/security/advisories/GHSA-44fp-w29j-9vj5) | Upgrade to a supported release vetted against current advisories, refresh the lockfile and verify normal uploads, cancellation and cleanup on each route. |
| **M5. Payment verification lacks a currency check.** Initialization specifies GHS. Settlement compares status and the numeric minor-unit amount without checking the returned currency. See `server/src/services/paystackService.js:52` and `server/src/services/salesService.js:225`. | If the merchant account processes multiple currencies or shares payment references across applications, equal numeric amounts can represent different values. The merchant configuration is unverified. | Persist a server-created payment intent bound to the sale, reference, expected currency and amount. Compare all fields before settlement. Verify a mismatched currency or unrelated intent leaves the sale unpaid. |
| **M6. Login and session refresh share one IP-based throttle.** `server/src/routes/auth.js` uses the same limiter for both operations, with ten requests per minute. The Express setup in `server/src/app.js` does not configure trusted proxies. | Busy tills behind one NAT can consume one another’s allowance. If the host observes only a reverse proxy address, unrelated stores or clients can also share a bucket. | Separate refresh and login budgets. Verify the trusted proxy topology before configuring client IP handling, and combine account and IP controls for login. Test concurrent legitimate till refreshes alongside failed logins with a simulated clock. |

## Low

**L1. Public readiness failures return internal database errors.** The unauthenticated readiness handler includes the database exception message in its 503 response. Depending on the failure, it can reveal internal host or connection details. Return a generic unavailable status, send sanitized diagnostics to restricted logs, and verify both the healthy and unavailable responses. Evidence in `server/src/app.js`, in the readiness handler beginning near line 91.

## Verification boundaries and existing controls

The client keeps access tokens in memory. The API checks the active user and current role in the database, verifies the Paystack webhook signature, and uses role middleware on privileged migration and administration routes. The Prisma schema enforces uniqueness of payment references. These controls narrow several findings and should be covered by regression tests during remediation.

The most consequential open deployment questions are whether any API image containing dumps was distributed, whether a development database is reachable beyond its host, what ingress body limit applies, and which currencies the merchant account accepts. Runtime testing, a full dependency advisory scan, host and cloud permission review, and independent verification of backup encryption and recovery are outside this source assessment. The findings establish code and configuration weaknesses, not evidence of a breach.
