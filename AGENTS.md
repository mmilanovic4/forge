# Forge

Next.js boilerplate with authentication, a database and a component library: Better Auth (password, OTP, magic link, passkeys, social sign-in, two-factor), organizations and roles, Prisma 7 on PostgreSQL, S3-compatible file storage, shadcn/ui. Plain JavaScript, no TypeScript apart from `prisma.config.ts`.

README.md is the reference for setup, environment variables, auth methods, organizations, roles, security, storage and logging. Read the section for the area you are changing, and update it when behavior changes.

## Commands

- `docker compose up -d`: PostgreSQL, Mailpit (mail UI on http://localhost:8025) and MinIO
- `npm run db:push`: apply `prisma/schema.prisma` to the database (there are no migration files)
- `npm run db:generate`: regenerate the Prisma client into `src/generated/prisma` (gitignored)
- `npm run dev`: http://localhost:3000
- `npm run lint` / `npm run fix`: ESLint, import order included (simple-import-sort)
- `npm run format`: Prettier over `src/`
- `npm run build`

Variants are switched by environment variables: `NEXT_PUBLIC_AUTH_METHOD=otp` or `magic-link` (unset means password) and `NEXT_PUBLIC_ORGANIZATIONS=true` (off by default).

## Layout

- `src/app/(auth)/`: login, register, password reset, email verification, 2FA, invitations
- `src/app/(protected)/`: the signed-in area. Its `layout.js` redirects visitors without a session, but that is UX, not access control (see Security).
- `src/app/actions/`: Server Actions. `src/app/api/`: route handlers (auth, avatar, files)
- `src/proxy.js`: keeps signed-in users away from the auth routes (Next.js 16 proxy, formerly middleware)
- `src/lib/`: auth, db, session, organizations, storage, email, logger, app config
- `src/components/ui/`: shadcn/ui components, added with `npx shadcn@latest add <name>`
- `src/hooks/`: client hooks (`use-action`, `use-form`, …)

## Conventions

- Components are `.jsx`, everything else is `.js`. Import through the `@/` alias.
- Modules that must never reach the client start with `import "server-only"`.
- Server code logs through `logger` from `src/lib/logger.js`, with errors under `err`. Production builds strip `console.log` and `console.debug`.
- The Content-Security-Policy in `next.config.mjs` allows nothing from other origins. A new external script, image, font, stylesheet, fetch or frame needs a matching CSP change, so prefer serving it from the app.
- Server Action bodies are capped at 5.1 MB, a 5 MB file and the form data around it (`serverActions.bodySizeLimit`).

## Dependencies

- `package-lock.json` is never committed (gitignored), not even to work around a broken release. Every fresh install (a new clone, a new machine, an app started from Forge) gets the latest versions the ranges in `package.json` allow.
- The local `package-lock.json` keeps the local tree where it was, so a new release can break a fresh install before it breaks anything here. `npm outdated` lists the direct dependencies a fresh install would get newer versions of (the "Wanted" column).
- `.github/workflows/compatibility.yml` runs a fresh install, Prisma generate, lint, Prettier check and build every Monday and on demand. It is the only CI. When it fails, a new release broke something: find it in the "List resolved versions" step and pin it.
- When a new release breaks something, pin the last working version in `package.json` (`overrides` for a transitive dependency). The commit that pins it says why, and the pin goes once upstream is fixed.
- Ask before adding a dependency or changing a declared version or range.

## Security

Forge is a boilerplate: a hole here gets copied into every app built from it.

- Every protected page, data access function, Server Action and route handler checks its own caller, with `requireSession()` / `requireAdmin()` from `src/lib/session.js` or a Better Auth call (`auth.api.*` with the request headers) that checks the session itself. Neither `(protected)/layout.js` nor `src/proxy.js` is access control: layouts don't re-run on client-side navigation, and Server Actions and route handlers can be called directly. The `(auth)` pages and `/api/auth/*` are public on purpose and stay that way.
- Organization and member changes go through Better Auth, which checks membership and role. `src/lib/organization/permissions.js` only mirrors those rules for the UI. Never trust a user or organization ID sent by the client.
- Validate untrusted input on the server (type, size, format), signed-in users' input included. Don't trust what the browser claims: `src/lib/upload.js` checks a file's bytes, not `file.type`. Reject with a `UserError`.
- Anything outside the caller's reach answers 404, not 403 (see `requireAdmin`, `canReadFile`).
- Errors reach the client only through `publicMessage()` from `src/lib/errors.js`, which passes `UserError` messages through and replaces the rest. No secrets, tokens or session data in logs or responses.
- Never weaken CSP, cookie settings, rate limiting or two-factor to make something work: ask first.

## Database

- Database commands run against the local Docker database only.
- Ask before anything that deletes data: `prisma db push --force-reset` or `--accept-data-loss`, `prisma migrate reset`, `docker compose down -v`.

## Before you say "done"

- There is no test suite: `npm run lint`, `npx prettier --check src` and `npm run build` must pass.
- Check the change in a browser, with every auth method and organizations setting it touches. Emails (OTP codes, magic links, invitations) land in Mailpit.
- Say which flows you checked in the browser and which you could not.
- Test accounts are listed in `.claude/test-users.local.md` (local only). Never print their passwords.

## Git

- Features and fixes go on a `feature/<topic>` or `hotfix/<topic>` branch and reach `main` through a pull request. Package updates (`chore: update outdated packages`) go straight to `main`.
- Commit messages are one conventional line (`fix: …`, `feat: …`, `chore: …`, `docs: …`) that says what changes for the user: no body, no `Co-Authored-By` trailer.
- Commit, push, merge, tag or release only when asked.
- Don't discard or overwrite uncommitted changes you didn't make.
- `.claude/` stays out of git.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
