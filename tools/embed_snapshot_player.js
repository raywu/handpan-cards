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

  const modeGroup = element("practice-mode");
  const flashcards = element("mode-flashcards");
  const progression = element("mode-progression");
  const modeNotice = element("practice-mode-notice");
  let mode = "flashcards";
  let practiceCopy = EMBED_PRACTICE_COPY.en;
  let practiceEnabled = false;
  let palette = null;
  let pitchColors = false;
  let previewPort;
  let paintCards = [];
  let sourceDeck;
  let colorRoute;

  function closeColorPort() {
    previewPort?.close();
    previewPort = undefined;
  }

  function onPreviewHello(event) {
    const { data } = event;
    if (!sourceDeck || previewPort || event.source !== window.parent || event.origin !== location.origin ||
        !data || typeof data !== "object" || Object.keys(data).length !== 1 ||
        data.type !== "handpan-author-preview-v1" || event.ports.length !== 1) return;
    const [port] = event.ports;
    let lastSeq = 0;
    previewPort = port;
    port.onmessage = ({ data: next }) => {
      if (port !== previewPort || !next || typeof next !== "object" || Object.keys(next).length !== 4 ||
          next.type !== "colors" || !Number.isSafeInteger(next.seq) || next.seq <= lastSeq ||
          !(next.palette === null || Number.isInteger(next.palette) &&
            next.palette >= 1 && next.palette <= HPE.select.PALETTES.length) ||
          typeof next.pitchColors !== "boolean") return;
      try {
        const deck = displayDeck(sourceDeck, next.palette);
        const changes = paintCards.map(({ answer, chord, lang }) => ({
          diagram: answer.querySelector(".diagwrap"),
          lines: answer.querySelector(".lines"),
          svg: chordDiagram(deck, chord, next.pitchColors),
          voicing: chordLines(deck, chord, lang, next.palette, next.pitchColors),
        }));
        for (const { diagram, lines, svg, voicing } of changes) {
          diagram.innerHTML = svg;
          lines.outerHTML = voicing;
        }
        surface.style.setProperty("--root", deck.colors.root);
      } catch {
        return;
      }
      palette = next.palette;
      pitchColors = next.pitchColors;
      lastSeq = next.seq;
      port.postMessage({ type: "applied", seq: lastSeq, palette, pitchColors });
    };
    port.postMessage({ type: "ready" });
  }

  if (registry && window.name === "handpan-author-preview-v1" && window.parent !== window &&
      location.pathname === "/embed/v1/scale/") {
    window.addEventListener("message", onPreviewHello);
    window.addEventListener("pagehide", closeColorPort);
  }

  function isFlashcards() {
    return practiceEnabled && mode === "flashcards";
  }

  function syncPracticeFace(card, flipped) {
    if (!isFlashcards() || card.hidden) return;
    const hint = element("flashcard-hint");
    const button = flipButton(card);
    const face = element(flipped ? button.dataset.name : button.dataset.notes);
    hint.textContent = flipped ? practiceCopy.hintNotes : practiceCopy.hintName;
    announcement.textContent = flipped
      ? `${practiceCopy.card} ${current + 1} / ${cards.length}. ${face.textContent}`
      : face.textContent;
  }

  function announcePracticeStep() {
    if (!practiceEnabled) return false;
    if (!isFlashcards()) {
      announcement.textContent = practiceCopy.step
        .replace("{index}", String(current + 1))
        .replace("{count}", String(cards.length))
        .replace("{name}", () => steps[current].textContent);
    }
    return true;
  }

  function positionPracticeMode(tuning) {
    const { placement, lang, progressionAvailable } = tuning;
    practiceEnabled = Boolean(placement);
    modeGroup.hidden = !practiceEnabled;
    modeNotice.hidden = true;
    if (!practiceEnabled) return;
    document.documentElement.lang = lang;
    document.documentElement.dataset.widgetPlacement = placement;
    practiceCopy = EMBED_PRACTICE_COPY[lang];
    if (placement === "below") surface.after(modeGroup);
    else surface.before(modeGroup);
    modeGroup.after(modeNotice);
    modeGroup.setAttribute("aria-label", practiceCopy.modeLabel);
    flashcards.textContent = practiceCopy.flashcards;
    progression.textContent = practiceCopy.progression;
    progression.disabled = !progressionAvailable;
    if (progression.disabled) mode = "flashcards";
    modeNotice.hidden = !progression.disabled;
    modeNotice.textContent = practiceCopy.noEasy;
    flashcards.setAttribute("aria-pressed", String(isFlashcards()));
    progression.setAttribute("aria-pressed", String(!isFlashcards()));
    controls.setAttribute("aria-label", isFlashcards() ? practiceCopy.flashcards : practiceCopy.progression);
    element("previous").setAttribute("aria-label", practiceCopy.previous);
    element("next").setAttribute("aria-label", practiceCopy.next);
  }

  function selectPracticeMode(nextMode) {
    if (!practiceEnabled || nextMode === mode || (nextMode === "progression" && progression.disabled)) return;
    const button = nextMode === "flashcards" ? flashcards : progression;
    const restoreFocus = document.activeElement === button;
    mode = nextMode;
    renderLocation();
    if (restoreFocus && practiceEnabled) button.focus({ preventScroll: true });
  }

  flashcards.addEventListener("click", () => selectPracticeMode("flashcards"));
  progression.addEventListener("click", () => selectPracticeMode("progression"));

  function widgetReferrerHost() {
    if (window.parent === window || !document.referrer) return "unknown";
    try {
      const referrer = new URL(document.referrer);
      const host = referrer.hostname.replace(/\.$/, "");
      if ((referrer.protocol === "https:" || referrer.protocol === "http:") &&
          host !== location.hostname.replace(/\.$/, "") && widgetCampaignHost(host)) return host;
    } catch {}
    return "unknown";
  }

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
    const content = url.pathname === "/"
      ? publicPracticeContent(url.hash) || "custom-layout"
      : url.pathname.split("/")[2];
    url.searchParams.set("utm_source", widgetReferrerHost());
    url.searchParams.set("utm_content", content);
    url.searchParams.set("utm_campaign", "embed_widget");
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

  function readLocation(search, hash) {
    if (registry?.isRegistrySource(search)) {
      const result = resolveRegistry(search, hash);
      if (!result.ok) return result;
      return { ok: true, value: { ...result.value, progressionAvailable: result.value.picks.length > 1 } };
    }
    const snapshot = HPEEmbedSnapshotResolve.resolveSnapshot(search, hash, snapshotCallbacks);
    if (!snapshot.ok) return snapshot;
    const { deck } = snapshot.value;
    // Easy uses the same deterministic starter draw as the released player.
    const easy = HPE.sequence.pick(deck, () => 0.5).chords;
    const indexes = easy?.slice(0, 3) ?? deck.chords.slice(0, 3).map((_, index) => index);
    const picks = indexes.map(index => ({ number: index + 1, chord: deck.chords[index] }));
    return { ok: true, value: { ...snapshot.value, picks, progressionAvailable: Boolean(easy?.length > 1) } };
  }

  function makeNode(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function displayDeck(deck, palette) {
    return palette === null ? deck :
      { ...deck, colors: { ...deck.colors, ...HPE.select.PALETTES[palette - 1] } };
  }

  function chordDiagram(deck, chord, pitchColors) {
    return pitchColors ? pan(deck, chord, { pitchColors }) : pan(deck, chord);
  }

  function whiteContrast(color) {
    const linear = [1, 3, 5].map(offset => {
      const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 1.05 / (0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2] + 0.05);
  }

  function chordLines(deck, chord, lang, palette, pitchColors) {
    const markup = linesHTML(deck, chord, pitchColors, lang);
    if (palette === null || pitchColors) return markup;
    return markup.replace(/style="color:(#[0-9a-f]{6})"/gi, (style, color) =>
      whiteContrast(color) < 4.5 ? `data-palette-band style="--palette-band:${color}"` : style);
  }

  function buildCard(deck, chord, number, step, total, lang) {
    const name = chord.main + chord.sup;
    const id = "snapshot-card-" + (step + 1);
    const section = makeNode("section", "card");
    let label = name + " chord";
    if (isFlashcards()) label = `${practiceCopy.card} ${step + 1}`;
    else if (practiceEnabled) label = practiceCopy.chordLabel.replace("{name}", () => name);
    section.setAttribute("aria-label", label);
    section.hidden = true;

    const pitches = chord.fields.map(field => deck.fields[field].slice(0, 2).join("")).join(" - ");
    const notes = makeNode("span", "sr", isFlashcards()
      ? `${practiceCopy.card} ${step + 1} / ${total}. ${pitches}` : pitches);
    notes.id = id + "-notes";
    const inner = makeNode("div", "flip-inner");
    const answer = makeNode("div", "widget-face widget-answer");
    const header = headerHTML(deck, chord, number, false, lang);
    answer.innerHTML = header + '<div class="diagwrap">' + chordDiagram(deck, chord, pitchColors) + '</div>'
      + chordLines(deck, chord, lang, palette, pitchColors);
    paintCards.push({ answer, chord, lang });
    if (isFlashcards()) answer.querySelector(".hdr .r").hidden = true;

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
    button.setAttribute("aria-label", practiceEnabled ? practiceCopy.flip : "Flip card: " + name);
    button.dataset.notes = notes.id;
    button.dataset.name = prompt.id;
    section.append(notes, inner, button);
    return section;
  }

  function buildCards({ deck, lang, picks }) {
    const rail = makeNode("div", "rail");
    rail.setAttribute("role", "group");
    rail.setAttribute("aria-label", practiceEnabled ? practiceCopy.progression : "Chord progression");
    const rendered = document.createDocumentFragment();
    const ordered = isFlashcards() ? [...picks].sort((a, b) => a.number - b.number) : picks;
    ordered.forEach(({ chord, number }, step) => {
      rendered.append(buildCard(deck, chord, number, step, ordered.length, lang));
      if (step > 0) {
        const separator = makeNode("span", "", "→");
        separator.setAttribute("aria-hidden", "true");
        rail.append(separator);
      }
      const name = makeNode("span", "", chord.main + chord.sup);
      name.setAttribute("data-chord", "");
      rail.append(name);
    });
    if (isFlashcards()) {
      rail.hidden = true;
      const hint = makeNode("p", "flashcard-hint");
      hint.id = "flashcard-hint";
      rendered.append(hint);
    }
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
    sourceDeck = undefined;
    paintCards = [];
    surface.replaceChildren();
    showFooter();
    surface.style.removeProperty("--root");
    cards = [];
    steps = [];
    current = 0;
    announcement.textContent = count.textContent = message.textContent = "";
    message.hidden = true;
    document.documentElement.lang = "en";
    delete document.documentElement.dataset.widgetPlacement;
    modeGroup.hidden = modeNotice.hidden = true;
    practiceEnabled = false;
    const route = location.search + location.hash;
    const routeChanged = colorRoute !== route;
    if (update || routeChanged) {
      closeColorPort();
      if (update) mode = "flashcards";
    }
    controls.setAttribute("aria-label", "Progression controls");
    element("previous").setAttribute("aria-label", "Previous chord");
    element("next").setAttribute("aria-label", "Next chord");
    title.textContent = document.title = "Chord player";
    count.hidden = controls.hidden = true;
    try {
      const result = readLocation(location.search, location.hash);
      if (!result.ok) throw new Error(result.code);
      const tuning = result.value;
      if (routeChanged) {
        palette = tuning.palette ?? null;
        pitchColors = Boolean(tuning.pitchColors);
      }
      const deck = displayDeck(tuning.deck, palette);
      positionPracticeMode(tuning);
      const rendered = buildCards({ ...tuning, deck });
      title.textContent = document.title = practiceEnabled
        ? practiceCopy.practiceWidgetTitle.replace("{name}", () => deck.name)
        : deck.name + " chord progression";
      surface.style.setProperty("--root", deck.colors.root);
      surface.append(rendered);
      cards = [...surface.querySelectorAll(".card")];
      steps = [...surface.querySelectorAll("[data-chord]")];
      count.hidden = false;
      controls.hidden = cards.length < 2;
      showStep(0);
      showFooter(tuning);
      sourceDeck = tuning.deck;
      colorRoute = route;
      if (restoreFocus) title.focus({ preventScroll: true });
    } catch {
      modeGroup.hidden = modeNotice.hidden = true;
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
