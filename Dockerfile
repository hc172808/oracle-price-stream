# Oracle Price Feed — production image (zero runtime dependencies)
FROM node:20-alpine AS runtime

RUN apk add --no-cache curl tini \
  && addgroup -S oracle && adduser -S -G oracle oracle

WORKDIR /app
COPY oracle/package.json ./package.json
COPY oracle/src ./src
COPY oracle/bin ./bin
COPY oracle/openapi.yaml ./openapi.yaml

RUN mkdir -p /var/lib/oracle-feed && chown -R oracle:oracle /app /var/lib/oracle-feed

USER oracle

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    SIGNING_KEY_PATH=/var/lib/oracle-feed/ed25519.pem

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/health || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
