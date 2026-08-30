# Production image for the OVHcloud VPS deploy. See LAUNCH.md's "Deploying to
# the OVHcloud VPS" section for the full runbook this file is one piece of.
#
# Three stages, the standard shape for a Next.js "standalone" build:
#   deps     installs exactly what `npm ci` resolves, cached separately so an
#            edit to application code never re-runs `npm install`.
#   builder  runs `next build`, which (with `output: "standalone"` set in
#            next.config.ts) produces `.next/standalone` — a pruned server
#            plus only the node_modules it actually traced a dependency on.
#   runner   the image that actually ships. Alpine, non-root, and nothing in
#            it but the traced server, `public/`, and `.next/static`, which
#            standalone output deliberately omits because it expects a
#            reverse proxy or the server's own static handler to serve them.
#
# What this image does NOT do, on purpose: run migrations, and hold uploaded
# teacher documents. Migrations are a deploy STEP (`docker compose run --rm
# app npm run db:migrate`, in LAUNCH.md), never something a container runs on
# every boot, because a crash-looping container must never repeatedly attempt
# a half-applied migration. Uploaded documents live under `/app/var`, which is
# a named volume in docker-compose.yml precisely so this image stays
# stateless and disposable: rebuilding or restarting the app must never be
# the thing that loses a teacher's identity document.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# next.config.ts reads no secrets at build time; every env key this app
# actually uses is read at request time (see src/lib/*/configured() guards),
# so the image needs no build-time ARG/ENV plumbing for API keys at all.
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# A dedicated, unprivileged user. The standalone server needs no special
# capability, and running it as root inside the container is a needless
# widening of what a compromised dependency could do.
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /app/var/uploads /app/var/public-uploads \
  && chown -R nextjs:nodejs /app

# The traced server and its pruned node_modules.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# Standalone output does not include these; the server expects them beside it.
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
