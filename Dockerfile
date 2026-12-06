# Small image for hosting the phone line (any host that runs containers and allows WebSockets).
FROM node:24-slim
WORKDIR /app
# Corepack installs the pnpm version pinned in package.json ("packageManager").
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod
COPY src ./src
COPY public ./public
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "src/server.ts"]
