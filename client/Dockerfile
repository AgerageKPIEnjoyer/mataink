# syntax=docker/dockerfile:1
# Web image: nginx serves the built SPA and passes /api to the server. The build context is the repository root.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace shared --workspace client
COPY shared shared
COPY client client
# "prebuild" builds shared first.
RUN npm run build -w client

# The nginx image that runs as an unprivileged user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.30-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
