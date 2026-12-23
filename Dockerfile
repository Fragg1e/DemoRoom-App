FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY frontend/package*.json frontend/
COPY backend/package*.json backend/
RUN npm --prefix frontend ci && npm --prefix backend ci
COPY frontend frontend
COPY backend backend
RUN npm --prefix frontend run build && npm --prefix backend run build     && npm --prefix backend prune --omit=dev

FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg     && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app/backend
COPY --from=build /app/frontend/dist /app/frontend/dist
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/package.json /app/backend/openapi.json ./
COPY --from=build /app/backend/recordings ./recordings
RUN install -d -o node -g node /app/backend/uploads
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
