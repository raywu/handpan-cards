"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const compact = "compact-24";
const large = "large-72";
const revision = "note-dots-v5";
const countryRevision = "note-dots-country-v1";
const email = "visitor@example.test";
const signedOut = {kind: "signed-out"};
const eligible = (address = email) => ({kind: "ready", email: address, scope: {}});
const row = (sizes, version = 1) => ({sizes, version, consentRevision: revision});
const read = (saved = null, options = {}) => ({kind: "ready", row: saved, consentRevision: revision, open: true, ...options});
const saved = (sizes, version) => ({kind: "saved", row: row(sizes, version)});
const dataPath = name => path.join(__dirname, "..", name);

function barrier() {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  return {pending, release};
}

function harness(options = {}) {
  const {mountWaitlist} = options.countryAware ? require("../src/note-dots/waitlist-country.js") : require("../dots/waitlist.js");
  const locale = JSON.parse(fs.readFileSync(dataPath("data/i18n/en.json"), "utf8"));
  const dynamic = Object.fromEntries(Object.entries(locale).filter(([key]) => key.startsWith("note_dots."))
    .map(([key, value]) => [key.slice("note_dots.".length), value]));
  const calls = [];
  let session = options.session ?? signedOut;
  let enrollment = options.enrollment ?? read(null, options.countryAware ? {consentRevision:"note-dots-v6", countryDisclosureRevision: countryRevision} : {});
  let listener;
  const account = {
    async session() { calls.push(["session"]); return session; },
    async sendCode(address, current) {
      calls.push(["send", address]);
      return options.send ? options.send(current) : {kind: "sent"};
    },
    async verifyCode(address, code, current) {
      calls.push(["verify", address, code]);
      return options.verify ? options.verify(current) : eligible(address);
    },
    async readEnrollment(scope, current) {
      calls.push(["read", scope]);
      return options.read ? options.read(current) : enrollment;
    },
    async saveEnrollment(scope, request, current) {
      calls.push(["save", scope, request]);
      if (options.save) return options.save(request, current);
      const result = saved(request.sizes, (request.expectedVersion ?? 0) + 1);
      result.row.consentRevision = request.consentRevision;
      if (options.countryAware) Object.assign(result.row, {
        countryCode: request.countryCode, countryDisclosureRevision: request.countryDisclosureRevision,
      });
      return result;
    },
    subscribe(callback) {
      listener = callback;
      return () => { listener = null; };
    },
  };
  const events = new Map();
  const window = {location: {search: options.query ?? ""}, addEventListener: (type, fn) => events.set(type, fn)};
  let focused;
  function element(id, value = "") {
    const handlers = new Map();
    const attrs = new Map();
    return {
      id, value, checked: false, disabled: false, hidden: false, required: false, textContent: "", dataset: {},
      focus() { focused = id; },
      getAttribute(name) { return attrs.get(name) ?? null; },
      setAttribute(name, value) { attrs.set(name, value); },
      removeAttribute(name) { attrs.delete(name); },
      addEventListener(type, callback) { handlers.set(type, callback); },
      dispatch(type, isTrusted = false) { return handlers.get(type)?.({isTrusted, preventDefault() {}}); },
      checkValidity() { return this.value.includes("@"); },
      reportValidity() {},
    };
  }
  const boxes = [element(compact, compact), element(large, large)];
  const ids = [
    "choice-form", "choice-legend", "choice-status", "practice-return", "account-status", "join-controls", "join",
    "cancel-choices", "clear-choices-note", "inline-sign-in", "inline-email-step", "inline-email",
    "inline-code-step", "inline-code", "inline-intent", "inline-status", "inline-submit",
    "inline-resend", "inline-change-email", "waitlist-disclosure", "waitlist-retry", "waitlist-copy",
  ];
  if (options.countryAware) ids.push("opt-in", "opt-row", "opt-reset", "manage-only", "sign-in-title", "waitlist-country", "waitlist-country-error", "waitlist-update");
  const elements = Object.fromEntries(ids.map(id => [id, element(id)]));
  elements["choice-form"].querySelectorAll = () => boxes;
  elements["choice-form"].dataset.consentRevision = revision;
  if (options.countryAware) {
    elements["opt-in"].checked = options.restored === true;
    elements["country-choice-form"] = elements["choice-form"];
    elements["choice-form"].dataset.consentRevision = "note-dots-v6";
    elements["choice-form"].dataset.countryDisclosureRevision = countryRevision;
    elements["waitlist-country"].options = ["", "CA", "FR", "US", "HK", "CN"].map(value => ({value}));
  }
  elements["waitlist-copy"].textContent = JSON.stringify(dynamic);
  const document = {documentElement:{lang:"en"}, getElementById: id => elements[id] ?? null};
  mountWaitlist({window, document, account, analytics: options.analytics});
  return {
    calls, box: boxes, at: id => elements[id], setLang: lang => { document.documentElement.lang = lang; }, focus: () => focused,
    sizes: () => boxes.filter(box => box.checked).map(box => box.value),
    async select(index, checked) {
      boxes[index].checked = checked;
      await boxes[index].dispatch("change");
    },
    adopt(nextSession) { session = nextSession; },
    replace(nextSession, nextEnrollment = read()) {
      session = nextSession;
      enrollment = nextEnrollment;
      listener();
    },
    saveCalls: () => calls.filter(([name]) => name === "save").map(([, scope, request]) => [scope, request]),
    event(type, event) { return events.get(type)?.(event); },
    async send(address = email) {
      elements["inline-email"].value = address;
      await elements["inline-email"].dispatch("input");
      return elements["inline-sign-in"].dispatch("submit");
    },
    async verify(code = "123456") {
      elements["inline-code"].value = code;
      return elements["inline-sign-in"].dispatch("submit");
    },
    join() { return elements["choice-form"].dispatch("submit"); },
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("generic entry is unselected and single detail entries preselect without any writes", async () => {
  for (const [query, choices] of [["", []], ["?size=compact-24", [compact]], ["?size=large-72", [large]], ["?size=other", []]]) {
    const page = harness({query});
    await settle();
    assert.deepEqual(page.sizes(), choices);
    assert.equal(page.at("inline-submit").disabled, !choices.length);
    assert.deepEqual(page.calls, [["session"]]);
    assert.deepEqual(page.saveCalls(), []);
  }
});

test("verified first signup saves once for the frozen sizes with progress and moves focus to confirmation", async () => {
  const write = barrier();
  const session = eligible();
  const page = harness({query: "?size=compact-24", verify: () => session, save: () => write.pending});
  await settle();
  await page.select(1, true);
  await page.send();
  assert.equal(page.at("inline-submit").textContent, "Verify code");
  assert.equal(page.focus(), "inline-code");
  const verify = page.verify();
  await settle();
  assert.equal(page.at("choice-status").textContent, "Joining waitlist…");
  assert.deepEqual(page.saveCalls(), [[session.scope, {action: "join", sizes: [compact, large], consentRevision: revision, expectedVersion: null}]]);
  write.release(saved([compact, large]));
  await verify;
  assert.equal(page.at("choice-status").textContent, "You've joined the waitlist for Compact 24 and Large 72.");
  assert.equal(page.focus(), "choice-status");
  assert.equal(page.at("practice-return").hidden, false);
  assert.ok(page.box.every(box => box.disabled));
});

test("existing active and empty rows win over the verified signed-out draft", async () => {
  for (const choices of [[large], []]) {
    const page = harness({query: "?size=compact-24", enrollment: read(row(choices))});
    await settle();
    await page.send();
    await page.verify();
    assert.deepEqual(page.sizes(), choices);
    assert.deepEqual(page.saveCalls(), []);
    assert.equal(page.at("choice-status").textContent, choices.length ?
      "You've joined the waitlist for Large 72." : "You're no longer on the waitlist.");
  }
});

test("a concurrent first signup shows the competing row including removal", async () => {
  const page = harness({query: "?size=compact-24", save: () => ({kind: "conflict", row: row([])})});
  await settle();
  await page.send();
  await page.verify();
  assert.equal(page.saveCalls().length, 1);
  assert.deepEqual(page.sizes(), []);
  assert.equal(page.at("choice-status").textContent, "You're no longer on the waitlist.");
});

test("an absent or uncertain write response cannot show joined and offers a focused retry", async () => {
  for (const outcome of [undefined, {kind: "uncertain"}]) {
    const page = harness({query: "?size=compact-24", save: () => outcome});
    await settle();
    await page.send();
    await page.verify();
    assert.equal(page.at("choice-status").textContent, "Couldn't confirm your waitlist changes. Try again.");
    assert.equal(page.focus(), "join");
    assert.equal(page.at("join").textContent, "Join waitlist");
    assert.deepEqual(page.sizes(), [compact]);
    assert.equal(page.saveCalls().length, 1);
  }
});

test("editing focuses the first choice and cancel restores the confirmed row without a write", async () => {
  const page = harness({session: eligible(), enrollment: read(row([large]))});
  await settle();
  assert.equal(page.at("account-status").textContent, "Signed in as visitor@example.test");
  await page.join();
  assert.equal(page.at("choice-legend").textContent, "Update your sheet choices");
  assert.equal(page.focus(), compact);
  assert.equal(page.at("join").disabled, true);
  await page.select(0, true);
  assert.equal(page.at("join").disabled, false);
  await page.at("cancel-choices").dispatch("click");
  assert.equal(page.focus(), "join");
  assert.equal(page.at("join").textContent, "Modify choices");
  assert.deepEqual(page.sizes(), [large]);
  assert.deepEqual(page.saveCalls(), []);
});

test("an empty edit removes the visitor and an empty saved row rejoins explicitly with its version", async () => {
  const session = eligible();
  const page = harness({session, enrollment: read(row([compact], 4))});
  await settle();
  await page.join();
  await page.select(0, false);
  assert.equal(page.at("clear-choices-note").hidden, false);
  assert.equal(page.at("join").disabled, false);
  await page.join();
  assert.equal(page.at("choice-status").textContent, "You're no longer on the waitlist.");
  assert.equal(page.focus(), "choice-status");
  const reload = harness({session, enrollment: read(row([], 5))});
  await settle();
  assert.equal(reload.at("choice-status").textContent, "You're no longer on the waitlist.");
  await reload.select(1, true);
  assert.deepEqual(reload.saveCalls(), []);
  await reload.join();
  assert.deepEqual([...page.saveCalls(), ...reload.saveCalls()], [
    [session.scope, {action: "edit", sizes: [], consentRevision: revision, expectedVersion: 4}],
    [session.scope, {action: "join", sizes: [large], consentRevision: revision, expectedVersion: 5}],
  ]);
  assert.equal(reload.at("choice-status").textContent, "You've joined the waitlist for Large 72.");
});

test("wrong and expired codes cannot read or save enrollment and restore recovery focus", async () => {
  for (const kind of ["error", "expired"]) {
    const page = harness({query: "?size=large-72", verify: () => ({kind})});
    await settle();
    await page.send();
    await page.verify("111111");
    assert.equal(page.focus(), kind === "expired" ? "inline-resend" : "inline-code");
    assert.deepEqual(page.calls.map(([name]) => name), ["session", "send", "verify"]);
    await page.at("inline-change-email").dispatch("click");
    assert.equal(page.focus(), "inline-email");
    assert.equal(page.at("inline-code-step").hidden, true);
  }
});

test("changing sizes retires a delayed Verify and focuses the next valid action", async () => {
  for (const remaining of [true, false]) {
    const response = barrier();
    let stillCurrent;
    const page = harness({query: "?size=compact-24", verify: current => {
      stillCurrent = current;
      return response.pending;
    }});
    await settle();
    await page.send();
    const verify = page.verify();
    await settle();
    await page.select(remaining ? 1 : 0, remaining);
    assert.equal(page.focus(), remaining ? "inline-submit" : compact);
    assert.equal(stillCurrent(), false);
    response.release(eligible());
    await verify;
    assert.deepEqual(page.calls.map(([name]) => name), ["session", "send", "verify"]);
    assert.equal(page.at("inline-code-step").hidden, true);
    assert.equal(page.at("account-status").textContent, "");
  }
});

test("same-user scope replacement clears the draft and cannot publish a retired write response", async () => {
  const response = barrier();
  const oldSession = eligible();
  const replacement = eligible();
  let stillCurrent;
  const page = harness({query: "?size=compact-24", session: oldSession, save: (_, current) => {
    stillCurrent = current;
    return response.pending;
  }});
  await settle();
  const join = page.join();
  await settle();
  page.replace(replacement, read(row([large])));
  assert.equal(page.at("account-status").textContent, "");
  assert.deepEqual(page.sizes(), []);
  assert.equal(stillCurrent(), false);
  await settle();
  response.release(saved([compact]));
  await join;
  assert.equal(page.at("choice-status").textContent, "You've joined the waitlist for Large 72.");
  assert.deepEqual(page.sizes(), [large]);
  assert.equal(page.saveCalls().length, 1);
});

test("leaving and persisted restoration retire a delayed result and recheck the account", async () => {
  const response = barrier();
  let stillCurrent;
  const page = harness({query: "?size=compact-24", verify: current => {
    stillCurrent = current;
    return response.pending;
  }});
  await settle();
  await page.send();
  const verify = page.verify();
  await settle();
  page.event("pagehide", {persisted: true});
  assert.equal(stillCurrent(), false);
  page.event("pageshow", {persisted: true});
  await settle();
  response.release(eligible());
  await verify;
  assert.deepEqual(page.calls.map(([name]) => name), ["session", "send", "verify", "session"]);
  assert.equal(page.at("inline-code-step").hidden, true);
  assert.equal(page.at("account-status").textContent, "");
});

test("uncompiled stale consent and closed enrollment prohibit additional writes", async () => {
  for (const outcome of [{kind: "stale-consent", consentRevision: "note-dots-v6"}, {kind: "closed"}]) {
    const page = harness({query: "?size=compact-24", session: eligible(), save: () => outcome});
    await settle();
    await page.join();
    assert.equal(page.at("choice-status").textContent, outcome.kind === "closed" ?
      "The Note Dots waitlist is closed." : "The waitlist terms changed. Reload this page to review them.");
    assert.equal(page.at("join").disabled, true);
    await page.join();
    assert.equal(page.saveCalls().length, 1);
    if (outcome.kind === "stale-consent") assert.equal(page.focus(), "waitlist-disclosure");
  }
});

test("unavailable account cannot send a code or read or save choices", async () => {
  const page = harness({query: "?size=compact-24", session: {kind: "unavailable"}});
  await settle();
  await page.send();
  await page.join();
  assert.equal(page.at("choice-status").textContent, "Account access is unavailable. Open Handpan Theory to recover your saved collection, then try again.");
  assert.deepEqual(page.calls, [["session"]]);
});

test("expiry after local adoption returns through read-only Account recovery", async () => {
  const identity = barrier();
  const originalNow = Date.now;
  let now = 1_000;
  Date.now = () => now;
  try {
    const page = harness({query: "?size=compact-24", send: () => ({kind: "sent", expiresAt: 2_000}),
      verify: () => identity.pending});
    await settle();
    await page.send();
    const verify = page.verify();
    await settle();
    page.adopt(eligible());
    now = 2_000;
    identity.release({kind: "stale"});
    await verify;
    assert.deepEqual(page.calls.map(([name]) => name), ["session", "send", "verify", "session", "read"]);
    assert.deepEqual(page.saveCalls(), []);
    assert.equal(page.at("inline-resend").hidden, true);
    assert.equal(page.at("join").textContent, "Join waitlist");
  } finally { Date.now = originalNow; }
});

test("an expired intent cannot dispatch enrollment after the verified account read", async () => {
  const enrollment = barrier();
  const originalNow = Date.now;
  let now = 1_000;
  Date.now = () => now;
  try {
    const page = harness({query: "?size=compact-24", send: () => ({kind: "sent", expiresAt: 2_000}),
      read: () => enrollment.pending});
    await settle();
    await page.send();
    const verify = page.verify();
    await settle();
    assert.ok(page.calls.some(([name]) => name === "read"));
    now = 2_000;
    enrollment.release(read());
    await verify;
    assert.deepEqual(page.saveCalls(), []);
    assert.equal(page.at("join").textContent, "Join waitlist");
    assert.equal(page.focus(), "join");
  } finally {
    Date.now = originalNow;
  }
});

test("an intent expiring during operation issuance cannot apply enrollment", async () => {
  const ticket = barrier();
  const originalNow = Date.now;
  let now = 900;
  let applyCalls = 0;
  Date.now = () => now;
  try {
    const page = harness({
      query: "?size=compact-24",
      send: () => ({kind: "sent", expiresAt: 1_000}),
      save: async (request, current) => {
        assert.equal(current(), true);
        await ticket.pending;
        if (!current()) return {kind: "stale"};
        applyCalls++;
        return saved(request.sizes);
      },
    });
    await settle();
    await page.send();
    const verify = page.verify();
    await settle();
    assert.equal(page.saveCalls().length, 1, "operation issuance started");
    now = 1_100;
    ticket.release();
    await verify;
    assert.equal(applyCalls, 0, "the late ticket did not authorize apply");
    assert.doesNotMatch(page.at("choice-status").textContent, /You've joined/);
    assert.equal(page.at("waitlist-retry").hidden, false);
  } finally {
    Date.now = originalNow;
  }
});

test("a stale enrollment read clears displayed account identity and stops until explicit retry", async () => {
  const page = harness({session: eligible(), enrollment: {kind: "stale"}});
  await settle();
  assert.equal(page.at("account-status").textContent, "");
  assert.equal(page.at("waitlist-retry").hidden, false);
  assert.deepEqual(page.calls.map(([name]) => name), ["session", "read"]);
});

test("all 32 product routes keep their locale navigation and isolate the interactive waitlist", () => {
  const locales = ["", "de/", "es/", "fr/", "it/", "ja/", "zh-hans/", "zh-hant/"];
  const names = new Set();
  const removals = new Set();
  for (const locale of locales) {
    const product = locale + "dots/";
    for (const tail of ["", "compact-24/", "large-72/", "waitlist/"]) {
      const route = dataPath(product + tail + "index.html");
      const html = fs.readFileSync(route, "utf8");
      assert.doesNotMatch(html, /waitlist-mock|preview-name|example\.test|\.chatgpt\.site|waitlist-dialog/, route);
      if (tail === "waitlist/") {
        assert.doesNotMatch(html, /<meta name="robots"/i, route);
        assert.match(html, /<html[^>]* data-note-dots-account data-note-dots-country>/, route);
        assert.match(html, /(?:<!-- NOTE_DOTS_ACCOUNT_RUNTIME -->|<script data-note-dots-account-sha256="[a-f0-9]{64}">)[\s\S]*?<script defer src="\/dots\/waitlist-country-[a-f0-9]{64}\.js">/, route);
        assert.match(html, /id="inline-code"[^>]*autocomplete="one-time-code"/, route);
        assert.match(html, /id="choice-status" role="status" tabindex="-1"/, route);
        assert.match(html, /id="practice-return" href="\/" hidden/, route);
        assert.match(html, /id="account-status" role="status"/, route);
        assert.ok(html.includes('href="/' + product + '"'), route);
        const copy = JSON.parse(html.match(/id="waitlist-copy">([\s\S]*?)<\/script>/)[1]);
        assert.equal(typeof copy.removed, "string", route);
        assert.match(copy.joined, /\{0\}/, route);
        names.add(copy.send);
        removals.add(copy.removed);
      } else {
        const noindex = /<meta name="robots" content="noindex">/;
        if (tail) {
          assert.match(html, noindex, route);
        } else {
          assert.doesNotMatch(html, noindex, route);
        }
        assert.doesNotMatch(html, /data-note-dots-account|\/dots\/waitlist(?:-country-[a-f0-9]{64})?\.js|guide-languages/, route);
        const picker = html.match(/<details id="dots-language-picker"[\s\S]*?<\/details>/)?.[0];
        assert.ok(picker, route + " has a native language disclosure");
        assert.equal([...picker.matchAll(/hreflang=/g)].length, 8, route);
        assert.equal([...picker.matchAll(/aria-current="page"/g)].length, 1, route);
        const size = tail.slice(0, -1);
        assert.ok(html.includes('href="/' + product + "waitlist/" + (size ? "?size=" + size : "") + '"'), route);
      }
      if (!tail || tail === "waitlist/") {
        for (const size of [compact, large]) {
          assert.ok(new RegExp('class="sheet-image-link" aria-label="[^"]+" href="/' + product + size +
            '/"><img[^>]*src="/dots/assets/' + size + '\\.webp"').test(html), route + " links product image " + size);
        }
      } else {
        const size = tail.slice(0, -1);
        assert.ok(html.includes(`href="/dots/assets/${size}.pdf" download="note-dots-${size}.pdf"`), route);
      }
    }
  }
  assert.equal(names.size, 8);
  assert.equal(removals.size, 8);
});

test("changing a size during the authenticated read retires the automatic join", async () => {
  const response = barrier();
  const page = harness({query: "?size=compact-24", read: () => response.pending});
  await settle();
  await page.send();
  const verify = page.verify();
  await settle();
  assert.ok(page.calls.some(([name]) => name === "read"));
  await page.select(1, true);
  await page.select(1, false);
  response.release(read());
  await verify;
  assert.deepEqual(page.saveCalls(), []);
  assert.equal(page.at("join").textContent, "Join waitlist");
  await page.join();
  assert.deepEqual(page.saveCalls()[0][1], {action: "join", sizes: [compact], consentRevision: revision, expectedVersion: null});
});

test("a stale verification shows recovery with no enrollment request", async () => {
  const page = harness({query: "?size=compact-24", verify: () => ({kind: "stale"})});
  await settle();
  await page.send();
  await page.verify();
  assert.equal(page.at("choice-status").textContent, "Account access is unavailable. Open Handpan Theory to recover your saved collection, then try again.");
  assert.equal(page.at("account-status").textContent, "");
  assert.equal(page.focus(), "waitlist-retry");
  assert.deepEqual(page.calls.map(([name]) => name), ["session", "send", "verify"]);
});


function countryHarness(options = {}) {
  return harness({countryAware: true, ...options});
}

function countryRead(sizes, code, version = 1) {
  return read({...row(sizes, version), consentRevision:"note-dots-v6", countryCode: code,
    countryDisclosureRevision: code === null ? null : countryRevision}, {countryDisclosureRevision: countryRevision, consentRevision:"note-dots-v6"});
}

async function chooseCountry(page, value) {
  const field = page.at("waitlist-country");
  field.value = value;
  await field.dispatch("change");
}

test("Country save after Verify retains the verified account and blank selection without writing", async () => {
  const page = countryHarness({query: "?size=compact-24"});
  await settle();
  await agree(page);
  await page.send();
  await page.verify();
  assert.equal(page.saveCalls().length, 0);
  assert.equal(page.at("choice-status").textContent, "Your email is verified.");
  assert.equal(page.at("waitlist-country-error").textContent, "Choose a country to finish joining.");
  assert.equal(page.at("waitlist-country").getAttribute("aria-invalid"), "true");
  assert.equal(page.focus(), "waitlist-country");
  await chooseCountry(page, "CA");
  assert.equal(page.at("waitlist-country").getAttribute("aria-invalid"), null);
  assert.equal(page.saveCalls().length, 0);
  await page.join();
  assert.deepEqual(page.saveCalls().map(([, request]) => request), [{
    action: "join", sizes: [compact], emailOptIn:true, locale:"en", consentRevision: "note-dots-v6", expectedVersion: null,
    countryCode: "CA", countryDisclosureRevision: countryRevision,
  }]);
  assert.equal(page.calls.filter(([name]) => name === "send").length, 1);
});

test("Country blank edits preserve the confirmed signup and Cancel restores its country and sizes", async () => {
  const page = countryHarness({session: eligible(), enrollment: countryRead([compact], "CA")});
  await settle();
  await page.join();
  assert.equal(page.at("waitlist-country").value, "CA");
  await chooseCountry(page, "");
  assert.equal(page.at("join").disabled, false);
  await page.select(1, true);
  await page.join();
  assert.deepEqual(page.saveCalls(), []);
  assert.equal(page.at("choice-status").textContent, "Your saved choices haven’t changed.");
  assert.deepEqual(page.sizes(), [compact, large]);
  await page.at("cancel-choices").dispatch("click");
  assert.deepEqual(page.sizes(), [compact]);
  assert.equal(page.at("waitlist-country").value, "CA");
  assert.equal(page.focus(), "join");
});

test("Country alone can change and leaving explicitly clears country and its disclosure", async () => {
  const page = countryHarness({session: eligible(), enrollment: countryRead([compact], "CA")});
  await settle();
  await page.join();
  await chooseCountry(page, "FR");
  assert.equal(page.at("join").disabled, false);
  await page.join();
  await page.join();
  await page.select(0, false);
  await page.join();
  assert.deepEqual(page.saveCalls().map(([, request]) =>
    [request.expectedVersion, request.countryCode, request.countryDisclosureRevision, request.sizes]), [
    [1, "FR", countryRevision, [compact]],
    [2, null, null, []],
  ]);
});

test("Country legacy null blocks a remaining-sheet save but can leave", async () => {
  const page = countryHarness({session: eligible(), enrollment: countryRead([compact], null)});
  await settle();
  await page.join();
  await page.select(1, true);
  await page.join();
  assert.equal(page.saveCalls().length, 0);
  assert.equal(page.focus(), "waitlist-country");
  await page.select(0, false);
  await page.select(1, false);
  await page.join();
  assert.deepEqual(page.saveCalls().map(([, request]) => [request.sizes, request.countryCode]), [[[], null]]);
});

test("Country server rejection preserves the draft and waits for an explicit corrected Save", async () => {
  const page = countryHarness({session: eligible(), enrollment: countryRead([compact], "CA"),
    save: request => request.countryCode === "FR" ? {kind: "invalid-country"} :
      {kind: "saved", row: countryRead(request.sizes, request.countryCode, 2).row}});
  await settle();
  await page.join();
  await page.select(1, true);
  await chooseCountry(page, "FR");
  await page.join();
  assert.equal(page.focus(), "waitlist-country");
  assert.equal(page.at("waitlist-country").getAttribute("aria-invalid"), "true");
  assert.deepEqual(page.sizes(), [compact, large]);
  assert.equal(page.saveCalls().length, 1);
  assert.equal(page.at("join").disabled, true, "a rejected value cannot be submitted again");
  await page.join();
  assert.equal(page.saveCalls().length, 1);
  await chooseCountry(page, "US");
  assert.equal(page.at("join").disabled, false);
  await chooseCountry(page, "FR");
  assert.equal(page.at("join").disabled, true);
  assert.equal(page.at("waitlist-country").getAttribute("aria-invalid"), "true");
  await chooseCountry(page, "US");
  assert.equal(page.at("waitlist-country").getAttribute("aria-invalid"), null);
  assert.equal(page.saveCalls().length, 1);
  await page.join();
  assert.equal(page.saveCalls().length, 2);
});

test("Country mixed capabilities enter reload recovery before enrollment mutation", async () => {
  const page = countryHarness({session: eligible(), enrollment: read(), query: "?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  await page.join();
  assert.deepEqual(page.saveCalls(), []);
  assert.equal(page.at("waitlist-update").hidden, false);
});


test("Country acknowledgment must match the submitted code before showing success", async () => {
  const page = countryHarness({session: eligible(), enrollment: countryRead([compact], "CA"),
    save: request => ({kind: "saved", row: countryRead(request.sizes, "CA", 2).row})});
  await settle();
  await page.join();
  await chooseCountry(page, "FR");
  await page.join();
  assert.equal(page.at("choice-status").textContent, "Couldn't confirm your waitlist changes. Try again.");
  assert.equal(page.at("practice-return").hidden, true);
  assert.equal(page.at("waitlist-country").value, "FR");
});


test("Country uncertain save retries only after reading the current version", async () => {
  for (const changed of [false, true]) {
    const starting = countryRead([compact], "CA");
    const winner = countryRead([large], "US", 2);
    let reads = 0;
    let writes = 0;
    const page = countryHarness({session: eligible(),
      read: () => (++reads > 1 && changed ? winner : starting),
      save: request => ++writes === 1 ? {kind: "uncertain"}
        : {kind: "saved", row: countryRead(request.sizes, request.countryCode, 2).row}});
    await settle();
    await page.join();
    await chooseCountry(page, "FR");
    await page.join();
    await page.join();
    assert.deepEqual(page.calls.map(([name]) => name),
      changed ? ["session", "read", "save", "read"] : ["session", "read", "save", "read", "save"]);
    assert.equal(page.at("waitlist-country").value, changed ? "US" : "FR");
    assert.deepEqual(page.sizes(), [changed ? large : compact]);
  }
});

test("Country waitlist analytics counts only acknowledged enrollments", async () => {
  const events = [];
  const analytics = {joined: (...args) => events.push(args)};
  const first = countryHarness({query: "?size=compact-24", analytics});
  await settle();
  await agree(first);
  await first.send();
  await first.verify();
  assert.deepEqual(events, [], "blank Country blocks the verified signup");
  await chooseCountry(first, "HK");
  await first.join();
  assert.deepEqual(events, [[]], "one acknowledged join without delivery-country payload");

  const returning = countryHarness({session: eligible(), analytics,
    enrollment: countryRead([], null, 9)});
  await settle();
  assert.deepEqual(events, [[]], "existing row read does not count");
  await returning.select(0, true);
  await chooseCountry(returning, "CN");
  await agree(returning);
  await Promise.all([returning.join(), returning.join()]);
  assert.equal(returning.saveCalls().length, 1);
  assert.deepEqual(events, [[], []], "explicit rejoin counts once");
  await returning.join();
  await returning.select(0, false);
  await returning.join();
  assert.deepEqual(events, [[], []], "leaving is not a conversion");

  const blocked = countryHarness({session: eligible(), query: "?size=compact-24",
    analytics: {joined: () => { throw Error("blocked"); }}});
  await settle();
  await chooseCountry(blocked, "HK");
  await agree(blocked);
  await blocked.join();
  assert.match(blocked.at("choice-status").textContent, /You've joined/);
});
test("Country waitlist analytics uses only the canonical safe route and Practice consent defaults", () => {
  const {startWaitlistAnalytics} = require("../dots/waitlist-analytics.js");
  for (const [url, webdriver] of [
    ["file:///dots/waitlist/index.html", false],
    ["https://handpan-cards-dev.pages.dev/dots/waitlist/", false],
    ["https://localhost/dots/waitlist/", false],
    ["https://handpantheory.com/dots/waitlist/", true],
    ["https://handpantheory.com/account/email@example.test", false],
    ["https://handpantheory.com/dots/waitlist/?q=synthetic-canary", false],
    ["https://handpantheory.com/dots/waitlist/#synthetic-canary", false],
    ["https://handpantheory.com/dots/waitlist/?size=unknown", false],
    ["https://handpantheory.com/dots/waitlist/?size=compact-24&size=large-72", false],
  ]) {
    const window = {location: new URL(url), navigator: {webdriver}};
    assert.equal(startWaitlistAnalytics({window, document: {}}), undefined);
    assert.equal(window.dataLayer, undefined);
  }
  const window = {location: new URL("https://handpantheory.com/fr/dots/waitlist/?size=compact-24"),
    navigator: {webdriver: false}};
  const scripts = [];
  const document = {referrer: "https://example.net/email@example.test?secret=code", createElement: () => ({}),
    head: {appendChild: script => scripts.push(script)}};
  const analytics = startWaitlistAnalytics({window, document});
  analytics.joined({ignored: "private"});
  const calls = window.dataLayer.map(args => Array.from(args));
  assert.deepEqual(calls.map(([command, name]) => [command, name instanceof Date ? "date" : name]), [
    ["consent", "default"], ["consent", "default"], ["js", "date"], ["config", "G-QTYWB2HSSV"],
    ["event", "page_view"], ["event", "note_dots_waitlist_join"],
  ]);
  assert.equal(calls[0][2].analytics_storage, "granted");
  assert.equal(calls[1][2].analytics_storage, "denied");
  assert.ok(calls[1][2].region.includes("GB"));
  assert.equal(calls[3][2].send_page_view, false);
  assert.equal(calls[3][2].allow_google_signals, false);
  assert.equal(calls[3][2].allow_ad_personalization_signals, false);
  assert.deepEqual(calls[4][2], {page_location: "https://handpantheory.com/fr/dots/waitlist/", page_referrer: "https://example.net"});
  assert.deepEqual(calls[5][2], calls[4][2]);
  assert.deepEqual(scripts.map(script => script.src), ["https://www.googletagmanager.com/gtag/js?id=G-QTYWB2HSSV"]);
});

async function agree(page, value = true) {
  const field = page.at("opt-in");
  field.checked = value;
  await field.dispatch("change", true);
}

test("ND-OPT-IN requires explicit agreement before either signup path and binds the verified choice", async () => {
  const spec = require("./fixtures/note-dots-opt-in.json");
  for (const session of [signedOut, eligible()]) {
    const page = countryHarness({session, query:"?size=compact-24"});
    await settle();
    await chooseCountry(page, "CA");
    assert.equal(page.at("opt-in").checked, false);
    await page.send();
    await page.join();
    assert.equal(page.calls.some(([name]) => ["send","save"].includes(name)), false);
    await agree(page);
    if (session === signedOut) {
      await page.send();
      await agree(page, false);
      await page.verify();
      assert.equal(page.saveCalls().length, 0);
      await agree(page);
      await page.send();
      await page.verify();
    } else await page.join();
    assert.deepEqual(page.saveCalls().map(call=>call[1]), [spec.requests.join]);
  }
});

async function checkRestrictedWithdrawal(page) {
  const attempts = page.saveCalls().length;
  assert.match(page.at("choice-status").textContent, /no longer/);
  await page.select(0, true);
  await chooseCountry(page, "CA");
  await agree(page);
  const disabled = page.at("join").disabled;
  page.at("join").disabled = false;
  await page.join();
  assert.equal(page.saveCalls().length, attempts, "a restricted withdrawal cannot rejoin");
  assert.equal(disabled, true);
  assert.equal(page.at("opt-in").disabled, true);
  assert.match(page.at("choice-status").textContent, /no longer/);
  page.replace(eligible(), countryRead([], null, 2));
  await settle();
  await page.select(0, true);
  await chooseCountry(page, "CA");
  assert.equal(page.at("join").disabled, true);
  await agree(page);
  assert.equal(page.at("join").disabled, false);
}

test("ND-MANAGE sign-in never enrolls and closed intake still permits a legacy withdrawal", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  await page.at("manage-only").dispatch("click");
  await page.send();
  await page.verify();
  assert.ok(page.calls.some(([name])=>name==="verify"));
  assert.deepEqual(page.saveCalls(), []);
  const former = countryHarness({query:"?size=compact-24", enrollment:countryRead([], null)});
  await settle();
  await chooseCountry(former, "CA");
  await agree(former);
  await former.send();
  await former.verify();
  assert.equal(former.at("opt-in").checked, false, "a previous withdrawal resets signup consent");
  assert.deepEqual(former.saveCalls(), []);
  const enrollment = countryRead([compact], "CA");
  enrollment.open = false;
  enrollment.row.consentRevision = "note-dots-v5";
  const returning = countryHarness({session:eligible(), enrollment});
  await settle();
  await returning.join();
  await returning.select(0, false);
  await returning.join();
  assert.deepEqual(returning.saveCalls().map(call=>call[1]), [{...require("./fixtures/note-dots-opt-in.json").requests.remove,expectedVersion:1}]);
  await checkRestrictedWithdrawal(returning);
});

// Confirmation delivery uses an injected private RPC and an in-memory outbox.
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

test("ND-EXPIRED signup restarts with fresh permission before a new code", async () => {
  const page = countryHarness({query:"?size=compact-24", verify:()=>({kind:"expired"})});
  await settle();
  await chooseCountry(page, "CA");
  await agree(page);
  await page.send();
  await page.verify();
  assert.equal(page.at("inline-resend").hidden, true);
  assert.equal(page.focus(), "opt-in");
  assert.equal(page.at("opt-in").checked, false);
  assert.equal(page.at("inline-submit").disabled, true);
  await agree(page);
  await page.at("inline-sign-in").dispatch("submit");
  assert.equal(page.calls.filter(([name])=>name==="send").length, 2);
  assert.equal(page.focus(), "inline-code");
});

test("ND-DELAYED expiry during lookup disables Join until fresh permission", async () => {
  const original = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const page = countryHarness({query:"?size=compact-24", send:()=>({kind:"sent",expiresAt:2000}),
      read:()=>{ now = 2000; return read(null,{consentRevision:"note-dots-v6",countryDisclosureRevision:countryRevision}); }});
    await settle();
    await chooseCountry(page, "CA");
    await agree(page);
    await page.send();
    await page.verify();
    await page.join();
    assert.equal(page.saveCalls().length, 0);
    assert.equal(page.at("opt-in").checked, false);
    assert.equal(page.at("join").disabled, true);
    assert.equal(page.focus(), "opt-in");
  } finally { Date.now = original; }
});

test("ND-CLOSURE positive edit refusal still permits withdrawal directly and on retry", async () => {
  for (const reason of ["closed","stale-consent"]) for (const retry of [false, true]) {
    let reads = 0;
    const page = countryHarness({session:eligible(),
      read:()=>({...countryRead([compact],"CA"), open:++reads === 1 || reason !== "closed",
        consentRevision: reads > 1 && reason === "stale-consent" ? "note-dots-v7" : "note-dots-v6"}),
      save:()=>({kind:retry ? "uncertain":reason,consentRevision:"note-dots-v7"})});
    await settle();
    await page.join();
    await chooseCountry(page, "FR");
    await page.join();
    if (retry) await page.join();
    assert.equal(page.at("join").disabled, false);
    await page.join();
    await page.select(0, false);
    await page.join();
    assert.deepEqual(page.saveCalls().map(([,req])=>req.sizes), [[compact],[]]);
  }
});

test("ND-RESEND expired signup cannot extend permission before verification", async () => {
  const original = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    for (const late of [false, true]) {
      now = 1000;
      let sends = 0;
      const page = countryHarness({query:"?size=compact-24",send:()=>{
        if (++sends === 2) now = 601000;
        return {kind:"sent",expiresAt:now+600000};
      }});
      await settle();
      await chooseCountry(page, "CA");
      await agree(page);
      await page.send();
      now = late ? 600999 : 601000;
      await page.at("inline-resend").dispatch("click");
      assert.equal(sends, late ? 2 : 1);
      assert.equal(page.at("opt-in").checked, false);
      assert.equal(page.focus(), "opt-in");
      assert.equal(page.at("inline-resend").hidden, true);
      assert.deepEqual(page.saveCalls(), []);
    }
  } finally { Date.now = original; }
});

test("ND-REMOVE versioned withdrawal accepts changed wording but never a mismatched receipt", async () => {
  for (const retry of [false,true]) for (const mismatch of ["","version","sizes"]) {
    let attempts = 0;
    const page = countryHarness({session:eligible(),
      enrollment:{...countryRead([compact],"CA"),consentRevision:"note-dots-v7"},
      save:()=>{
        if (++attempts === 1 && retry) return {kind:"uncertain"};
        const row = countryRead(mismatch==="sizes"?[compact]:[],null,mismatch==="version"?3:2).row;
        return {kind:"saved",row:{...row,consentRevision:"note-dots-v7"}};
      }});
    await settle();
    await page.join();
    await page.select(0,false);
    await page.join();
    if (retry) await page.join();
    assert.equal(attempts,retry?2:1);
    assert.equal(page.at("choice-status").textContent.includes("no longer"),!mismatch);
    if (!mismatch) await checkRestrictedWithdrawal(page);
  }
  for (const changedAt of ["retry", "receipt", "conflict"]) {
    let writes = 0, reads = 0;
    const page = countryHarness({session:eligible(),
      read:()=> writes >= (changedAt === "retry" ? 2 : 1) ? countryRead([],null,2)
        : {...countryRead([compact],"CA"), open:++reads !== 2 || changedAt !== "retry"},
      save:()=>{
        if (++writes === 1 && changedAt === "retry") return {kind:"uncertain"};
        const row = countryRead([],null,2).row;
        if (changedAt !== "retry") row.consentRevision = "note-dots-v7";
        return {kind:changedAt === "conflict" ? "conflict" : "saved",row};
      }});
    await settle();
    await page.join();
    await page.select(0,false);
    await page.join();
    if (changedAt === "retry") await page.join();
    await checkRestrictedWithdrawal(page);
  }
});

test("ND-RESTORE refuses restored checkbox state before either signup path", async () => {
  const failures = [];
  for (const session of [signedOut, eligible()]) {
    const out = session === signedOut;
    for (const probe of ["mount", "country", "pageshow", "persisted", "direct", "synthetic",
      "country-choice-form", "inline-sign-in"]) {
      const verified = eligible();
      const page = countryHarness({session, query:"?size=compact-24", restored:probe === "mount", verify:()=>verified});
      await settle();
      const opt = page.at("opt-in");
      const button = page.at(out ? "inline-submit" : "join");
      const startup = out ? [["session"]] : [["session"], ["read", session.scope]];
      const expected = probe === "persisted" ? startup.concat(startup) : [...startup];
      const forceSubmit = () => {
        button.disabled = false;
        return out ? page.at("inline-sign-in").dispatch("submit") : page.join();
      };
      if (probe === "pageshow" || probe === "persisted") {
        opt.checked = true;
        await page.event("pageshow", {persisted:probe === "persisted"});
      }
      const initial = opt.checked;
      if (probe !== "persisted") assert.deepEqual(page.sizes(), [compact]);
      else await page.select(0, true);
      if (out) page.at("inline-email").value = email;
      if (probe === "country") opt.checked = true;
      await chooseCountry(page, "CA");
      if (probe === "direct" || probe === "synthetic") opt.checked = true;
      if (probe === "synthetic") await opt.dispatch("change");
      if (probe === "country-choice-form" || probe === "inline-sign-in") {
        await agree(page);
        assert.equal(button.disabled, false);
        page.at(probe).dispatch("reset");
        const immediate = forceSubmit();
        await immediate;
        await settle();
      }
      const before = {checked:opt.checked, disabled:button.disabled};
      await forceSubmit();
      try {
        assert.deepEqual(page.calls, expected);
        assert.equal(initial, false);
        if (probe !== "direct") assert.deepEqual(before, {checked:false, disabled:true});
        assert.equal(opt.checked, false);
        assert.equal(button.disabled, true);
        await agree(page);
        assert.equal(button.disabled, false);
        if (out) {
          await page.send();
          await page.verify();
          expected.push(["send", email], ["verify", email, "123456"], ["read", verified.scope]);
        } else await page.join();
        const scope = out ? verified.scope : session.scope;
        assert.deepEqual(page.calls, [...expected, ["save", scope, spec.requests.join]]);
        assert.equal(page.calls.at(-2)[1], scope);
        assert.equal(page.calls.at(-1)[1], scope);
        assert.equal(opt.checked, false);
      } catch (error) {
        failures.push([session.kind, probe, error.stack]);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("ND-FRESH retires old signup work and keeps independent management available", async () => {
  const query = "?size=compact-24";
  const absent = read(null, {consentRevision:"note-dots-v6", countryDisclosureRevision:countryRevision});
  async function signup(options = {}) {
    const page = countryHarness({query, ...options});
    await settle();
    await chooseCountry(page, "CA");
    await agree(page);
    return page;
  }
  const names = page => page.calls.map(([name])=>name);
  for (const stage of ["send", "verify", "read", "save"]) {
    const gate = barrier();
    let current;
    const page = await signup({[stage]:(...args)=>{ current = args.at(-1); return gate.pending; }});
    const sending = page.send();
    if (stage !== "send") await sending;
    const pending = stage === "send" ? sending : page.verify();
    await settle();
    assert.equal(current(), true, stage);
    if (stage === "verify") {
      page.replace(eligible("another@example.test"), absent);
      await settle();
    } else if (stage === "save") {
      page.adopt(eligible());
      page.at("inline-sign-in").dispatch("reset");
    } else {
      await agree(page, false);
      await agree(page);
    }
    assert.equal(current(), false, stage);
    gate.release({send:{kind:"sent"}, verify:eligible(), read:absent, save:{kind:"uncertain"}}[stage]);
    await pending;
    await settle();
    assert.equal(current(), false, stage);
    assert.deepEqual(names(page), {
      send:["session","send"], verify:["session","send","verify","session","read"],
      read:["session","send","verify","read"], save:["session","send","verify","read","save","session","read"],
    }[stage]);
    assert.equal(page.at("opt-in").disabled, false);
    if (stage === "save") assert.deepEqual(page.saveCalls()[0][1], spec.requests.join);
  }

  const fresh = await signup();
  fresh.at("country-choice-form").dispatch("reset");
  await agree(fresh);
  await settle();
  assert.equal(fresh.at("opt-in").checked, true);
  await fresh.send();
  await fresh.verify();
  assert.deepEqual(fresh.saveCalls().map(([,request])=>request), [spec.requests.join]);

  const original = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const expired = await signup({send:()=>({kind:"sent",expiresAt:1000})});
    await expired.send();
    assert.equal(expired.at("opt-in").checked, false);
    await expired.verify();
    assert.deepEqual(names(expired), ["session","send"]);
    for (const deadline of [2000, 601000]) {
      now = 1000;
      const gate = barrier();
      let reads = 0;
      const retry = await signup({send:()=>({kind:"sent", expiresAt:deadline === 2000 ? 2000 : 900000}),
        read:()=>++reads === 1 ? absent : gate.pending, save:()=>({kind:"uncertain"})});
      await retry.send();
      await retry.verify();
      const pending = retry.join();
      await settle();
      assert.equal(reads, 2);
      now = deadline;
      gate.release(absent);
      await pending;
      await settle();
      assert.equal(retry.at("opt-in").checked, false);
      assert.deepEqual(retry.saveCalls().map(([,request])=>request), [spec.requests.join]);
      assert.equal(names(retry).filter(name=>name === "verify").length, 1);
    }

    const manage = countryHarness({query});
    await settle();
    await manage.at("manage-only").dispatch("click");
    await manage.send();
    now += 600000;
    await manage.verify();
    await manage.at("inline-resend").dispatch("click");
    await manage.verify();
    assert.deepEqual(names(manage), ["session","send","send","verify","read"]);
  } finally { Date.now = original; }

  let attempts = 0;
  const former = await signup({enrollment:countryRead([], null), verify:()=>++attempts === 1 ? {kind:"error"} : eligible()});
  await former.send();
  await former.verify("654321");
  await former.verify();
  assert.deepEqual(names(former), ["session","send","verify","verify","read"]);
  assert.equal(former.at("opt-in").checked, false);
  await former.select(0, true);
  await chooseCountry(former, "CA");
  await agree(former);
  await former.join();
  assert.deepEqual(former.saveCalls().map(([,request])=>request), [{...spec.requests.join, expectedVersion:1}]);

  for (const remove of [false,true]) {
    const enrollment = countryRead([compact], "CA");
    enrollment.row.consentRevision = "note-dots-v5";
    const legacy = countryHarness({session:eligible(), enrollment});
    await settle();
    await legacy.join();
    await legacy.at("cancel-choices").dispatch("click");
    assert.deepEqual(legacy.saveCalls(), []);
    await legacy.join();
    await legacy.select(0, false);
    if (!remove) {
      await legacy.select(1, true);
      await chooseCountry(legacy, "FR");
    }
    await legacy.join();
    assert.deepEqual(legacy.saveCalls().map(([,request])=>request),
      [remove ? {...spec.requests.remove, expectedVersion:1} : spec.requests.edit]);
  }
});

test("ND-OPT-RESET explains why an email edit clears the consent tick", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  const note = page.at("opt-reset");
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  await agree(page);
  assert.equal(page.at("opt-in").checked, true);
  assert.equal(page.at("inline-submit").disabled, false);
  page.at("inline-email").value = "other@example.com";
  await page.at("inline-email").dispatch("input");
  assert.equal(page.at("opt-in").checked, false);
  assert.equal(page.at("inline-submit").disabled, true);
  assert.equal(note.hidden, false);
  assert.match(note.textContent, /tick .*again/i);
  await agree(page);
  assert.equal(note.hidden, true);
  assert.equal(note.textContent, "");
});

test("ND-OPT-RESET says why Send cleared the tick when the email changed without an input event", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  await agree(page);
  page.at("inline-email").value = "other@example.com";
  await page.at("inline-sign-in").dispatch("submit");
  assert.equal(page.at("opt-in").checked, false);
  assert.equal(page.at("opt-reset").hidden, false);
  assert.match(page.at("opt-reset").textContent, /tick .*again/i);
});

test("ND-OPT-RESET says why an email edit cleared the tick during an in-flight Send", async () => {
  const gate = barrier();
  const page = countryHarness({query:"?size=compact-24", send:() => gate.pending});
  await settle();
  await chooseCountry(page, "CA");
  await agree(page);
  const sending = page.send();
  await settle();
  page.at("inline-email").value = "other@example.com";
  await page.at("inline-email").dispatch("input");
  assert.equal(page.at("opt-in").checked, false);
  assert.equal(page.at("opt-reset").hidden, false);
  assert.match(page.at("opt-reset").textContent, /tick .*again/i);
  gate.release({kind:"sent"});
  await sending;
  assert.equal(page.at("opt-reset").hidden, false);
});

test("ND-OPT-RESET stays silent when consent was given before any email", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  await agree(page);
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  assert.equal(page.at("opt-in").checked, true);
  assert.equal(page.at("opt-reset").hidden, true);
});

test("ND-OPT-RESET ignores an email edit in manage-only mode", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  await agree(page);
  await page.at("manage-only").dispatch("click", true);
  page.at("inline-email").value = "other@example.com";
  await page.at("inline-email").dispatch("input");
  assert.equal(page.at("opt-reset").hidden, true);
});

test("ND-PAGESHOW a normal pageshow keeps a real tick and a sent code", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  await agree(page);
  await page.event("pageshow", {persisted:false});
  assert.equal(page.at("opt-in").checked, true);
  await page.send();
  assert.equal(page.at("inline-submit").textContent, "Verify code");
  await page.event("pageshow", {persisted:false});
  assert.equal(page.at("opt-in").checked, true);
  assert.equal(page.at("inline-submit").textContent, "Verify code");
  assert.equal(page.at("inline-code-step").hidden, false);
  assert.equal(page.calls.filter(([name])=>name==="send").length, 1);
});

test("ND-OPT-RESET hides the explanation when the form resets", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  await agree(page);
  page.at("inline-email").value = "other@example.com";
  await page.at("inline-email").dispatch("input");
  assert.equal(page.at("opt-reset").hidden, false);
  await page.event("pagehide");
  assert.equal(page.at("opt-reset").hidden, true);
  assert.equal(page.at("opt-reset").textContent, "");
});

test("ND-TRANSLATED rewriting the page language after the tick keeps consent and sends the served locale once", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  await agree(page);
  page.setLang("de");
  await page.send();
  assert.equal(page.at("opt-in").checked, true);
  assert.equal(page.calls.filter(([name])=>name==="send").length, 1);
  await page.verify();
  assert.equal(page.saveCalls()[0][1].locale, "en");
});

test("ND-TRANSLATED consent still fails when the email changes after the language is rewritten", async () => {
  const page = countryHarness({query:"?size=compact-24"});
  await settle();
  await chooseCountry(page, "CA");
  page.at("inline-email").value = email;
  await page.at("inline-email").dispatch("input");
  await agree(page);
  page.setLang("de");
  page.at("inline-email").value = "other@example.com";
  await page.at("inline-email").dispatch("input");
  assert.equal(page.at("opt-in").checked, false);
  await page.send();
  assert.equal(page.calls.filter(([name])=>name==="send").length, 0);
});
