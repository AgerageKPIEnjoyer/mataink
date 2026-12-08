# syntax=docker/dockerfile:1
# API image. The build context is the repository root: the npm workspaces share one lockfile.
# Debian (glibc) based, so that the native bcrypt module installs from its prebuilt binary.

FROM node:24-slim AS build
WORKDIR /app
# npm ci checks the lockfile against the manifests of all workspaces.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace shared --workspace server
COPY shared shared
COPY server server
RUN npm run build -w shared && npm run build -w server

FROM node:24-slim
ENV NODE_ENV=production \
    LOG_DIR=/app/logs \
    PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
# Production dependencies only. They are installed into /app/node_modules, where the one-shot jobs of
# docker-compose.yml (scripts mounted at /app/scripts) find them too.
RUN npm ci --omit=dev --workspace shared --workspace server && npm cache clean --force
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist/src server/dist/src
# A named volume mounted here takes this owner when it is first created.
RUN mkdir logs && chown node:node logs
USER node
WORKDIR /app/server
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
    CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/src/index.js"]
