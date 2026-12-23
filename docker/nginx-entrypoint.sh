#!/bin/sh
set -eu

CERT_DIR=/etc/nginx/certs

# Real certificates (e.g. Let's Encrypt fullchain.pem/privkey.pem) can be
# mounted at /etc/nginx/certs. Otherwise create a self-signed pair so the
# 443 listener starts instead of failing the whole container.
if [ ! -s "$CERT_DIR/fullchain.pem" ] || [ ! -s "$CERT_DIR/privkey.pem" ]; then
  mkdir -p "$CERT_DIR"
  if [ ! -w "$CERT_DIR" ]; then
    echo "oracle-nginx: no certificate in $CERT_DIR and the directory is not writable" >&2
    exit 1
  fi
  openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
    -keyout "$CERT_DIR/privkey.pem" \
    -out "$CERT_DIR/fullchain.pem" \
    -subj "/CN=${TLS_CN:-localhost}" \
    -addext "subjectAltName=DNS:${TLS_CN:-localhost},DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
  chmod 600 "$CERT_DIR/privkey.pem"
  echo "oracle-nginx: generated a self-signed certificate in $CERT_DIR (mount real certs for production)"
fi
