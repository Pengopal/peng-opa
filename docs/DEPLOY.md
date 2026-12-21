# Deploying to Vercel

PengOPA runs on Vercel as one project with two services, set up in [`vercel.json`](../vercel.json), and a
[Neon](https://neon.tech) Postgres database.

| Service | What it is | Public paths |
|---|---|---|
| `server` | A container ([`Dockerfile`](../Dockerfile)): the NestJS API with the bundled Open Policy Agent beside it | `/api/*`, `/v1/*`, `/ingest/*`, `/health` |
| `web` | The web app, built by Vite and served as static files | Everything else |

There are no service bindings: the browser calls the API on the same domain, and neither service calls the other. OPA
stays inside the `server` container because it holds policies in memory; as a service of its own, a publish would
reach only one of its copies.

Vercel's services and container runtime are both in beta. Docker is only used by Vercel's build; local development
runs without it.

## 1. Create the database

1. In Neon, create a project in the same region as the Vercel functions. Vercel's default is `iad1` (Washington, D.C.),
   which is Neon's **AWS US East 1**.
2. Copy both connection strings from **Connect**:
   - **pooled** (host contains `-pooler`): used by the running app, because Vercel may run several copies at once
   - **direct** (no `-pooler`): used by migrations only

## 2. Create the Vercel project

1. Import `Pengopal/peng-opa` in Vercel, or run `vercel link` in a checkout. Keep the root directory at the repository
   root, so `vercel.json` is found.
2. In **Settings → Environment Variables**, add these for **Production**:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon's **pooled** connection string, with `?sslmode=require` |
| `APP_URL` | `https://opa.pengopal.com` |
| `BETTER_AUTH_SECRET` | A new random string of 32+ characters (for example `openssl rand -base64 48`) |
| `OPA_TOKEN` | Another new random string |
| `RATE_LIMIT_RPS` | Optional, default 50 (per running copy, see below) |
| `DEMO_PUBLIC` | Optional: `true` for the shared read-only demo on the sign-in page |
| `RESEND_API_KEY`, `MAIL_FROM` | Optional: send invite emails through Resend (see below) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional: "Continue with Google" |
| `TENANTRY_ISSUER`, `TENANTRY_CLIENT_ID`, `TENANTRY_CLIENT_SECRET` | Optional: "Sign in with Tenantry" (see below) |
| `POSTHOG_KEY` | Optional: product analytics, the PostHog project key `phc_…` (EU cloud; see the README) |

Do not set `PORT` (the image listens on 80, where Vercel sends requests) or `OPA_URL` (the bundled OPA is used). Never
reuse the secrets from your local `.env`.

## 3. Connect GitHub Actions

Every merge to `main` is deployed by the `deploy` job in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml),
after the `test` and `web-e2e` jobs pass. It applies pending migrations, deploys that commit, and waits for `/health`.
Vercel's own Git deployments are off (`git.deploymentEnabled` in `vercel.json`), so nothing deploys untested or twice.

One-time setup:

1. **Vercel: create a token** in **Account Settings → Tokens**, limited to the team that owns the project.
2. **Vercel: note the ids.** The project id is in the project's **Settings → General**, the team id in the team's
   **Settings → General**. After `vercel link`, both are also in `.vercel/project.json`.
3. **GitHub:** in **Settings → Environments → production**, add:

   | Kind | Name | Value |
   |---|---|---|
   | Secret | `VERCEL_TOKEN` | the token from step 1 |
   | Secret | `DIRECT_DATABASE_URL` | Neon's **direct** connection string |
   | Variable | `VERCEL_ORG_ID` | the team id (`team_…`) |
   | Variable | `VERCEL_PROJECT_ID` | the project id (`prj_…`) |
   | Variable | `APP_URL` | `https://opa.pengopal.com` (optional: the job then waits for `/health` to report db and OPA ok) |

4. Delete the old `RAILWAY_TOKEN` secret and `RAILWAY_SERVICE` variable.

Migrations run before the new version is live, so the old version briefly runs against the new schema. Keep them
additive: add a column in one deploy, and drop what it replaces in a later one.

To deploy again by hand, re-run the `deploy` job from the Actions tab.

## 4. Point opa.pengopal.com at it

1. In the Vercel project, open **Settings → Domains** and add `opa.pengopal.com`.
2. At the DNS provider for `pengopal.com`, replace the `opa` record that points at Railway with the record Vercel shows.
   On Cloudflare, set it to **DNS only** (grey cloud) so Vercel can issue the certificate.
3. When Vercel shows the domain as valid, `https://opa.pengopal.com/health` should return
   `{"app":"ok","db":"ok","opa":"ok"}`.

Before opening sign-up to the public, set up email and turn on verification: see [Known issues](known-issues.md).

## How it behaves on Vercel

