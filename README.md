<p align="center">
  <img src="https://raw.githubusercontent.com/mmilanovic4/forge/main/src/app/icon.svg" width="48" height="48" />
</p>

# Forge

Forge is a minimal Next.js starter written in JavaScript with authentication, optional multi-tenancy,
database access and file storage.

It uses React, Better Auth, Prisma, PostgreSQL, shadcn/ui and Tailwind CSS.

![Forge Dashboard](/docs/dashboard.jpg)

## Features

- Password and passwordless sign-in, passkeys, social sign-in and optional two-factor authentication
- Account settings, session management and app-wide user administration
- Optional organizations with invitations, membership roles and a dashboard for each organization
- Avatar uploads to S3-compatible storage and structured server logs

## Quick Start

Use the Node.js LTS release tested by the [compatibility workflow](.github/workflows/compatibility.yml),
npm and Docker with Compose. See [package.json](package.json) for dependency ranges and
[compose.yml](compose.yml) for service images.

```sh
git clone https://github.com/mmilanovic4/forge.git
cd forge
npm install
docker compose up -d
```

Compose starts PostgreSQL, Mailpit and MinIO. It creates the `uploads` bucket automatically.
In the new clone, run this command to create `.env` with local credentials and a random secret.

```sh
cat > .env <<ENV
DATABASE_URL=postgresql://forge:forge@localhost:5432/forge
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")

SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_FROM=forge@example.com

S3_BUCKET=uploads
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=forge
S3_SECRET_ACCESS_KEY=forgeforge
S3_ENDPOINT=http://localhost:9000
ENV
```

Once PostgreSQL is ready, apply the schema, generate the Prisma client and start Forge.

```sh
npm run db:push
npm run db:generate
npm run dev
```

Register at [localhost:3000](http://localhost:3000) and open the verification email in
[Mailpit](http://localhost:8025). Inspect uploads in the [MinIO console](http://localhost:9001)
using the S3 credentials above. Run `docker compose down` to stop the services and keep the data.

## Configuration

### Environment Variables

Keep local settings in `.env`. Replace the development credentials before deployment.
Set `NEXT_PUBLIC_*` variables before building and rebuild after changing them.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string for the app and Prisma CLI |
| `BETTER_AUTH_URL` | Public base URL of the app, including the scheme |
| `BETTER_AUTH_SECRET` | Random secret of at least 32 characters, shared across instances |

**Email** is enabled when both `SMTP_HOST` and `SMTP_FROM` are set. `SMTP_PORT` defaults to `587`.
Set both `SMTP_USER` and `SMTP_PASS` if the relay requires authentication.
Port `465` uses implicit TLS. On other ports, `SMTP_REQUIRE_TLS` controls whether STARTTLS is mandatory.
It defaults to `true` in production and `false` in development. Disable it only for a trusted relay.

**Logging** defaults to `debug` and `pretty` in development or `info` and `json` in production.
Override `LOG_LEVEL` (`debug`, `info`, `warn` or `error`) and `LOG_FORMAT` (`pretty` or `json`) independently.

### Authentication

| `NEXT_PUBLIC_AUTH_METHOD` | Sign-in method | Email requirements |
| --- | --- | --- |
| Unset (default) | Email and password (at least 8 characters) | SMTP enables password resets and requires email verification |
| `otp` | One-time code by email | Requires SMTP |
| `magic-link` | Sign-in link by email | Requires SMTP |

Both passwordless modes disable password sign-in, including for existing accounts.
Users can add passkeys in any mode. Passkeys require HTTPS except on `localhost`.
When enabled, two-factor authentication challenges only password sign-ins.

**Social sign-in** is optional. Register an OAuth app with each provider you want to use.
Set both credentials and replace `{APP_URL}` with `BETTER_AUTH_URL` in the callback URL.
Use the same base URL for the GitHub homepage and Google authorized JavaScript origin.

| Provider | Credentials | Callback URL |
| --- | --- | --- |
| [Discord](https://discord.com/developers/applications) | `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` | `{APP_URL}/api/auth/callback/discord` |
| [GitHub](https://github.com/settings/developers) | `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` | `{APP_URL}/api/auth/callback/github` |
| [Google](https://console.cloud.google.com/) | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | `{APP_URL}/api/auth/callback/google` |

New users must register first. Signing in does not create an account or link providers automatically.

### Organizations & Roles

Set `NEXT_PUBLIC_ORGANIZATIONS=true` to enable organizations (off by default).
Users can create, join and switch between organizations. Dashboard statistics and member lists
reflect the active organization. Invitations use SMTP or a shareable link.
They show up in the app only for users with a verified email.

Application and organization roles are independent. Every organization needs an owner,
and the app needs at least one admin.

| Application roles | Organization roles |
| --- | --- |
| `user` — regular account | `member` — workspace access |
| `admin` — application-wide user administration | `admin` — member and invitation management |
| | `owner` — organization ownership and administration |

### File Storage

To enable avatar uploads, set `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.
Set `S3_ENDPOINT` for a custom service such as MinIO or Cloudflare R2. Omit it for AWS S3.
Keep the bucket private. Forge checks access before serving files.

## Development

- `npm run dev` starts the development server. `npm run clean` removes the `.next` directory.
- `npm run db:push` applies schema changes without migrations. Run `npm run db:generate` afterward.
- `npm run db:studio` opens Prisma Studio.
- `npm run lint` checks the code. `npm run fix` applies ESLint fixes and `npm run format` formats `src/`.
- `npm run build` creates a production build. `npm start` serves it.

## Security

- Deploy over HTTPS. Production HSTS includes subdomains. The Content Security Policy blocks external resources by default.
- Production auth rate limits use client IPs and share counters through PostgreSQL. Behind multiple proxies, set `TRUSTED_PROXIES` to a comma-separated list of trusted proxy IPs or CIDR ranges.
- Password resets revoke existing sessions. Account deletion requires email confirmation with SMTP. Without SMTP, Forge checks the password or requires a recent session for accounts without one.

## Roadmap

- Fine-grained authorization for data and file storage
- REST API with API key authentication
- Per-organization billing and subscriptions

## License

[MIT](LICENSE)
