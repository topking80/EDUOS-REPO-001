# EduOS District Edition — container images.
#   target "app"      (default, production): API + static UI. Contains NO dev tooling.
#   target "devtools" (local evaluation only): adds dev/ (local OIDC provider,
#                     demo seed, webhook sink, smoke test). Never deploy it.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS devtools
WORKDIR /app
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
# 32.3.0: src/contrast.js and src/brand-model.js share code with public/.
COPY public ./public
COPY db ./db
COPY dev ./dev
RUN addgroup -S eduos && adduser -S eduos -G eduos && chown -R eduos:eduos /app
USER eduos
CMD ["node","dev/dev-idp.js"]

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS app
WORKDIR /app
ENV NODE_ENV=production
# Refresh the pinned Alpine base packages so security fixes published after
# the immutable Node image digest are included in the production runtime.
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client libcrypto3 libssl3
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
# Application source (tests, docs, dev tooling and the standalone HTML are excluded).
COPY src ./src
COPY public ./public
COPY db ./db

# The runtime only needs node. Remove the package managers bundled in the base
# image (npm, npx, corepack, yarn): unused here, and their own dependency trees
# carried 10 HIGH CVEs in the 37.4.0 image scan.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Drop root. /var/lib/eduos-node (32.7.0) holds a school node's EDEN identity
# key; it exists in the image so a fresh volume there is owned by eduos.
RUN addgroup -S eduos && adduser -S eduos -G eduos && chown -R eduos:eduos /app \
 && mkdir -p /var/lib/eduos-node && chown eduos:eduos /var/lib/eduos-node && chmod 700 /var/lib/eduos-node
USER eduos

EXPOSE 8080
# Container healthcheck hits the app's DB-backed /health endpoint.
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node","src/server.js"]
