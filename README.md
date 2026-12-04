# NexTill — Point of Sale & Retail Management System

A full-featured, modern web-based Point of Sale and retail management system. Supports role-based access (Superadmin, Admin, Manager, Cashier), real-time inventory tracking, sales processing, customer loyalty, receipt printing, and business analytics.

---

## Features

- **POS Screen** — Barcode scanner support, keyboard shortcuts (F1/F2/F4), cart management, payment processing (Cash, Mobile Money, Card), and printable thermal receipts (80mm)
- **Product Management** — Full CRUD with image upload, SKU/barcode lookup, soft-delete
- **Inventory Management** — Single-store stock balance, real-time deduction on sale, restock, manual adjustment, low-stock alerts, and an inventory audit log
- **Customer Management** — Customer registration, purchase history, automatic loyalty points
- **Sales & Refunds** — Atomic transactions with full rollback; refund restores stock and reverses loyalty points
- **Reporting & Analytics** — Daily sales charts, top products, category performance, cashier performance, profit report
- **User Management** — Superadmin-managed staff accounts and role-based access, account lockout after 5 failed attempts
- **System Control** — Superadmin can pause and restore access for staff accounts
- **Settings** — Configurable store name, address, tax rate, currency symbol, loyalty rate, receipt footer
- **Security** — JWT auth (15 min access + 7 day refresh tokens), bcrypt password hashing, rate limiting, audit logging

---

## Screenshots

> **Note:** Run the app and log in with the seed credentials to see these screens.

**Dashboard** — Today's KPIs, daily revenue chart, and top 5 products by revenue.

![Dashboard](docs/screenshots/dashboard.png)

**POS Screen** — Two-panel layout: product search/grid on the left, cart and payment on the right. Supports barcode scanner and keyboard shortcuts.

![POS Screen](docs/screenshots/pos.png)

**Receipt** — Printable 80mm thermal receipt rendered in-browser after every sale.

![Receipt](docs/screenshots/receipt.png)

**Inventory Management** — Stock levels with low-stock alerts and one-click restock.

![Inventory](docs/screenshots/inventory.png)

> To add your own screenshots: run the app, capture the screens above, and save them to `docs/screenshots/`.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite + Tailwind CSS |
| State Management | React Context + useReducer |
| Backend | Node.js 22 + Express |
| ORM | Prisma 5 |
| Database | PostgreSQL 15+ |
| Auth | JWT (access + refresh tokens) |
| Testing | Vitest (frontend) + Jest/Supertest (backend) |

---

## Prerequisites

- Node.js 22.12+ (the frontend test runner, Vitest 5, needs it)
- PostgreSQL 15+
- npm 10+

---

## Run with Docker

The quickest way to run everything locally. Needs Docker with Compose v2.24 or newer; no local Node.js or PostgreSQL is required.

```bash
docker compose up --build

# First run only, in another terminal: sample data and the logins below
docker compose exec api npx prisma db seed
```

- App: http://localhost:5173
- API: http://localhost:3001
- PostgreSQL: `localhost:5433` (user `pos`, password `pos`, database `pos_db`)

Code changes in `server/` and `client/` reload automatically. The database lives in the `db-data` volume and survives restarts; `docker compose down -v` deletes it. For Paystack, put your keys in `server/.env` (`PAYSTACK_SECRET_KEY`) and `client/.env` (`VITE_PAYSTACK_PUBLIC_KEY`); the API's database and JWT settings come from `docker-compose.yml`.

---

## Setup Instructions

### 1. Clone the repository

```bash
git clone <repo-url>
cd pos-system
```

### 2. Backend setup

```bash
cd server
npm install
cp .env.example .env
```

Edit `.env` and fill in your values:

```env
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/pos_db"
JWT_ACCESS_SECRET="your-256-bit-secret-here"
JWT_REFRESH_SECRET="your-other-256-bit-secret-here"
JWT_ACCESS_EXPIRES_IN="15m"
JWT_REFRESH_EXPIRES_IN="7d"
PORT=3001
NODE_ENV="development"
CORS_ORIGIN="http://localhost:5173"
```

Generate secure secrets:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Database setup

```bash
# Create the database
createdb pos_db

# Apply the committed migrations
npx prisma migrate deploy

# Seed with sample data (50+ products, 10 customers, 20 sample sales)
# Warning: deletes all existing data first; refuses to run with NODE_ENV=production
npx prisma db seed
```

### 4. Frontend setup

```bash
cd ../client
npm install
```

### 5. Start the development servers

In two separate terminals:

```bash
# Terminal 1 — backend
cd server
npm run dev   # starts on http://localhost:3001

# Terminal 2 — frontend
cd client
npm run dev   # starts on http://localhost:5173
```

---

## Deploy to Render (Production)

This repository includes a Render Blueprint in [`render.yaml`](render.yaml). It defines the NexTill web service and its PostgreSQL database. The build command installs client and server dependencies, builds the client, and generates Prisma Client. The start command applies committed database migrations before starting the server. The server's `/api/health` endpoint is also configured as Render's health check.

