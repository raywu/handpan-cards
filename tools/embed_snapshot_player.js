  const snapshotCallbacks = {
    decodeShare: wire => HPE.share.decode(wire),
    materialize: seed => HPE.select.materialize(HPE.core.formatSeed(seed.fields), seed.options),
  };
  const { headerHTML, nameHTML, linesHTML, pan } = HPE.cardRender;
  const registry = globalThis.HPEEmbedRegistryRuntime;
  const resolveRegistry = registry?.createResolver(() => element("registry-data").textContent, EMBED_PRACTICE_ROUTES);

  const openErrors = {
    de: "Diese Skala lässt sich nicht öffnen.",
    en: "This scale could not be opened.",
    es: "No se pudo abrir esta escala.",
    fr: "Impossible d’ouvrir cette gamme.",
    it: "Impossibile aprire questa scala.",
    ja: "このスケールを開けませんでした。",
    "zh-Hans": "无法打开此音阶。",
    "zh-Hant": "無法開啟此音階。",
  };

  const practiceLabels = {
    de: "Diese Skala üben", en: "Practice this scale", es: "Practicar esta escala",
    fr: "Pratiquer cette gamme", it: "Esercitati con questa scala", ja: "このスケールを練習",
    "zh-Hans": "练习这个音阶", "zh-Hant": "練習這個音階",
  };
  const newTabLabels = {
    de: "Öffnet in einem neuen Tab", en: "Opens in a new tab", es: "Abre en una pestaña nueva",
    fr: "Ouvre dans un nouvel onglet", it: "Si apre in una nuova scheda", ja: "新しいタブで開きます",
    "zh-Hans": "在新标签页打开", "zh-Hant": "在新分頁開啟",
  };

  function showFooter(tuning) {
    const link = element("snapshot-practice");
    showAttribution(tuning?.brand);
    if (!link) return;
    const hint = element("snapshot-practice-hint");
    link.hidden = true;
    link.removeAttribute("href");
    link.replaceChildren();
    hint.textContent = "";
    if (!tuning?.practicePath || location.protocol !== "https:") return;
    const coBranded = tuning.brand === "co" && (tuning.linkout || window.top === window.self);
    const unbranded = tuning.brand === "none" && tuning.practice;
    if (!coBranded && !unbranded) return;
    const url = new URL(tuning.practicePath, location.origin);
    if (url.pathname === "/" && tuning.lang !== "en") url.searchParams.set("lang", tuning.lang);
    link.href = url.href;
    link.lang = coBranded ? "en" : tuning.lang;
    hint.lang = tuning.lang;
    hint.textContent = newTabLabels[tuning.lang];
    if (coBranded) link.append(element("attribution-logo").content.cloneNode(true));
    link.append(document.createTextNode(coBranded ? "Powered by Handpan Theory" : practiceLabels[tuning.lang]),
      element("snapshot-external-icon").content.cloneNode(true));
    element("attribution").hidden = true;
    link.hidden = false;
  }

  function starterCards(deck) {
    // Main's Basic progression picker, with a fixed draw for repeatable embeds.
    // Its refusal does not mean the tuning has no playable individual cards.
    const basic = HPE.sequence.pick(deck, () => 0.5).chords;
    return basic?.slice(0, 3) ?? deck.chords.slice(0, 3).map((_, index) => index);
  }

  function readLocation(search, hash) {
    if (registry?.isRegistrySource(search)) return resolveRegistry(search, hash);
    const snapshot = HPEEmbedSnapshotResolve.resolveSnapshot(search, hash, snapshotCallbacks);
    if (!snapshot.ok) return snapshot;
    const { deck } = snapshot.value;
    const picks = starterCards(deck).map(index => ({ number: index + 1, chord: deck.chords[index] }));
    return { ok: true, value: { ...snapshot.value, picks } };
  }

  function makeNode(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function buildCard(deck, chord, number, step, lang) {
    const name = chord.main + chord.sup;
    const id = "snapshot-card-" + (step + 1);
    const section = makeNode("section", "card");
    section.setAttribute("aria-label", name + " chord");
    section.hidden = true;

    const notes = makeNode("span", "sr", chord.fields.map(field => deck.fields[field].slice(0, 2).join("")).join(" - "));
    notes.id = id + "-notes";
    const inner = makeNode("div", "flip-inner");
    const answer = makeNode("div", "widget-face widget-answer");
    const header = headerHTML(deck, chord, number, false, lang);
    answer.innerHTML = header + '<div class="diagwrap">' + pan(deck, chord) + '</div>'
      + linesHTML(deck, chord, false, lang);

    const reverse = makeNode("div", "widget-face widget-name");
    reverse.setAttribute("aria-hidden", "true");
    reverse.innerHTML = header;
    const prompt = makeNode("div", "widget-prompt");
    prompt.id = id + "-name";
    prompt.innerHTML = nameHTML(chord, true, lang);
    reverse.append(prompt);
    inner.append(answer, reverse);

    const button = makeNode("button", "flip-card");
    button.type = "button";
    button.setAttribute("aria-label", "Flip card: " + name);
    button.dataset.notes = notes.id;
    button.dataset.name = prompt.id;
    section.append(notes, inner, button);
    return section;
  }

  function buildCards({ deck, lang, picks }) {
    const rail = makeNode("div", "rail");
    rail.setAttribute("role", "group");
    rail.setAttribute("aria-label", "Chord progression");
    const rendered = document.createDocumentFragment();
    picks.forEach(({ chord, number }, step) => {
      rendered.append(buildCard(deck, chord, number, step, lang));
      if (step > 0) {
        const separator = makeNode("span", "", "→");
        separator.setAttribute("aria-hidden", "true");
        rail.append(separator);
      }
      const name = makeNode("span", "", chord.main + chord.sup);
      name.setAttribute("data-chord", "");
      rail.append(name);
    });
    rendered.append(rail);
    return rendered;
  }

  function showAttribution(brand) {
    const credit = element("attribution");
    if (!credit) return;
    credit.hidden = !brand || brand === "none";
    credit.replaceChildren();
    if (credit.hidden) return;
    if (brand === "co") credit.append(element("attribution-logo").content.cloneNode(true));
    credit.append(document.createTextNode("Powered by Handpan Theory"));
  }

  function renderLocation(update = false) {
    const restoreFocus = update && document.hasFocus();
    clearDrag();
    clearMotion();
    clearWheel();
    suppressPointerClick = false;
    surface.replaceChildren();
    showFooter();
    surface.style.removeProperty("--root");
    cards = [];
    steps = [];
    current = 0;
    announcement.textContent = count.textContent = message.textContent = "";
    message.hidden = true;
    document.documentElement.lang = "en";
    title.textContent = document.title = "Chord player";
    count.hidden = controls.hidden = true;
    try {
      const result = readLocation(location.search, location.hash);
      if (!result.ok) throw new Error(result.code);
      const { deck } = result.value;
      const rendered = buildCards(result.value);
      title.textContent = document.title = deck.name + " chord progression";
      surface.style.setProperty("--root", deck.colors.root);
      surface.append(rendered);
      cards = [...surface.querySelectorAll(".card")];
      steps = [...surface.querySelectorAll("[data-chord]")];
      count.hidden = false;
      controls.hidden = cards.length < 2;
      showStep(0);
      showFooter(result.value);
      if (restoreFocus) title.focus({ preventScroll: true });
    } catch {
      const search = location.search;
      const query = registry?.isRegistrySource(search)
        ? registry.readRegistryQuery(search)
        : HPEEmbedSnapshot.readSnapshotQuery(search);
      const lang = query.ok ? query.value.lang : "en";
      document.documentElement.lang = lang;
      title.textContent = "";
      document.title = message.textContent = openErrors[lang];
      message.hidden = false;
      if (restoreFocus) message.focus({ preventScroll: true });
    }
  }
