#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/**
 * Create an App Store Connect API JWT signed with ES256 (P-256).
 */
export function createAscJwt({
  keyId,
  issuerId,
  privateKeyPem,
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  if (!keyId || !issuerId || !privateKeyPem) {
    throw new Error("keyId, issuerId, and privateKeyPem are required to sign an ASC JWT");
  }
  const header = base64UrlEncode(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: issuerId,
      iat: nowSeconds,
      exp: nowSeconds + 600,
      aud: "appstoreconnect-v1",
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: privateKeyPem,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Return the next monotonic integer CFBundleVersion strictly greater than any
 * existing App Store Connect build version and at least `minBuildNumber`.
 */
export function computeNextBuildNumber({ versions = [], minBuildNumber = 1 }) {
  const floor = Number.isFinite(Number(minBuildNumber)) && Number(minBuildNumber) > 0
    ? Math.floor(Number(minBuildNumber))
    : 1;
  let maxExisting = 0;
  for (const raw of versions) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!/^\d+(?:\.\d+)*$/.test(trimmed)) continue;
    const major = Number.parseInt(trimmed.split(".")[0], 10);
    if (Number.isFinite(major) && major > maxExisting) {
      maxExisting = major;
    }
  }
  return String(Math.max(floor, maxExisting + 1));
}

export async function resolveNextBuildNumber({
  appId = "6751020702",
  keyId,
  issuerId,
  keyPath,
  minBuildNumber = 1,
  fetchFn = fetch,
}) {
  const privateKeyPem = fs.readFileSync(keyPath, "utf8");
  const token = createAscJwt({ keyId, issuerId, privateKeyPem });
  const url = `https://api.appstoreconnect.apple.com/v1/builds?filter[app]=${encodeURIComponent(appId)}&limit=50`;
  const res = await fetchFn(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`ASC API GET /v1/builds failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const json = await res.json();
  const versions = Array.isArray(json?.data)
    ? json.data.map((item) => item?.attributes?.version).filter((v) => typeof v === "string")
    : [];
  return computeNextBuildNumber({ versions, minBuildNumber });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const minBuildNumber = Number.parseInt(process.env.GITHUB_RUN_NUMBER || "1", 10) || 1;
  try {
    const next = await resolveNextBuildNumber({
      appId: process.env.ASC_APP_ID || "6751020702",
      keyId: process.env.APP_STORE_CONNECT_API_KEY_ID,
      issuerId: process.env.APP_STORE_CONNECT_ISSUER_ID,
      keyPath: process.env.ASC_KEY_PATH,
      minBuildNumber,
    });
    process.stdout.write(`${next}\n`);
  } catch (err) {
    process.stderr.write(
      `warning: failed to query App Store Connect builds (${err instanceof Error ? err.message : String(err)}); falling back to ${minBuildNumber}\n`,
    );
    process.stdout.write(`${minBuildNumber}\n`);
  }
}
