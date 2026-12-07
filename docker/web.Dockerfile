# The web app, built once and run anywhere there is Docker: the laptop today, a Hetzner
# server tomorrow. The image carries no secrets; runtime settings come from the env file
# the compose file points at, and only the four NEXT_PUBLIC_* values below are baked in,
# because Next inlines those into the browser bundle at build time.

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# The lockfile mixes registry hosts, and a stalled tarball has failed this layer
# twice on the Arvan route. `build-image.sh` passes the laptop's populated npm cache
# as a named context; seed the persistent layer cache once and install offline.
# Other builders that do not pass `npmcache` get an empty context and fall back to
# the registry with retries.
RUN --mount=type=bind,from=npmcache,target=/npm-cache,ro \
    --mount=type=cache,target=/root/.npm \
    if [ -d /npm-cache/_cacache ]; then cp -a /npm-cache/. /root/.npm/; fi \
    && npm config set fund false audit false \
    && if [ -d /root/.npm/_cacache ]; then \
         npm ci --offline; \
       else \
         npm ci --fetch-retries=5 --fetch-retry-mintimeout=10000 \
           --fetch-retry-maxtimeout=60000 --fetch-timeout=300000; \
       fi

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CHESS_API_BASE_URL=
ARG NEXT_PUBLIC_RECAPTCHA_SITE_KEY=
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_CHESS_API_BASE_URL=$NEXT_PUBLIC_CHESS_API_BASE_URL \
    NEXT_PUBLIC_RECAPTCHA_SITE_KEY=$NEXT_PUBLIC_RECAPTCHA_SITE_KEY
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The bot's weights and the ONNX runtime are third-party binaries kept out of git, so
# they arrive through the build context. Failing here beats a site that deploys fine and
# whose bot silently never moves.
RUN test -f public/models/maia3.onnx && test -f public/ort/ort-wasm-simd-threaded.wasm \
    || (echo "public/models and public/ort are missing: run scripts/fetch-assets or copy them in" && exit 1)
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1

RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Scraped bodies and their translations are cached here. `/app` is owned by root, so
# without this the `nextjs` process cannot create the directory, every article page
# falls back to "body unavailable", and the scrape is repeated on every visit.
RUN mkdir -p .news-data/bodies && chown -R nextjs:nodejs .news-data

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
