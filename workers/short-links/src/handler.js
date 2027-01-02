import { decode } from "./engine.gen.js";
import { ENGINE_HASH } from "./engine-hash.gen.js";

const API = "/api/l";
const ID_RE = /^[0-9a-hjkmnp-tv-z]{16}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const PAYLOAD_RE = /^[0-9A-Za-z%()*+,./;_~-]+$/;
const MAX_BODY = 8192;
const MAX_PAYLOAD = 4096;

const encoder = new TextEncoder();
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hashSecret(secret) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(secret)));
}

async function ipKey(env, request, now) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const day = now().toISOString().slice(0, 10);
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.IP_KEY_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return "ip:" + hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${ip}:${day}`)));
}

async function rateKey(env, request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(`${env.IP_KEY_SECRET}:${ip}`)));
}

function baseHeaders(extra) {
  return {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
    "Referrer-Policy": "no-referrer",
    "X-HPT-Engine": ENGINE_HASH,
    ...extra,
  };
}

function reply(status, body, extra, withBody = true) {
  const headers = baseHeaders(extra);
  if (body === null || !withBody) return new Response(null, { status, headers });
  headers["Content-Type"] = "application/json";
  return new Response(JSON.stringify(body), { status, headers });
}

const fail = (status, error, extra, more) => reply(status, { error, ...more }, extra);

function route(request) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(API + "/")) return null;
  const rest = url.pathname.slice(API.length + 1);
  if (rest === "_status") return { kind: "status" };
  const [id, tail, ...more] = rest.split("/");
  if (!ID_RE.test(id) || more.length > 0) return null;
  if (tail === undefined) return { kind: "item", id };
  if (tail === "delete") return { kind: "delete", id };
  return null;
}

async function readJson(request) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > MAX_BODY) return { status: 413 };
  const text = await request.text();
  if (encoder.encode(text).length > MAX_BODY) return { status: 413 };
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return { status: 422 };
    return { value };
  } catch {
    return { status: 422 };
  }
}

async function limited(binding, env, request) {
  if (!binding || typeof binding.limit !== "function") return false;
  const { success } = await binding.limit({ key: await rateKey(env, request) });
  return !success;
}

function storeReply(result, id, forPut) {
  switch (result && result.state) {
    case "created": return reply(201, { id, state: "created" });
    case "updated": return reply(200, { id, state: "updated" });
    case "same": return reply(200, { id, state: "same" });
    case "deleted": return forPut ? fail(410, "DELETED") : reply(200, { id, state: "deleted" });
    case "forbidden": return fail(403, "FORBIDDEN");
    case "adopted": return fail(403, "ADOPTED");
    case "id_taken": return fail(409, "ID_TAKEN");
    case "limit": return fail(429, "RATE_LIMITED");
    case "closed": return fail(503, "ISSUE_CLOSED");
    default: return fail(503, "STORE_DOWN");
  }
}

export async function handle(request, env, deps) {
  const now = deps.now || (() => new Date());
  const origin = request.headers.get("Origin");
  const cors = origin !== null && origin === env.APP_ORIGIN
    ? { "Access-Control-Allow-Origin": env.APP_ORIGIN, Vary: "Origin" }
    : {};
  const target = route(request);
  if (target === null) return fail(404, "NOT_FOUND");
  const method = request.method;

  if (method === "OPTIONS") {
    if (origin !== env.APP_ORIGIN) return fail(403, "ORIGIN");
    return reply(204, null, {
      ...cors,
      "Access-Control-Allow-Methods": "GET, HEAD, PUT, POST",
      "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Max-Age": "600",
    });
  }

  try {
    if (target.kind === "status") {
      if (method !== "GET") return fail(404, "NOT_FOUND");
      return reply(200, await deps.store.status(), cors);
    }

    if (target.kind === "item" && (method === "GET" || method === "HEAD")) {
      if (await limited(env.RL_RESOLVE, env, request)) return fail(429, "RATE_LIMITED", cors);
      const found = await deps.store.resolve(target.id);
      if (found.state === "ok") return reply(200, { v: 1, payload: found.payload }, cors, method === "GET");
      if (found.state === "not_found") return reply(404, { error: "NOT_FOUND" }, cors, method === "GET");
      if (found.state === "deleted") return reply(410, { error: "DELETED" }, cors, method === "GET");
      return fail(503, "STORE_DOWN", cors);
    }

    const isPut = target.kind === "item" && method === "PUT";
    const isDelete = target.kind === "delete" && method === "POST";
    if (!isPut && !isDelete) return fail(404, "NOT_FOUND");
    if (origin !== env.APP_ORIGIN) return fail(403, "ORIGIN");
    if (await limited(isPut ? env.RL_PUT : env.RL_DELETE, env, request)) return fail(429, "RATE_LIMITED", cors);

    const body = await readJson(request);
    if (body.status === 413) return fail(413, "TOO_LARGE", cors);
    if (body.status) return fail(422, "INVALID_PAYLOAD", cors);
    const { secret, payload } = body.value;
    if (typeof secret !== "string" || !SECRET_RE.test(secret)) return fail(422, "INVALID_PAYLOAD", cors);

    if (isDelete) {
      const result = await deps.store.delete(target.id, await hashSecret(secret), await ipKey(env, request, now));
      const res = storeReply(result, target.id, false);
      return withCors(res, cors);
    }

    if (typeof payload !== "string" || payload.length === 0 || payload.length > MAX_PAYLOAD || !PAYLOAD_RE.test(payload)) {
      return fail(422, "INVALID_PAYLOAD", cors);
    }
    const decoded = decode(payload);
    if (!decoded.ok) return fail(422, "INVALID_PAYLOAD", cors, { code: decoded.code });
    const result = await deps.store.put(target.id, payload, await hashSecret(secret), await ipKey(env, request, now));
    return withCors(storeReply(result, target.id, true), cors);
  } catch {
    return fail(503, "STORE_DOWN", cors);
  }
}

function withCors(response, cors) {
  for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
  return response;
}
