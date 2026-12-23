"use strict";

function mountWaitlist({window, document, account, analytics}) {
  const element = id => document.getElementById(id);
  const opt = element("opt-in");
  const manage = element("manage-only");
  const locale = document.documentElement.lang;
  let managing = false;
  let intakeClosed = false;
  const choices = element("country-choice-form");
  const country = element("waitlist-country");
  const countryError = element("waitlist-country-error");
  const update = element("waitlist-update");
  if (!opt || !manage || !choices || !country || !countryError || !update) {
    const legacyStatus = element("choice-status");
    const legacyCopy = element("waitlist-copy");
    if (legacyStatus && legacyCopy) legacyStatus.textContent = JSON.parse(legacyCopy.textContent).new_terms;
    return;
  }
  const boxes = [...choices.querySelectorAll('input[name="size"]')];
  const signIn = element("inline-sign-in");
  const email = element("inline-email");
  const code = element("inline-code");
  const submit = element("inline-submit");
  const resend = element("inline-resend");
  const changeEmail = element("inline-change-email");
  const join = element("join");
  const cancel = element("cancel-choices");
  const retry = element("waitlist-retry");
  const disclosure = element("waitlist-disclosure");
  const choiceStatus = element("choice-status");
  const signInStatus = element("inline-status");
  const copy = JSON.parse(element("waitlist-copy").textContent);
  const text = (key, ...values) => copy[key].replace(/\{(\d+)\}/g, (_, index) => values[index]);
  const names = {"compact-24": "Compact 24", "large-72": "Large 72"};
  const codeLifetime = 10 * 60_000;
  const currentRevision = choices.dataset.consentRevision;
  const countryRevision = choices.dataset.countryDisclosureRevision;
  const countryCodes = new Set(Array.from(country.options, item => item.value).filter(Boolean));
  const disclosures = new Map([[currentRevision, text("availability")]]);
  const validSizes = sizes => Array.isArray(sizes) && sizes.every(size => Object.hasOwn(names, size))
    && new Set(sizes).size === sizes.length;
  const validRow = row => !!row && validSizes(row.sizes) && Number.isSafeInteger(row.version)
    && row.version > 0 && typeof row.consentRevision === "string" && !!row.consentRevision
    && (row.countryCode === null ? row.countryDisclosureRevision === null
      : row.sizes.length > 0 && countryCodes.has(row.countryCode) && typeof row.countryDisclosureRevision === "string");
  const selected = () => boxes.filter(box => box.checked).map(box => box.value);
  const select = sizes => { for (const box of boxes) box.checked = sizes.includes(box.value); };
  const sameSizes = (first, second) => first.length === second.length && first.every(size => second.includes(size));
  const sheetNames = sizes => sizes.length > 1 ? text("two_sizes", ...sizes.map(size => names[size])) : names[sizes[0]];
  const query = new URLSearchParams(window.location.search).getAll("size");
  select(query.length === 1 ? query : []);

  let generation = 0;
  let present = true;
  let phase = "checking";
  let busy = "";
  let blocked = "";
  let editing = false;
  let confirmedForReturn = false;
  let accountScope;
  let displayedEmail = "";
  let confirmed = null;
  let challenge;
  let pendingJoin;
  let rejectedCountry;
  let readBeforeSave = false;
  let displayedRevision = currentRevision;

  const stillCurrent = () => {
    const started = ++generation;
    return () => present && generation === started;
  };
  const invoke = async operation => {
    try {
      return await operation();
    } catch {
      return {kind: "unavailable"};
    }
  };

  function render() {
    const draft = selected();
    const active = !!confirmed?.sizes.length;
    const signedIn = phase === "ready";
    const signedOut = phase === "signed-out";
    element("practice-return").hidden = !signedIn || !active || !confirmedForReturn ||
      editing || !!busy || !!blocked || confirmed.consentRevision !== displayedRevision;
    for (const box of boxes) {
      box.disabled = phase === "checking" || !!blocked || busy === "save" || (active && !editing);
    }
    element("choice-legend").textContent = text(editing ? "edit_legend" : active ? "saved_legend" : "choose");
    element("join-controls").hidden = !signedIn;
    element("account-status").textContent = signedIn ? text("signed_in", displayedEmail) : "";
    element("clear-choices-note").hidden = !(editing && draft.length === 0);
    join.textContent = text(editing ? "save" : active ? "modify" : "join");
    element("opt-row").hidden = active || managing;
    opt.disabled = active || managing || !!blocked || phase === "checking" || busy === "save";
    if (active || managing) opt.checked = false;
    manage.hidden = !!challenge;
    manage.disabled = !!busy;
    manage.textContent = text(managing ? "cancel" : "manage_only");
    element("sign-in-title").textContent = text(managing ? "manage_title" : "sign_in");
    const unchanged = editing && sameSizes(draft, confirmed.sizes) && country.value === (confirmed.countryCode ?? "")
      && (!draft.length || confirmed.countryCode === null || confirmed.countryDisclosureRevision === countryRevision);
    const rejected = draft.length && country.value === rejectedCountry;
    join.disabled = !!blocked || !!busy || !!rejected || (editing ? unchanged || (intakeClosed && !!draft.length) : !active && (!draft.length || !opt.checked));
    country.disabled = phase === "checking" || !!blocked || busy === "save" || (active && !editing);
    update.hidden = blocked !== "update";
    cancel.hidden = !editing;
    cancel.disabled = busy === "save";
    retry.hidden = blocked !== "unavailable" && blocked !== "read";
    const recovery = element("waitlist-recovery");
    if (recovery) recovery.hidden = blocked !== "unavailable";

    signIn.hidden = !signedOut;
    element("inline-email-step").hidden = !!challenge;
    email.required = !challenge;
    element("inline-code-step").hidden = !challenge;
    code.required = !!challenge;
    resend.hidden = changeEmail.hidden = !challenge;
    resend.disabled = !!busy;
    changeEmail.disabled = false;
    submit.textContent = text(challenge ? "verify" : managing ? "manage_send" : "send");
    submit.disabled = !!busy || !!blocked || (!managing && !opt.checked) || (challenge ? challenge.expired : !managing && !draft.length);
    element("inline-intent").textContent = managing ? text("manage_hint") : challenge ? text("code_intent", sheetNames(challenge.sizes)) : text("disclosure");
  }

  function describeRow() {
    choiceStatus.textContent = !confirmed ? "" : confirmed.sizes.length
      ? text("joined", sheetNames(confirmed.sizes)) : text("removed");
  }

  function clearCountryError() {
    country.removeAttribute("aria-invalid");
    countryError.hidden = true;
    countryError.textContent = "";
  }

  function showCountryError(message, verified = false) {
    country.setAttribute("aria-invalid", "true");
    countryError.hidden = false;
    countryError.textContent = text(message);
    choiceStatus.textContent = editing ? text("country_unchanged") : verified ? text("country_verified") : "";
    render();
    country.focus();
  }

  function showUpdate(focus) {
    blocked = "update";
    busy = "";
    clearCountryError();
    render();
    if (focus) update.focus();
  }

  function showRow(row) {
    confirmed = row;
    if (row) opt.checked = false;
    editing = false;
    rejectedCountry = undefined;
    if (row) {
      select(row.sizes);
      country.value = row.countryCode ?? "";
    }
    clearCountryError();
    describeRow();
  }

  function clearCode() {
    challenge = undefined;
    code.value = "";
    signInStatus.textContent = "";
  }

  function showUnavailable() {
    busy = "";
    phase = "unavailable";
    blocked = "unavailable";
    clearCode();
    email.value = "";
    choiceStatus.textContent = text("unavailable");
    render();
  }

  function recoverAfterScopeLoss() {
    reset();
    showUnavailable();
    retry.focus();
  }

  function showConsent(revision, focus) {
    if (revision === displayedRevision && disclosures.has(revision)) return true;
    const wording = disclosures.get(revision);
    blocked = wording ? "" : "consent";
    if (wording) {
      displayedRevision = revision;
      disclosure.textContent = wording;
    }
    choiceStatus.textContent = text(wording ? "review_terms" : "new_terms");
    disclosure.hidden = false;
    render();
    if (focus) disclosure.focus();
    return false;
  }

  async function readRow(session, current, intent) {
    if (!current()) return;
    phase = "ready";
    displayedEmail = session.email;
    accountScope = session.scope;
    email.value = "";
    clearCode();
    busy = "read";
    pendingJoin = intent;
    render();
    const result = await invoke(() => account.readEnrollment(session.scope, current));
    if (!current()) return;
    busy = "";
    const mayJoin = !!pendingJoin;
    pendingJoin = undefined;
    if (result?.kind === "stale") return recoverAfterScopeLoss();
    if (result?.kind === "update" || (result?.kind === "ready" && result.countryDisclosureRevision !== countryRevision)) {
      return showUpdate(!!intent);
    }
    if (result?.kind !== "ready" || !(result.row === null || validRow(result.row))
        || typeof result.open !== "boolean" || typeof result.consentRevision !== "string") {
      blocked = "read";
      choiceStatus.textContent = text("read_failed");
      render();
      if (intent) retry.focus();
      return;
    }
    readBeforeSave = false;
    showRow(result.row);
    managing = false;
    intakeClosed = !result.open;
    if (result.row?.sizes.length && (intakeClosed || result.consentRevision !== currentRevision)) {
      intakeClosed = true;
      choiceStatus.textContent += " " + text("clear_note");
      render();
      return;
    }
    if (!result.open) {
      blocked = "closed";
      choiceStatus.textContent = text("closed");
      render();
      if (intent) choiceStatus.focus();
      return;
    }
    if (!showConsent(result.consentRevision, !!intent)) return;
    confirmedForReturn = true;
    render();
    if (intent && result.row) choiceStatus.focus();
    if (intent && !result.row) {
      if (!mayJoin || !validIntent(intent)) {
        opt.checked = false;
        render();
        join.focus();
        return;
      }
      if (intent.revision !== displayedRevision) {
        choiceStatus.textContent = text("review_terms");
        disclosure.hidden = false;
        disclosure.focus();
        return;
      }
      const expired = () => Date.now() >= intent.expiresAt;
      if (expired()) {
        opt.checked = false;
        choiceStatus.textContent = text("code_expired");
        render();
        opt.focus();
        return;
      }
      const canSave = () => current() && !expired() && validIntent(intent);
      await save({action: "join", sizes: intent.sizes, consentRevision: intent.revision, expectedVersion: null}, canSave, true);
      if (current() && busy === "save" && expired()) recoverAfterScopeLoss();
    }
  }

  const ready = session => session?.kind === "ready" && typeof session.email === "string"
    && !!session.email && session.scope !== undefined && session.scope !== null;

  async function refresh() {
    const current = stillCurrent();
    const session = await invoke(() => account.session());
    if (!current()) return;
    if (ready(session)) return readRow(session, current);
    if (session?.kind === "signed-out") {
      phase = "signed-out";
      render();
    } else showUnavailable();
  }

  function reset() {
    ++generation;
    phase = "checking";
    opt.checked = managing = intakeClosed = false;
    busy = blocked = displayedEmail = "";
    editing = false;
    confirmed = null;
    confirmedForReturn = false;
    pendingJoin = undefined;
    readBeforeSave = false;
    rejectedCountry = undefined;
    accountScope = undefined;
    email.value = "";
    clearCode();
    select([]);
    country.value = "";
    clearCountryError();
    choiceStatus.textContent = "";
    disclosure.hidden = true;
    render();
  }

  function resetAndRefresh() {
    reset();
    if (present) return refresh();
  }

  function showClosedIntake() {
    intakeClosed = true;
    if (confirmed?.sizes.length) {
      choiceStatus.textContent += " " + text("clear_note");
    } else {
      blocked = "closed";
      choiceStatus.textContent = text("closed");
    }
  }

  const withdrawal = request => request.action === "edit" && request.sizes.length === 0
    && request.countryCode === null && request.countryDisclosureRevision === null
    && Number.isSafeInteger(request.expectedVersion) && request.expectedVersion > 0;

  async function confirmBeforeRetry(request, current) {
    const result = await invoke(() => account.readEnrollment(accountScope, current));
    if (!current()) return false;
    if (result?.kind === "stale") {
      recoverAfterScopeLoss();
      return false;
    }
    if (result?.kind === "update" || (result?.kind === "ready" && result.countryDisclosureRevision !== countryRevision)) {
      showUpdate(true);
      return false;
    }
    if (result?.kind !== "ready" || !(result.row === null || validRow(result.row))
        || typeof result.open !== "boolean" || typeof result.consentRevision !== "string") {
      busy = "";
      choiceStatus.textContent = text("save_failed");
      render();
      join.focus();
      return false;
    }
    if ((!result.open && request.sizes.length) || (result.row?.version ?? null) !== request.expectedVersion) {
      busy = "";
      readBeforeSave = false;
      showRow(result.row);
      if (!result.open) {
        showClosedIntake();
      } else {
        choiceStatus.textContent = [choiceStatus.textContent, text("conflict")].filter(Boolean).join(" ");
      }
      render();
      choiceStatus.focus();
      return false;
    }
    if (!withdrawal(request) && result.consentRevision !== request.consentRevision) {
      busy = "";
      if (result.row?.sizes.length) {
        readBeforeSave = false;
        showRow(result.row);
        showClosedIntake();
        render();
        choiceStatus.focus();
      } else showConsent(result.consentRevision, true);
      return false;
    }
    readBeforeSave = false;
    return true;
  }

  async function save(request, current, verified = false) {
    if (request.sizes.length && country.value === rejectedCountry) {
      showCountryError("country_reselect", verified);
      return;
    }
    if (request.sizes.length && !countryCodes.has(country.value)) {
      showCountryError(editing ? "country_edit_required" : "country_join_required", verified);
      return;
    }
    const joining = request.action === "join" && !confirmed?.sizes.length && request.sizes.length > 0;
    if (joining) {
      if (!opt.checked || managing || document.documentElement.lang !== locale ||
          choices.dataset.consentRevision !== currentRevision || displayedRevision !== currentRevision) return showUpdate(true);
      Object.assign(request, {emailOptIn: true, locale});
    }
    request.countryCode = request.sizes.length ? country.value : null;
    request.countryDisclosureRevision = request.sizes.length ? countryRevision : null;
    clearCountryError();
    busy = "save";
    confirmedForReturn = false;
    choiceStatus.textContent = text(request.action === "edit" ? "saving" : "joining");
    render();
    if (readBeforeSave && !await confirmBeforeRetry(request, current)) return;
    const result = await invoke(() => account.saveEnrollment(accountScope, request, current));
    if (!current()) return;
    busy = "";
    if (result?.kind === "saved" && validRow(result.row)
        && (withdrawal(request) || result.row.consentRevision === request.consentRevision)
        && result.row.countryCode === request.countryCode
        && result.row.countryDisclosureRevision === request.countryDisclosureRevision
        && result.row.version === (request.expectedVersion ?? 0) + 1
        && sameSizes(result.row.sizes, request.sizes)) {
      showRow(result.row);
      confirmedForReturn = true;
      render();
      choiceStatus.focus();
      if (joining) {
        try {
          analytics?.joined();
        } catch {
          // Signup confirmation must survive unavailable measurement.
        }
      }
    } else if (result?.kind === "conflict" && validRow(result.row)) {
      showRow(result.row);
      if (request.expectedVersion !== null) {
        choiceStatus.textContent += " " + text("conflict");
      }
      render();
      choiceStatus.focus();
    } else if (result?.kind === "invalid-country") {
      rejectedCountry = request.countryCode;
      showCountryError("country_reselect", verified);
    } else if (result?.kind === "update" || result?.kind === "stale-country-disclosure") {
      showUpdate(true);
    } else if (result?.kind === "stale") {
      return recoverAfterScopeLoss();
    } else if (result?.kind === "closed" || (confirmed?.sizes.length && result?.kind === "stale-consent")) {
      showRow(confirmed);
      showClosedIntake();
      render();
      choiceStatus.focus();
    } else if (result?.kind === "stale-consent" && !showConsent(result.consentRevision, true)) {
      return;
    } else {
      readBeforeSave = true;
      choiceStatus.textContent = text("save_failed");
      render();
      join.focus();
    }
  }

  function retireCode(message, focus) {
    ++generation;
    busy = "";
    clearCode();
    signInStatus.textContent = message ? text(message) : "";
    render();
    if (focus) focus();
  }

  function validIntent(intent) {
    return intent.managing === managing && (managing || (opt.checked && intent.emailOptIn === true &&
      intent.locale === document.documentElement.lang && intent.revision === choices.dataset.consentRevision &&
      intent.countryRevision === choices.dataset.countryDisclosureRevision &&
      intent.country === country.value && sameSizes(intent.sizes, selected())));
  }

  function expireSignup() {
    opt.checked = false;
    retireCode("code_expired", () => opt.focus());
  }

  async function sendCode(previous) {
    const typedEmail = email.value.trim();
    if (!previous && !email.checkValidity()) {
      email.reportValidity();
      email.focus();
      return;
    }
    const intent = previous ?? {email: typedEmail, sizes: selected(), revision: displayedRevision,
      managing, emailOptIn: opt.checked, locale, country: country.value, countryRevision};
    if (!validIntent(intent) || (!managing && !intent.sizes.length)) return;
    const expiredSignup = () => previous && !previous.managing && Date.now() >= previous.expiresAt;
    if (expiredSignup()) return expireSignup();
    if (previous?.resendAt > Date.now()) {
      signInStatus.textContent = text("resend_later");
      return;
    }
    const current = stillCurrent();
    const sendStartedAt = Date.now();
    busy = "send";
    render();
    const result = await invoke(() => account.sendCode(intent.email, () => current() && !expiredSignup(), Boolean(previous)));
    if (!current()) return;
    busy = "";
    if (expiredSignup()) return expireSignup();
    if (result?.kind === "sent") {
      const localExpiry = previous && !previous.managing
        ? Math.min(previous.expiresAt, sendStartedAt + codeLifetime) : sendStartedAt + codeLifetime;
      const expiresAt = Number.isFinite(result.expiresAt) ? Math.min(localExpiry, result.expiresAt) : localExpiry;
      challenge = {...intent, expired: false, resendAt: sendStartedAt + 60_000, expiresAt};
      code.value = "";
      signInStatus.textContent = text("code_sent");
      render();
      code.focus();
    } else if (result?.kind === "stale") {
      return recoverAfterScopeLoss();
    } else if (result?.kind === "unavailable") {
      showUnavailable();
      retry.focus();
    } else {
      signInStatus.textContent = text("send_failed");
      render();
      (previous ? resend : submit).focus();
    }
  }

  async function verifyCode() {
    const intent = challenge;
    if (!intent || intent.expired) return;
    if (!validIntent(intent)) return retireCode("selection_changed");
    function expire() {
      if (!intent.managing) return expireSignup();
      intent.expired = true;
      signInStatus.textContent = text("code_expired");
      render();
      resend.focus();
    }
    const expired = () => Number.isFinite(intent.expiresAt) && Date.now() >= intent.expiresAt;
    if (expired()) return expire();
    const digits = code.value.trim();
    if (!/^\d{6}$/.test(digits)) {
      signInStatus.textContent = text("code_format");
      code.focus();
      return;
    }
    const current = stillCurrent();
    busy = "verify";
    signInStatus.textContent = text("verifying");
    render();
    const result = await invoke(() => account.verifyCode(intent.email, digits, () => current() && !expired()));
    if (!current()) return;
    busy = "";
    if (expired()) {
      const session = await invoke(() => account.session());
      if (!current()) return;
      if (session?.kind === "signed-out") return expire();
      if (!ready(session)) return recoverAfterScopeLoss();
      // A locally adopted Account can be read, but this intent can no longer
      // enroll it automatically.
      reset();
      return readRow(session, stillCurrent());
    }
    if (result?.kind === "expired") return expire();
    if (ready(result)) {
      if (result.email.toLowerCase() !== intent.email.toLowerCase()) return recoverAfterScopeLoss();
      return readRow(result, current, intent.managing ? undefined : intent);
    }
    if (result?.kind === "stale") return recoverAfterScopeLoss();
    if (result?.kind === "unavailable") {
      showUnavailable();
      retry.focus();
      return;
    }
    signInStatus.textContent = text("wrong_code");
    render();
    code.focus();
  }

  manage.addEventListener("click", () => {
    if (busy || challenge || phase !== "signed-out") return;
    managing = !managing;
    opt.checked = false;
    render();
    (managing ? email : opt).focus();
  });
  opt.addEventListener("change", () => {
    pendingJoin = undefined;
    if (busy === "send" || challenge) return retireCode("selection_changed");
    render();
  });

  signIn.addEventListener("submit", event => {
    event.preventDefault();
    if (phase !== "signed-out" || busy || blocked || submit.disabled) return;
    return challenge ? verifyCode() : sendCode();
  });
  resend.addEventListener("click", () => {
    if (phase === "signed-out" && challenge && !busy && !blocked) return sendCode(challenge);
  });
  changeEmail.addEventListener("click", () => { opt.checked = false; retireCode(null, () => email.focus()); });
  email.addEventListener("input", () => {
    if (busy === "send" || challenge) { opt.checked = false; retireCode(null); }
  });
  for (const box of boxes) {
    box.addEventListener("change", () => {
      if (busy === "send" || challenge) {
        opt.checked = false;
        retireCode("selection_changed", () => (selected().length ? submit : boxes[0]).focus());
      } else {
        pendingJoin = undefined;
        render();
      }
    });
  }

  country.addEventListener("change", () => {
    pendingJoin = undefined;
    if (busy === "send" || challenge) {
      opt.checked = false;
      return retireCode("selection_changed");
    }
    if (country.value === rejectedCountry && selected().length) {
      showCountryError("country_reselect");
      return;
    }
    if (countryCodes.has(country.value)) clearCountryError();
    render();
  });

  choices.addEventListener("submit", event => {
    event.preventDefault();
    if (phase !== "ready" || busy || blocked || join.disabled) return;
    if (confirmed?.sizes.length && !editing) {
      editing = true;
      render();
      boxes[0].focus();
      return;
    }
    return save({
      action: editing ? "edit" : "join", sizes: selected(),
      consentRevision: displayedRevision, expectedVersion: confirmed?.version ?? null,
    }, stillCurrent());
  });
  cancel.addEventListener("click", () => {
    if (busy || !editing) return;
    showRow(confirmed);
    render();
    join.focus();
  });
  retry.addEventListener("click", () => {
    if (!retry.hidden) return resetAndRefresh();
  });
  if (!account || !countryRevision || !countryCodes.size) return showUpdate(false);
  account.subscribe(() => { if (present) return resetAndRefresh(); });
  window.addEventListener("pagehide", () => {
    present = false;
    reset();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      present = true;
      return resetAndRefresh();
    }
  });
  render();
  return refresh();
}

if (typeof module === "object" && module.exports) module.exports = {mountWaitlist};
else mountWaitlist({window, document, account: globalThis.HandpanNoteDotsAccount,
  analytics: globalThis.HandpanNoteDotsAnalytics});
