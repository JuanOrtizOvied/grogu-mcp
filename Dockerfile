# grogu-mcp container image. Must build for linux/amd64 (Cloudflare Containers requirement).
# syntax=docker/dockerfile:1

# --- Build stage: compile TS -> dist/ and copy static assets ---
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
# `npm run build` runs tsc (worker.ts excluded) and copies panel.html + plantilla.xlsx into dist/.
RUN npm run build

# --- Runtime stage: prod deps + dist only ---
FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Defaults; the fronting Worker overrides HOST/PORT and injects the rest via start({ env }).
ENV HOST=0.0.0.0
ENV PORT=8080
EXPOSE 8080
CMD ["node", "dist/server.js"]
