FROM node:22-bookworm-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/angular.json frontend/tsconfig*.json ./
COPY frontend/src ./src
COPY frontend/public ./public
RUN npm run build

FROM node:22-bookworm-slim AS backend-build
WORKDIR /build/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0700 /app/backend/uploads /app/backend/listening-copies
WORKDIR /app/backend
COPY --from=backend-build /build/backend/package.json ./
COPY --from=backend-build /build/backend/node_modules ./node_modules
COPY --from=backend-build /build/backend/dist ./dist
COPY backend/openapi.json ./
COPY backend/scripts/backfill-listening-copies.mjs ./scripts/
COPY backend/scripts/moderate.mjs ./scripts/
COPY backend/scripts/check-account-mail.mjs ./scripts/
COPY --from=frontend-build /build/frontend/dist/demoroom-frontend/browser /app/frontend/dist/demoroom-frontend/browser
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
