# Dinovo — Restaurant Host Stand

A host-stand and reservation management tool for restaurants, each with its own
private data: floor plan, live table status, the reservation book (list and a
tables-by-time grid), a walk-in waitlist, a guestbook, shift/pacing and
turn-time configuration, table combinations and blocks, and a reporting dashboard.
Guests can book and cancel online through a page each restaurant can turn on.
There are no payments, no ordering and no emails or texts yet — see
[NOTES.md](./NOTES.md) for what's stubbed and out of scope.

## Tech stack

- **Client**: React + TypeScript + Vite + Tailwind CSS v4 + React Router + TanStack Query + dnd-kit
- **Server**: Node.js + Express 5 + TypeScript
- **Database**: PostgreSQL + Prisma ORM
- **Auth**: JWT + bcrypt, role-based access control (Admin / Manager / Host)
- **Realtime**: Socket.io (live table status + waitlist updates across screens; connections require the same JWT as the API)
- **Tests**: Vitest + Supertest against a dedicated Postgres test database

## Prerequisites

- Node.js 22.12+
- PostgreSQL 14+ running locally (or reachable via `DATABASE_URL`)

## Setup

### 1. Database

Create a database and a user for it (adjust names/password as you like):

```bash
sudo -u postgres psql -c "CREATE USER dinovo WITH PASSWORD 'dinovo_dev_pw' CREATEDB;"
sudo -u postgres psql -c "CREATE DATABASE dinovo OWNER dinovo;"
```

### 2. Server

```bash
cd server
npm install
cp .env.example .env        # edit DATABASE_URL/JWT_SECRET if yours differ
npx prisma migrate dev      # creates tables
npm run seed                # floor plan, guests, shifts, a day of reservations
npm run dev                 # http://localhost:4000
```

### 3. Client

In a second terminal:

```bash
cd client
npm install
cp .env.example .env        # VITE_API_URL, defaults to http://localhost:4000/api
npm run dev                 # http://localhost:5173
```

