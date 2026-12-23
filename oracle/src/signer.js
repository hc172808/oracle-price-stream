// Ed25519 report signing. Consumers verify feed payloads with the public key
// exposed at GET /pubkey.

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as nodeSign,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

let privateKey = null;
let publicKeyPem = null;

export function initSigner(keyPath) {
  if (!keyPath) return false;

  if (!existsSync(keyPath)) {
    mkdirSync(dirname(keyPath), { recursive: true });
    const { privateKey: priv } = generateKeyPairSync("ed25519");
    writeFileSync(keyPath, priv.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  }

  privateKey = createPrivateKey(readFileSync(keyPath, "utf8"));
  publicKeyPem = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
  return true;
}

export function getPublicKey() {
  return publicKeyPem;
}

/** Deterministic canonical JSON so signatures are reproducible. */
export function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function signPayload(payload) {
  if (!privateKey) return null;
  return nodeSign(null, Buffer.from(canonicalize(payload)), privateKey).toString("base64");
}
