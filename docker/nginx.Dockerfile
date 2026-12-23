FROM nginx:1.27-alpine

RUN apk add --no-cache openssl

COPY docker/nginx-entrypoint.sh /docker-entrypoint.d/40-oracle-certs.sh
RUN chmod +x /docker-entrypoint.d/40-oracle-certs.sh
