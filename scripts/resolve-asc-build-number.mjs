#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const ASC_API_ORIGIN = "https://api.appstoreconnect.apple.com";
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_PAGE_LIMIT = 200;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 1_000;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function isSafeAscNextUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === ASC_API_ORIGIN && parsed.pathname.startsWith("/v1/");
  } catch {
    return false;
  }
}

function isTransientHttpStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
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

async function fetchAscPage({
  url,
  token,
  fetchFn,
  timeoutMs,
  maxRetries,
  retryDelayMs,
  sleep,
}) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const res = await fetchFn(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      return res.json();
    }
    const body = await res.text().catch(() => "");
    lastError = new Error(`ASC API GET /v1/builds failed (${res.status}): ${body.slice(0, 200)}`);
    if (!isTransientHttpStatus(res.status) || attempt >= maxRetries) {
      throw lastError;
    }
    if (retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }
  }
  throw lastError;
}

export async function resolveNextBuildNumber({
  appId = "6751020702",
  keyId,
  issuerId,
  keyPath,
  minBuildNumber = 1,
  maxPages = DEFAULT_MAX_PAGES,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  fetchFn = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const privateKeyPem = fs.readFileSync(keyPath, "utf8");
  const token = createAscJwt({ keyId, issuerId, privateKeyPem });
  const pageLimit = Number.isInteger(maxPages) && maxPages > 0 ? maxPages : DEFAULT_MAX_PAGES;

  const versions = [];
  const visitedUrls = new Set();
  let nextUrl = `${ASC_API_ORIGIN}/v1/builds?filter[app]=${encodeURIComponent(appId)}&fields[builds]=version&sort=-uploadedDate&limit=${DEFAULT_PAGE_LIMIT}`;

  for (let page = 0; page < pageLimit && nextUrl; page += 1) {
    if (visitedUrls.has(nextUrl)) {
      break;
    }
    visitedUrls.add(nextUrl);

    const json = await fetchAscPage({
      url: nextUrl,
      token,
      fetchFn,
      timeoutMs,
      maxRetries,
      retryDelayMs,
      sleep,
    });

    if (Array.isArray(json?.data)) {
      for (const item of json.data) {
        const version = item?.attributes?.version;
        if (typeof version === "string") {
          versions.push(version);
        }
      }
    }

    const candidateNext = json?.links?.next;
    if (typeof candidateNext === "string" && candidateNext.trim()) {
      if (!isSafeAscNextUrl(candidateNext)) {
        throw new Error(`Refusing to follow untrusted ASC pagination URL: ${candidateNext.slice(0, 120)}`);
      }
      nextUrl = candidateNext;
    } else {
      nextUrl = "";
    }
  }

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
