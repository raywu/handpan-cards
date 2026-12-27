// Included only in the exact DEV package. The fixture never uploads or renders.
const customPreviewQA = (() => {
  const dev = "https://handpan-cards-dev.pages.dev";
  const entry = new URL(location.href);
  if (entry.origin !== dev || entry.pathname !== "/qa/custom-preview/play/") return null;
  const [scenario, extra] = entry.searchParams.getAll("preview-qa");
  if (!scenario || extra !== undefined || [...entry.searchParams.keys()].length !== 1) return null;

  const fixtures = /* FIXTURES */ {};
  const source = scenario === "recover" || scenario === "fail" ? "standard" : scenario;
  const canCreate = entry.hash === "#add" && Object.hasOwn(fixtures, source);
  const recipient = scenario === "recipient" &&
    Object.values(fixtures).some(({code}) => entry.hash === "#s=" + code);
  if (!canCreate && !recipient) return null;

  history.replaceState(history.state, "", "/" + entry.hash);
  const fixture = canCreate ? fixtures[source] : null;
  const path = "/qa/custom-preview/" + source + "/";
  const regular = fixture ? "/#s=" + fixture.code : null;
  let record = null;

  async function verify() {
    const opts = {credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000)};
    const landing = await fetch(path, opts);
    if (!landing.ok || !landing.headers.get("content-type")?.startsWith("text/html")) return false;
    const html = new DOMParser().parseFromString(await landing.text(), "text/html");
    const meta = property => html.querySelector(`meta[property="${property}"]`)?.content;
    const imagePath = path + "preview.png";
    if (html.title !== fixture.title + " · Handpan Theory" ||
        html.querySelector('link[rel="canonical"]')?.getAttribute("href") !== dev + path ||
        meta("og:type") !== "website" || meta("og:title") !== html.title ||
        meta("og:url") !== dev + path || meta("og:image") !== dev + imagePath ||
        meta("og:image:type") !== "image/png" || meta("og:image:alt") !== "Handpan diagram for " + fixture.title ||
        meta("og:image:width") !== "1200" || meta("og:image:height") !== "630" ||
        html.querySelector("main a")?.getAttribute("href") !== "/qa/custom-preview/play/?preview-qa=recipient#s=" + fixture.code) return false;
    const image = await fetch(imagePath, opts);
    if (!image.ok || !image.headers.get("content-type")?.startsWith("image/png")) return false;
    const hash = await crypto.subtle.digest("SHA-256", await image.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") === fixture.sha256;
  }

  const selected = () => record && selection.kind === "saved" && selection.id === record.id &&
    routeFor(deck()) === "#s=" + fixture.code;
  // A user navigation can change the URL before its hashchange handler
  // selects the next deck. Only promote the original, still-active URL.
  const stillOnRegularLink = () => selected() && location.href === dev + regular;

  async function prepare(candidateRecord) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 1500 : 600));
      if (record !== candidateRecord) return;
      if (scenario === "fail" || (scenario === "recover" && attempt === 0)) continue;
      let ready = false;
      try { ready = await verify(); } catch {}
      if (record !== candidateRecord) return;
      if (ready) {
        record.ready = true;
        if (stillOnRegularLink()) syncRoute();
        return;
      }
    }
    if (stillOnRegularLink() && !pageOpen && !subpage && !aboutOpen) {
      say("Preview unavailable. Your regular link still works.", "warn");
    }
  }

  return {
    draft: () => fixture && editorLoadShare(fixture.code),
    saved(id, deck) {
      if (!fixture || routeFor(deck) !== "#s=" + fixture.code || record?.id === id) return;
      record = {id, ready: false};
      void prepare(record);
    },
    url(route) {
      return record?.ready && selected() && route === "#s=" + fixture.code ? path + route : "/" + route;
    },
    promoted(from, to) {
      return record?.ready && selected() && from === dev + regular &&
        to === dev + path + regular.slice(1);
    },
  };
})();

if (!customPreviewQA) {
  location.replace("/");
  throw new Error("No custom preview QA fixture selected");
}
const customPreviewStorage = {
  getItem: key => localStorage.getItem("qa-preview:" + key),
  setItem: (key, value) => localStorage.setItem("qa-preview:" + key, value),
  removeItem: key => localStorage.removeItem("qa-preview:" + key),
};
