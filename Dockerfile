# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim

WORKDIR /app

# Prisma cần openssl; curl dùng cho healthcheck nếu cần debug.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

# Cài dependency trước để tận dụng cache layer.
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/database/package.json ./packages/database/
RUN npm ci

# Toàn bộ mã nguồn + generate Prisma client theo engine Linux của image.
COPY . .
RUN npm run prisma:generate && npm run build

ENV NODE_ENV=production \
    PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# server.ts tự chạy migration và phục vụ dist/ khi NODE_ENV=production.
CMD ["npx", "tsx", "server.ts"]