Render uses these commands:

```bash
# Build command
npm --prefix client install --include=dev && npm --prefix client run build && npm --prefix server install && npm --prefix server run prisma:generate

# Start command
npm --prefix server run db:deploy && npm --prefix server start
```

> **Production plan:** The Blueprint currently sets both resources to the Free plan. Before deploying real store data, change the `plan: free` values in `render.yaml` to paid plans available to your Render workspace. Render Free web services can sleep when idle, and Free Postgres databases expire after 30 days and have no backups. See [Render's free instance limits](https://render.com/docs/free).

### 1. Prepare the repository

1. Push this project to a GitHub or GitLab repository connected to Render.
2. Commit and push the current production code and `render.yaml` to the branch you intend to deploy, usually `main`.
3. If you changed the `plan` values, commit and push that change before continuing.

### 2. Create the Render Blueprint

1. Sign in to the [Render Dashboard](https://dashboard.render.com/).
2. Select **New** → **Blueprint**.
3. Connect the repository that contains this project and select the deployment branch.
4. Confirm the Blueprint path is `render.yaml` at the repository root.
5. Review the resources. Confirm the database and web service use the paid plans you selected, then choose **Deploy Blueprint**.

Render provisions the database and web service from the Blueprint. Its `DATABASE_URL` is connected to the database's internal URL automatically; don't paste a database password into the repository or `render.yaml`. Blueprint setup follows Render's [Blueprint deployment guide](https://render.com/docs/infrastructure-as-code).

### 3. Wait for the first deployment

Open the `nextill` web service in Render and follow its **Events** and **Logs**. The configured build command installs dependencies, builds the frontend, and generates Prisma Client. On startup, the start command runs `prisma migrate deploy` before launching the server. Wait for the deploy to finish successfully before creating the owner account.

If the deploy fails, resolve the first build or migration error in the logs before retrying. Don't run `npm run db:seed` against the production database: the seed script deletes application data and its default accounts are for sample/demo setup.

### 4. Provision the production system owner

Create the first owner using the dedicated bootstrap script and a strong, unique password. The script requires `NEXTILL_OWNER_USERNAME` and `NEXTILL_OWNER_PASSWORD`; it refuses to replace an existing owner.

1. In Render, open the Postgres resource, select **Connect**, and copy its **External Database URL**. Use the external URL only for this one-time command from your computer. Keep it secret and don't commit it.
2. In `server/.env`, set `DATABASE_URL` to that URL. If you already have a local `.env` for a different database, back it up first and restore it after bootstrap. The external URL may need `?sslmode=require` for TLS.
3. From the repository root, run the following in PowerShell. Enter a new username and password when prompted:

   ```powershell
   Set-Location server
   $env:NEXTILL_OWNER_USERNAME = Read-Host "Owner username"
   $securePassword = Read-Host "Strong owner password" -AsSecureString
   $env:NEXTILL_OWNER_PASSWORD = [System.Net.NetworkCredential]::new("", $securePassword).Password
   npm run superadmin:bootstrap
   Remove-Item Env:NEXTILL_OWNER_USERNAME, Env:NEXTILL_OWNER_PASSWORD
   Remove-Variable securePassword
   ```

4. Confirm the command reports `System owner initialized.` Remove or securely store the temporary `server/.env` database URL after the command if it isn't needed for local work.

The bootstrap script hashes the password, creates the `SUPERADMIN`, and assigns the system owner. Do not use the sample `super / sp123@` login for a production deployment.

### 5. Configure the store and staff

1. Open the public service URL shown in Render and sign in with the owner username and password you just created.
2. Set the store name, address, phone, currency, tax, and receipt footer in Settings.
3. Add an `ADMIN` account, then have an administrator add manager and cashier accounts. Use unique passwords for every account.
4. Add the real product catalog and opening stock through the application or your approved import process.

### 6. Check the live deployment

- Open `https://YOUR-SERVICE.onrender.com/api/health` and confirm it returns HTTP 200 with `"status":"ok"`.
- Open `https://YOUR-SERVICE.onrender.com/api/health/ready` and confirm it returns HTTP 200 with `"database":"connected"`.
- Open the service URL without the path and confirm the app loads and you can sign in.

### 7. Optional: monitor and keep the web service warm

In UptimeRobot, create an **HTTP(s)** monitor for `https://YOUR-SERVICE.onrender.com/api/health`. UptimeRobot's Free plan checks every five minutes. This can keep an otherwise idle Free web service from sleeping, but it does not prevent all restarts or provide production availability guarantees. A paid Render web service avoids the Free plan's idle spin-down. See [UptimeRobot monitoring intervals](https://help.uptimerobot.com/en/articles/11360876-what-is-a-monitoring-interval-uptimerobot) and [Render web service limits](https://render.com/docs/free).

### Later deployments

Push changes to the connected branch to trigger a deployment. For an existing installation, follow the [single-store database cutover procedure](docs/SINGLE_STORE_MIGRATION.md) before triggering this release. Review Render's build and migration logs after each deploy. Create a database backup before changes that may affect production data, and use new Prisma migrations for schema changes.

---

## Default Login Credentials (Seed Data)

| Role | Username | Password |
|---|---|---|
| Superadmin (sample only) | `super` | `sp123@` |
| Admin | `admin` | `admin123` |
| Manager | `manager` | `manager123` |
| Cashier | `cashier` | `cashier123` |

These are sample/development credentials only. The seed deletes existing application data and refuses to run in production by default. For production, provision the owner with `npm run superadmin:bootstrap` as described above, then create staff accounts in the app. See [System Administration](docs/SYSTEM_ADMINISTRATION.md).

---

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | — |
| `JWT_ACCESS_SECRET` | Secret for signing access tokens (min 256-bit) | — |
| `JWT_REFRESH_SECRET` | Secret for signing refresh tokens (min 256-bit) | — |
| `JWT_ACCESS_EXPIRES_IN` | Access token TTL | `15m` |
| `JWT_REFRESH_EXPIRES_IN` | Refresh token TTL | `7d` |
| `PORT` | Express server port | `3001` |
| `NODE_ENV` | Environment (`development`/`production`) | `development` |
| `CORS_ORIGIN` | Allowed frontend origin | `http://localhost:5173` |
| `COOKIE_DOMAIN` | Cookie domain for refresh token | `localhost` |

---

## Database Setup Commands

```bash
# Apply all pending migrations
npx prisma migrate deploy

# After editing schema.prisma, create a new migration
# (needs a database user with CREATEDB permission for Prisma's shadow database)
npx prisma migrate dev --name describe_your_change

# Existing database created before migrations were committed (with db push):
# mark the baseline as applied instead of re-creating tables
npx prisma migrate resolve --applied 0_init

# Seed the database with sample data
npx prisma db seed

# Open Prisma Studio (visual DB browser)
npm run db:studio

# Create a timestamped database backup
npm run db:backup
```

---

## Running Tests

GitHub Actions (`.github/workflows/ci.yml`) runs the server tests against a fresh PostgreSQL database, and client lint, tests and build, on every pull request and every push to `main`.

```bash
# Backend tests (requires a running PostgreSQL database configured in .env)
cd server
npm test

# Frontend tests
cd client
npm test
```

---

## Project Structure

```
pos-system/
├── client/                    # React frontend (Vite)
│   └── src/
│       ├── components/        # Button, Input, Modal, Table, Badge, Pagination
│       ├── pages/             # LoginPage, POSPage, ProductsPage, InventoryPage, ...
│       ├── layouts/           # AuthLayout, DashboardLayout
│       ├── hooks/             # useAuth
│       ├── context/           # AuthContext, CartContext
│       ├── services/          # API client (axios) per module
│       └── utils/             # formatCurrency
│
├── server/                    # Node.js/Express backend
│   ├── src/
│   │   ├── routes/            # Auth, Products, Inventory, Sales, Customers, Reports, Users, Settings
│   │   ├── controllers/       # Request handlers
│   │   ├── services/          # Business logic
│   │   ├── middleware/        # authenticate, authorize, validate, errorHandler, logger
│   │   └── utils/             # Prisma client, generateTransactionId, errors
│   └── prisma/
│       ├── schema.prisma      # Database schema
│       ├── migrations/        # Prisma migration files
│       └── seed.js            # Sample data seeder
│
└── docs/
    ├── API.md                 # API endpoint reference
    ├── DATABASE.md            # Schema documentation
    └── SETUP.md               # Detailed setup guide
```

---

## API Overview

Base URL: `http://localhost:3001/api`

All responses follow the format:
```json
{ "success": true, "data": { ... }, "message": "..." }
```

| Module | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/logout`, `POST /auth/refresh`, `GET /auth/me` |
| Products | `GET/POST /products`, `GET/PUT/DELETE /products/:id`, `GET /products/barcode/:code` |
| Categories | `GET/POST /categories` |
| Inventory | `GET /inventory`, `GET /inventory/low-stock`, `POST /inventory/restock`, `POST /inventory/adjust` |
| Sales | `GET/POST /sales`, `GET /sales/:id`, `GET /sales/:id/receipt`, `POST /sales/:id/refund` |
| Customers | `GET/POST /customers`, `GET/PUT /customers/:id`, `GET /customers/:id/purchases` |
| Reports | `GET /reports/sales-summary`, `/reports/sales-by-day`, `/reports/top-products`, `/reports/category-performance`, `/reports/cashier-performance`, `/reports/profit` |
| Users | `GET/POST /users`, `GET/PUT /users/:id`, `POST /users/:id/unlock` |
| Settings | `GET/PUT /settings` |

See [docs/API.md](docs/API.md) for the full reference.

---

## Currency

Default currency: **LKR** — displayed as `LKR 1,234.56`. Configurable via Settings.

---

## License

MIT
