"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const spec = require("./fixtures/note-dots-opt-in.json");
const worker = () => import("../supabase/functions/note-dots-confirmation/index.mjs");
const claim = {eventId:"4f7e3e4b-ccb6-409d-8245-140ec529132c", leaseId:"28a54a22-6ab0-4c71-b370-babc574da865", locale:"en", template:"note-dots-v6"};
function demo(options = {}) {
  const calls = [], messages = [];
  const ticket = {...claim,...options.ticket};
  const rpc = async (name,args) => {
    calls.push([name,args]);
    if (name === "note_dots_mail_claim") return options.empty ? null : ticket;
    if (name === "note_dots_mail_dispatch") return options.cancel ? null :
      {...ticket, recipient:"visitor@example.test", ...options.changed};
    assert.equal(name, "note_dots_mail_settle");
    return !options.stale;
  };
  return {calls, messages, run: async (env={}) => (await worker()).runPreview({
    rpc, env:{NOTE_DOTS_FAKE:"enabled", ...env}, outbox:messages,
    simulate: options.simulate,
  })};
}

test("ND-MAIL-COPY preserves eight localized messages and the approved English copy", async () => {
  const texts = new Set();
  for (const locale of spec.locales) {
    const d=demo({ticket:{locale}});
    assert.equal(await d.run(), "accepted");
    assert.equal(d.messages.length,1);
    const {subject,html,text,to} = d.messages[0].message;
    texts.add(subject);
    const url = "https://handpantheory.com"+spec.paths[locale];
    assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(match=>match[1]),[url]);
    assert.ok(text.includes(url));
    assert.equal(to,"visitor@example.test");
    assert.doesNotMatch(html,/<img|<script|123456|example\.test|chatgpt\.site/);
    const lines = text.split("\n\n");
    assert.equal(lines.length,5);
    assert.equal(lines[0],subject);
    assert.ok(lines[3].endsWith("\n"+url));
    lines[3]=lines[3].split("\n")[0];
    const strings = require("../data/i18n/"+locale+".json");
    assert.deepEqual(lines.slice(0,4), ["subject","thanks","terms","manage"].map(key=>strings["note_dots.mail_"+key]));
    if (locale==="en") assert.deepEqual(lines,spec.mail.lines);
    for (const line of lines) assert.ok(line && html.includes(line.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")));
  }
  assert.equal(texts.size,8);
});

test("ND-MAIL-GATE defaults off, refuses provider keys and suppresses stale claims", async () => {
  const d=demo();
  assert.equal(await d.run({NOTE_DOTS_FAKE:undefined}),"off");
  await assert.rejects(d.run({RESEND_API_KEY:"synthetic"}),/provider/);
  assert.deepEqual(d.calls,[]);
  for (const opts of [{empty:true},{cancel:true},{ticket:{locale:"unknown"}},{ticket:{template:"old"}},
    {changed:{locale:"de"}},{changed:{eventId:"other"}},{changed:{recipient:"real@example.org"}}]) {
    const trial=demo(opts);
    assert.notEqual(await trial.run(),"accepted");
    assert.deepEqual(trial.messages,[]);
  }
});

test("ND-MAIL-FENCE uses the same idempotency key and bytes across leases without settling stale work", async () => {
  for (const simulate of ["timeout","transient","rate-limit","permanent","bounce","accepted"]) {
    const first=demo({simulate});
    assert.equal(await first.run(),simulate);
    const next=demo({ticket:{leaseId:"bb21b523-2002-4371-a0dd-4336156c8bb8"},stale:true});
    assert.equal(await next.run(),"stale");
    assert.deepEqual(first.messages,next.messages);
    assert.equal(first.messages[0].key,claim.eventId);
    assert.equal(first.calls[1][1].payload_hash,next.calls[1][1].payload_hash);
    assert.match(first.calls[1][1].payload_hash,/^[a-f0-9]{64}$/);
    assert.equal(first.calls[2][1].outcome,simulate);
    assert.equal(first.calls[2][1].lease_id,claim.leaseId);
    assert.equal(next.calls[2][1].lease_id,"bb21b523-2002-4371-a0dd-4336156c8bb8");
    assert.ok(!JSON.stringify(first.calls).includes("@"));
  }
});
