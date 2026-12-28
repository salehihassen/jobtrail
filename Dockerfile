# syntax=docker/dockerfile:1

# The build output is plain JavaScript, so it is built once on the build
# machine's platform and copied into every target platform's image.
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && mkdir -p /out/data && cp -r .output /out/app

# Nitro bundles every dependency into .output, so the image needs only Node.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
LABEL org.opencontainers.image.source="https://github.com/salehihassen/jobtrail" \
      org.opencontainers.image.description="Self-hosted, agent-first job application tracker" \
      org.opencontainers.image.licenses="NOASSERTION"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_URL=sqlite:/data/jobtrail.db \
    STORAGE_DIR=/data/files
WORKDIR /app
COPY --from=build /out/app /app
# SQLite and uploaded files live here; mount a volume over it.
COPY --from=build --chown=node:node /out/data /data
# The node user, by number, so runAsNonRoot can verify it.
USER 1000:1000
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/healthz" >/dev/null || exit 1
CMD ["node", "server/index.mjs"]
