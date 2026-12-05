FROM node:20-alpine AS builder
WORKDIR /app

COPY frontend/package*.json ./frontend/
RUN npm --prefix frontend ci

COPY backend/package*.json ./backend/
RUN npm --prefix backend ci

COPY frontend ./frontend
RUN npm --prefix frontend run build

COPY backend ./backend
RUN npm --prefix backend run build

FROM node:20-alpine AS runtime
WORKDIR /app
RUN apk add --no-cache sqlite bash gzip tar

ENV NODE_ENV=production
ENV PORT=3001
ENV DATA_DIR=/app/data

COPY --from=builder /app/backend/package*.json ./backend/
COPY --from=builder /app/backend/node_modules ./backend/node_modules
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/frontend/dist ./frontend/dist
COPY scripts ./scripts
RUN chmod +x ./scripts/*.sh

EXPOSE 3001
CMD ["node", "backend/dist/index.js"]