Open http://localhost:5173 and log in with one of the seeded accounts (all
password `password123`, for local development only; a deploy replaces it, see
[Deploying to Render](#deploying-to-render)):

| Email                  | Role    |
|------------------------|---------|
| `admin@dinovo.test`    | Admin   |
| `manager@dinovo.test`  | Manager |
| `host@dinovo.test`     | Host    |

### Restaurants

One deployment serves many restaurants. Every record belongs to one of them, and staff only ever see
their own restaurant's. The account that set the deployment up (`admin@dinovo.test` in the seed) also
gets a **Restaurants** page in the menu for adding new ones, each with its first admin. A new
restaurant starts empty: its admin adds tables, shifts and staff. That page never shows a
restaurant's guests or bookings.

Routes must query through `req.db`, which limits every query to the signed-in user's restaurant, and
broadcast through `emitTo`. An id that arrives in a request and gets stored has to be looked up
through `req.db` first. See `server/src/lib/tenant.ts` and `server/test/isolation.test.ts`.

### Online booking

Off until a manager turns it on under Settings → Online booking and picks a page
address. Guests then book at `/book/<address>` without signing in, and get a private
`/booking/<token>` link to see or cancel it. Open staff screens show an alert each time.

### Timezone

Every "which day / which shift is this reservation on" calculation on the server uses the
restaurant's own timezone, set on its **Settings** page. `RESTAURANT_TIMEZONE` only sets the zone of
the sample restaurant, and of the restaurant created when an older single-restaurant database is
upgraded. The client shows times in the device's own zone, so host-stand devices should be set to the
restaurant's zone; the app shows a red banner on any device where they disagree.

### Tests

The server has an automated suite (unit tests for the date, turn-time,
wait-quote and status-transition logic, plus API integration tests). It needs a
**separate** database, because every test truncates all tables:

```bash
sudo -u postgres psql -c "CREATE DATABASE dinovo_test OWNER dinovo;"
cd server
npm test                    # migrates dinovo_test, then runs the suite
npm run typecheck           # typechecks src/ and test/
```

Point it elsewhere with `TEST_DATABASE_URL`; it refuses to run against a
database whose name doesn't contain "test".

## Project structure

```
server/
  prisma/schema.prisma   Postgres schema
  prisma/seedData.ts     Shared seed data (floor plan, guests, shifts, reservations)
  prisma/seed.ts         Local dev: always wipes and reseeds
  prisma/seedIfEmpty.ts  Production deploy: seeds only if the database is empty
  src/routes/            One file per resource (auth, users, tables, guests, ...)
  src/lib/               Shared helpers (jwt, socket.io, pacing/report math)
  src/middleware/        authenticate / authorize (RBAC)
  test/                  Vitest suite (unit + API integration)

client/
  src/pages/             One page component per route
  src/components/        Grouped by feature (floorplan/, reservations/, ...)
  src/lib/               API client, socket client, auth context, shared types
```

## Useful scripts

| Location | Command | What it does |
|---|---|---|
| `server/` | `npm run dev` | Start the API with hot reload |
| `server/` | `npm run seed` | Reset and reseed the database |
| `server/` | `npm run seed:week` | Add a week of test reservations on top of the seed |
| `server/` | `npm test` | Run the test suite against `dinovo_test` |
| `server/` | `npx prisma studio` | Browse the database visually |
| `server/` | `npx prisma migrate dev` | Apply schema changes |
| `client/` | `npm run dev` | Start the Vite dev server |
| `client/` | `npm run build` | Typecheck + production build |

## Roles

- **Admin** — everything in their restaurant, plus user management (create/deactivate Manager and Host accounts)
- **Manager** — everything except user management: floor plan, table combinations, shifts/pacing/turn times, restaurant settings and closed days, merging and deleting guests, reports
- **Host** — reservation book (including the grid and table blocks), table status, waitlist, guestbook — no floor plan editing, combinations, or shift/pacing/turn-time config

## Tablet use

This is built for hosts working from an iPad at the stand. It's been tested at
iPad portrait (768×1024) and landscape (1024×768) widths — the floor plan
canvas scales down to fit rather than requiring horizontal scrolling.

## Deploying to Render

A [`render.yaml`](./render.yaml) blueprint at the repo root deploys the whole
app: a Postgres database, the API as a Node web service, and the client as a
static site.

1. Push this repo to GitHub (already done if you're reading this from the repo).
2. In the [Render dashboard](https://dashboard.render.com), click **New → Blueprint**
   and point it at this repo/branch. Render reads `render.yaml` and shows you
   the three resources it's about to create.
3. Approve it. Render provisions the database, then builds and deploys both
   services. First deploy takes a few minutes — the API applies migrations
   and seeds the database automatically (only if it's empty; a redeploy never
   wipes existing data).
4. Once both services show "Live," open the client service's URL and sign in as
   `admin@dinovo.test`. The password is the `ADMIN_PASSWORD` value on the server
   service's **Environment** page. Change it in the app (menu → **Change password**).
5. On the **Users** page, create accounts for your staff, and either reset or
   deactivate the seeded manager and host accounts.

Every deploy checks for accounts still using the public `password123` and
replaces it, signing those accounts out. If `ADMIN_PASSWORD` isn't set, the
deploy generates an admin password and prints it once in the server service's
deploy log.

No credentials or secrets need to be shared with anyone to do this — `JWT_SECRET`
is auto-generated by Render, and `DATABASE_URL` is wired automatically from the
blueprint's database resource.

**Two things to know about the free tier**: a free web service spins down
after 15 minutes of inactivity (the first request after that takes ~30-60s to
wake it back up), and a free Postgres database expires after 30 days
and is deleted, with no backups, 14 days later. Upgrade the database before
putting real guest data in it.

**If you rename a service** when creating the blueprint (Render may append a
suffix if `dinovo-server`/`dinovo-client` are taken), update the
`CLIENT_ORIGIN` env var on the server service and `VITE_API_URL` on the client
service to match the actual assigned `*.onrender.com` hostnames, then
redeploy both.