- **Quiet periods.** Vercel stops a copy of the server after 5 minutes without requests. The next request waits while a
  new one starts. The web app itself is static, so its pages always load straight away.
- **Several copies.** Under load Vercel runs more than one copy, each with its own OPA. Before a decision, a copy checks
  the live version in the database and loads it if it has moved on, so a publish takes effect everywhere at once.
- **Rate limits** are counted in each copy, so with several copies a workspace can go over `RATE_LIMIT_RPS`.
- **Audit log.** Decisions are written up to a second after the reply, and when a copy is told to stop. In a quiet period
  an entry can show up late; a copy that is killed without warning loses what it had not written yet.
- **Simulated demo traffic** runs inside one copy and ends early if that copy stops.

## Keeping Neon usage low

Neon bills for the time its compute is awake, and it goes to sleep after about 5 minutes without queries. The app is
built to let it:

- The server has no timer that queries the database.
- Open browser tabs stop refreshing after 5 minutes without activity.
- A demo workspace has about 300 decisions, and simulated traffic sends one request every 3 seconds.

An uptime monitor on `/health` queries the database each time, so it keeps both Neon and a copy of the server awake.
Point monitors at `/` instead, or check rarely.

## Invite emails with Resend

1. Sign in at [resend.com](https://resend.com) and open **Domains → Add Domain**. Use `pengopal.com` (or a
   subdomain such as `mail.pengopal.com`).
2. Add the DNS records Resend shows (an MX and TXT record for SPF, and a TXT record for DKIM) at the DNS provider for
   `pengopal.com`, then click **Verify**. Wait until the domain shows **Verified**.
3. Open **API Keys → Create API Key**, with **Sending access** restricted to that domain. Copy the key (`re_…`); it
   is shown once.
4. In Vercel, set `RESEND_API_KEY` to the key and `MAIL_FROM` to a sender on the verified domain, for example
   `peng-opa <no-reply@pengopal.com>`. The app refuses to start with a key but no `MAIL_FROM`.
5. After the redeploy, invite someone from **Settings → Members**. The dialog says the email was sent; if Resend
   rejects it, the server log shows why and the invite link can still be copied.

## Google sign-in

1. In the [Google Cloud console](https://console.cloud.google.com), create or pick a project, then open **APIs &
   Services → OAuth consent screen**. Choose **External**, fill in the app name (peng-opa), support email and the
   authorised domain `pengopal.com`, and keep the default scopes (email, profile, openid). Publish it to
   **In production** so anyone can sign in, not only test users.
2. Open **Credentials → Create credentials → OAuth client ID**, type **Web application**:

   | Field | Value |
   |---|---|
   | Authorised JavaScript origins | `https://opa.pengopal.com` |
   | Authorised redirect URIs | `https://opa.pengopal.com/api/auth/callback/google` |

   For local development, also add `http://localhost:5180` and `http://localhost:5180/api/auth/callback/google`.
3. Copy the client ID and secret into Vercel as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. After the redeploy,
   the sign-in page shows **Continue with Google**.

## Sign in with Tenantry

Tenantry's platform realm has a `pengopa` client for `https://opa.pengopal.com` (Tenantry ADR-0032). Its secret is
`PENGOPA_CLIENT_SECRET` in the Tenantry VM's `/opt/tenantry/.env`. Set in Vercel:

| Variable | Value |
|---|---|
| `TENANTRY_ISSUER` | `https://auth.tenantry.pengopal.com/realms/platform` |
| `TENANTRY_CLIENT_ID` | `pengopa` |
| `TENANTRY_CLIENT_SECRET` | the same value as Tenantry's `PENGOPA_CLIENT_SECRET` |

After the redeploy, sign-in and sign-up show **Sign in with Tenantry**. Keycloak calls
`https://opa.pengopal.com/api/tenantry/backchannel-logout` when someone signs out of Tenantry, so that path must stay
reachable from the internet. To have the Pengopal workspace's people land in an existing PengOPA workspace, run
`pnpm --filter server tenantry:link <workspace-slug> pengopal` once from a built checkout, with `DATABASE_URL` set to
Neon's direct connection string.

## Troubleshooting

| Symptom | Fix |
|---|---|
| The deploy job says a setting is empty | Add it to the `production` environment (section 3) |
| Build fails at `pnpm install` downloading OPA | GitHub was unreachable from the build; re-run the job |
| Every API call fails right after a deploy | Open the `server` runtime logs: a missing variable is reported as `Missing required env var …` |
| Sign-in fails or loops on the custom domain | `APP_URL` must be exactly `https://opa.pengopal.com` (no trailing slash), and you must open the app on that address |
| `/health` shows `"opa":"down"` | OPA is restarting; it retries with backoff. If it stays down, check the logs for the OPA exit reason |
