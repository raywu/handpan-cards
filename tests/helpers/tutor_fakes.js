// Fakes for the Tutor Pages Function: a D1 backed by real SQLite running the
// function's own SQL, a Workers AI binding, and a fetch that stands in for
// Supabase's /auth/v1/user. Nothing here talks to the network.

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");

const FUNCTION_FILE = path.resolve(__dirname, "..", "..", "functions", "api", "tutor", "[[path]].js");
const loadHandler = async () => (await import(pathToFileURL(FUNCTION_FILE).href)).onRequest;

const OWNER = "11111111-2222-3333-4444-555555555555";
const SUPABASE = "https://supabase.example";
const b64 = (s) => Buffer.from(s).toString("base64url");
const TOKEN = [b64('{"alg":"HS256"}'), b64('{"sub":"x"}'), b64("sig")].join(".");

function makeD1({ failWith } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE tutor_cap(day TEXT PRIMARY KEY, n INTEGER NOT NULL)");
  const calls = [];
  const fake = {
    db,
    calls,
    prepare(sql) {
      calls.push(sql);
      if (failWith) throw failWith;
      let args = [];
      const plain = (row) => (row ? { ...row } : null);
      const statement = {
        bind(...a) { args = a; return statement; },
        async first() { return plain(db.prepare(sql).get(...args)); },
        async run() { db.prepare(sql).run(...args); return { success: true }; },
        async all() { return { results: db.prepare(sql).all(...args).map(plain) }; },
      };
      return statement;
    },
    count(day) {
      const row = db.prepare("SELECT n FROM tutor_cap WHERE day = ?").get(day);
      return row ? row.n : null;
    },
    set(day, n) {
      db.prepare("INSERT INTO tutor_cap(day,n) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET n=excluded.n").run(day, n);
    },
  };
  return fake;
}

const SSE = 'data: {"response":"hello"}\n\ndata: [DONE]\n\n';
function makeAI({ throws, body = SSE } = {}) {
  const ai = {
    calls: [],
    async run(model, input) {
      ai.calls.push({ model, input });
      if (throws) throw throws;
      return new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body));
          controller.close();
        },
      });
    },
  };
  return ai;
}

// Stands in for global fetch: only Supabase's user endpoint exists.
function makeFetch({ status = 200, id = OWNER, throws, body } = {}) {
  const fake = async (url, init) => {
    fake.calls.push({ url: String(url), init });
    if (throws) throw throws;
    return new Response(JSON.stringify(body === undefined ? { id } : body), { status });
  };
  fake.calls = [];
  return fake;
}

function makeEnv(over = {}) {
  return {
    TUTOR_ENABLED: "1",
    AI: makeAI(),
    TUTOR_DB: makeD1(),
    TUTOR_OWNER_ID: OWNER,
    TUTOR_SUPABASE_URL: SUPABASE,
    TUTOR_SUPABASE_KEY: "publishable",
    ...over,
  };
}

const request = (method, pathname, { token, body, raw } = {}) =>
  new Request("https://handpan-cards-dev.pages.dev" + pathname, {
    method,
    headers: {
      ...(token === undefined ? {} : { authorization: "Bearer " + token }),
      ...(body === undefined && raw === undefined ? {} : { "content-type": "application/json" }),
    },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });

module.exports = { loadHandler, makeD1, makeAI, makeFetch, makeEnv, request, OWNER, SUPABASE, TOKEN, SSE };
