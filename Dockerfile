# The "server" service on Vercel (vercel.json), or any container host. Local development does not use Docker: see docs/SETUP.md.
# One container runs the NestJS API and supervises the bundled OPA binary. The web app is a separate, static service.
FROM node:22-bookworm-slim

# openssl and certificates for Prisma and HTTPS downloads.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN corepack enable

# The whole repo is copied before installing: the root postinstall downloads OPA (scripts/fetch-opa.mjs) and the
# server's postinstall generates the Prisma client, and both need their source files.
COPY . .
RUN pnpm install --frozen-lockfile --filter server... \
  && pnpm --filter server build

# Vercel sends requests to port 80 unless the project sets PORT.
ENV NODE_ENV=production PORT=80
EXPOSE 80

# Node runs directly, not through pnpm, so it gets SIGTERM and can write out queued decisions before it stops.
# Migrations are not applied here: the deploy job does it once (.github/workflows/ci.yml).
CMD ["node", "apps/server/dist/main.js"]
