# MataInk — online comic library (coursework, KPI Kyiv, IP-41)

Web application "Онлайн-бібліотека коміксів". Readers browse and read comics, buy paid episodes with an
internal currency (coins), authors publish content, moderators review it before publication.
The Technical Specification (ТЗ) is the source of truth. If code and ТЗ disagree, ask; do not silently pick one.
Deadline for a working application: 30.11.2026. Prefer the simplest implementation that satisfies the ТЗ.

## Language rules
- Code, identifiers, comments, commit messages, API fields: English.
- All user-facing UI text and validation messages: Ukrainian. Genre names come from the platform handbook (Ukrainian).
- Use the term «режим читання» for the reader view; «вебзастосунок» (no hyphen) in any Ukrainian text.

## Stack (do not swap without asking)
- TypeScript 6+ everywhere, `strict` on. Node.js 22 LTS, npm workspaces (no pnpm/yarn).
- `client/`: React SPA built with Vite, React Router. Data fetching through `client/src/api/` only.
- `server/`: Express REST API (JSON over HTTPS), `pg` (node-postgres) with parameterized SQL — no ORM,
  `zod` validation, `bcrypt`, `jsonwebtoken`, AWS SDK v3 (S3 client + request presigner), `nodemailer`,
  `helmet`, `express-rate-limit`.
- `shared/`: types, DTOs, status/role enums, Zod schemas used by both sides. Keep it dependency-light.
- PostgreSQL 18+. Schema is created only by SQL scripts in `db/init/` (run on first container start).
  Full-text search: built-in English config + Hunspell dictionary for Ukrainian (installed in `db/Dockerfile`).
- Object storage: S3-compatible (SeaweedFS locally; MinIO was dropped because it no longer publishes images). The DB stores
  object keys only, never image bytes. The S3 client (`server/src/integrations/storage`) is configured only by `S3_ENDPOINT`,
  `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`; no vendor-specific APIs in the app.
- Mail: SMTP (Mailpit locally). Payments: sandbox/mock gateway behind `server/src/integrations/payment`.
- Docker Compose runs: client (nginx), server, db, storage (SeaweedFS), mail (Mailpit), pgadmin.
- Tests: Vitest (+ Supertest for the API). API docs: OpenAPI in `docs/api/openapi.yaml`, served by Swagger UI.

## Repository layout
```
client/   React SPA (src/api, app, pages, features, components, styles)
server/   Express API (src/controllers, services, repositories, integrations, middleware,
          validation, db, jobs, config) + tests/
shared/   shared types and Zod schemas
db/       Dockerfile (postgres + hunspell) and init/ SQL scripts (schema, genres, moderator, dev seed)
docs/     requirements.md (ТЗ), data-model.md (18 tables, ER), screens/ (figures 4.1–4.18), api/openapi.yaml
scripts/  helper scripts
```
Read `docs/requirements.md`, `docs/data-model.md` and the matching image in `docs/screens/` before building a feature.
If a doc is missing, say so and ask instead of guessing.

## Architecture rules (server)
- Layers: controller → service → repository. Controllers parse/validate input (Zod) and call services;
  services hold business rules and transactions; repositories contain ALL SQL. No SQL outside repositories.
- Controllers: Auth, User, Catalog, Reader, Author, Finance, Moderation.
  Services: Security, Catalog, Reader, Storage, Transaction, Moderation, Notification.
  Repositories: User, Comic, Finance. Keep these names; they match the architecture diagrams in the explanatory note.
- External systems (S3, SMTP, payment gateway) are reached only via `integrations/` clients used by services.
- Every endpoint checks role and ownership on the server. Never trust the client for price, role or ownership.
- Errors: typed application errors mapped to HTTP codes in one error middleware. No stack traces to clients.
- Logs must never contain passwords, tokens or card data.

## Domain rules that must not be broken
Roles
- Guest; Reader (`users.role = reader`); Author = a reader that has a row in `author_profile` (keeps reader abilities);
  Moderator (`users.role = moderator`, created by SQL init script only).
- Role is assigned by the system, never chosen by the user. A moderator cannot buy, top up, rate, or become an author.
  An account cannot be both author and moderator. "Become author" is instant, needs no approval, cannot be undone.

Auth
- Passwords: bcrypt. JWT access token 15 min, refresh token 7 days (`refresh_token` table). Rate-limit login/register.
- Login errors never say which field is wrong. 5 failed attempts lock the account for 15 minutes.
- E-mail unique case-insensitively. Nickname unique, 3–30 chars.

