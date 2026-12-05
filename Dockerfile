# syntax=docker/dockerfile:1
# Images for the whole stack, built from the monorepo root: `docker compose up --build`.
# See "Containers" in docs/design-decisions.md.
#
#   app  The API, its migrations and seed, and the machine simulators (one image, each run
#        with its own command).
#   web  The operator UI's built files, served by nginx, which forwards /api to the API.

# --- build: install every workspace once, then build shared, backend, simulator, frontend ---
FROM node:22-slim AS build

# Prisma's migration engine needs OpenSSL, which the slim image leaves out.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# The manifests first, so `npm ci` is cached until a dependency changes.
COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/
COPY apps/simulator/package.json apps/simulator/
COPY packages/shared/package.json packages/shared/
RUN npm ci

COPY . .

# The backend build generates the Prisma client, and prisma.config.ts reads DATABASE_URL even
# for that. Nothing connects here, so a placeholder does, and it stays out of the image.
RUN export DATABASE_URL=postgresql://build:build@localhost:5432/build \
  && npm run build -w @factorymustgrow/backend \
  && npm run build -w @factorymustgrow/simulator \
  && npm run build -w @factorymustgrow/frontend

# --- app: the API (default command) and the simulators (their own command in Compose) ---
# Keeps every dependency: migrating and seeding need the prisma and tsx dev dependencies.
FROM build AS app

ENV NODE_ENV=production
WORKDIR /app/apps/backend
USER node

EXPOSE 4000

# Apply migrations, reseed, then run the API. The simulated clock starts over with the API, so
# every start begins from the seed, which also makes `docker compose restart api` the reset.
# exec makes node the main process, so `docker compose stop` reaches its shutdown.
CMD ["sh", "-c", "npx --no-install prisma migrate deploy && npx --no-install tsx --conditions=development prisma/seed.ts --allow-production && exec node dist/index.js"]

# --- web: the built UI behind nginx ---
FROM nginx:1.27-alpine AS web

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/frontend/dist /usr/share/nginx/html

EXPOSE 80