Content and moderation
- Episode statuses: draft, on_moderation, approved, published, returned, rejected. A rejected episode cannot be resubmitted.
- A project (comic) is `draft` until its first episode is approved, then `published` and visible in the catalog.
  Project metadata is moderated together with the first episode.
- Editing published content (cover, episode preview, title, annotation, genres, images) creates a `revision`
  (+ `revision_genre`, `revision_page`). Readers keep seeing the previous version until approval; on return/reject the change
  is not applied. At most one `on_moderation` revision per item. Price changes apply immediately and are not moderated.
- Moderator verdict: approve / reject / return. Comment is mandatory for reject and return. Every verdict writes an immutable
  `moderation_audit` row. Moderation queue is ordered oldest first.
- Deleting an episode that anyone has purchased only hides it (`is_hidden`); buyers keep access. Full delete only with no purchases.
- Optional publish date: episode becomes visible not before that date and not before approval.

Input limits (validate on client AND server)
- Title ≤ 100 chars, project annotation ≤ 2000. Title/annotation allow only Ukrainian and English letters, digits, spaces,
  punctuation; emoji and other symbols are rejected. Language correctness is checked by the moderator, not by code.
- 1–3 genres per project, from the handbook: Бойовик, Супергерої, Фентезі, Пригоди, Нуар, Містика, Наукова фантастика, Романтика.
- Archives CBR/CBZ: ≤ 200 pages, ≤ 200 MB, ≤ 1 GB unpacked, page width ≤ 2400 px, no nested archives or executables.
  Loose images JPG/PNG/WebP: ≤ 10 MB each, ≤ 200 per episode. Cover/preview ≤ 5 MB, avatar ≤ 2 MB.
  File type is verified by content (magic bytes), not by extension.

Money
- Currency is integer coins. Top-up only through fixed packages defined on the server; the client sends a package id, never an amount.
- Episode price: integer 1–100 coins or free. Buying an episode = ONE database transaction (debit + grant access) with
  protection against double charge (idempotency). A payment is credited at most once; gateway webhook signature is verified.
  No refunds. Moderator can block new purchases for a comic; already purchased access stays; the action is audited.
- Authors see an accounting balance of earned coins; payouts are not implemented.

Reading and catalog
- Paid episode images are served only to owners, via S3 presigned URLs valid ≤ 15 min. Free episodes are readable by guests.
- Search: by title, author names, annotation (uk + en); one genre filter; 20 results per page; sort by relevance, newest, popularity (views).
- View counter: at most once per 24 h per user (per session for guests). Rating: integer 1–5, one per reader, changeable.
  Like: toggle, one per reader. Reading progress (scroll position) saved at least every 5 s and on page close.
- Notifications (in-app + e-mail): moderation verdict with comment, new episode of a library comic, payment result.
- Targets: page transition ≤ 1 s, first episode image ≤ 1.5 s at 10 Mbit/s. Use lazy loading for images.

## Open decisions — ask the user before implementing, do not guess
1. Image delivery: serve originals as uploaded (ТЗ wording) or generate resized variants (needed for the performance target).
2. Background jobs (archive unpacking, scheduled publication, e-mail sending, "new episode" notifications): pg-boss on PostgreSQL vs in-process.
3. Upload path: multipart through the API vs direct-to-S3 with presigned PUT plus server-side validation afterwards.

## Working agreements
- Work in vertical slices (SQL → repository → service → controller → API client → page), one feature at a time, small commits
  with clear messages (`feat:`, `fix:`, `chore:`). Do not start the next slice until the current one runs end to end.
- Do not add features, libraries or tables that are not in the ТЗ/data model without asking. Do not rewrite `db/init` files that were
  already applied without telling the user how to recreate the database.
- Secrets live in `.env` (never committed); keep `.env.example` current.
- Before saying a task is done: `npm run typecheck`, `npm run lint`, `npm test` pass, and the feature was exercised manually
  or by a test. Say what was NOT verified.
- No `any`, no `// @ts-ignore`, no string-built SQL, no business logic in React components (put it in `features/` hooks/services).

## Commands (create these npm scripts as the project grows)
- `npm install` — install all workspaces
- `npm run dev -w client` — Vite dev server (http://localhost:5173, proxies `/api` to the server)
- `npm run dev -w server` — API with watch mode (http://localhost:3000)
- `docker compose up -d db storage mail` — local infrastructure
- `docker compose up --build` — full stack
- `npm run typecheck | lint | test` — checks (run from the repo root)
- `npm run test:storage` — S3 integration tests (needs `docker compose up -d --wait storage`)
