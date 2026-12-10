  let fullSequence;
  let fullOrder = [];
  let fullLanguage = "en";
  let pendingResume;
  const fullscreenEnter = element("fullscreen-enter");
  const fullscreenExit = element("fullscreen-exit");
  const fullscreenBar = element("fullscreen-bar");
  const newProgression = element("new-progression");
  const fullscreenFallback = element("fullscreen-fallback");
  const embeddedPlayer = window.parent !== window;
  let practiceFullscreen = false;
  let fullscreenLeaving = false;

  function labelFullPracticeFocus() {
    fullscreenEnter.setAttribute("aria-label", practiceCopy.fullscreenEnter);
    fullscreenEnter.title = practiceCopy.fullscreenEnter;
    fullscreenExit.textContent = practiceCopy.fullscreenExit;
    newProgression.setAttribute("aria-label", practiceCopy.newProgression);
    newProgression.title = practiceCopy.newProgression;
    fullscreenFallback.textContent = practiceCopy.fullscreenFallback;
  }

  function syncFullPracticeFocus() {
    fullscreenLeaving = false;
    const focused = Boolean(sourceDeck) && (embeddedPlayer
      ? document.fullscreenElement === document.documentElement
      : history.state?.practiceFullscreen === location.search + location.hash);
    if (focused === practiceFullscreen) return;
    practiceFullscreen = focused;
    document.body.toggleAttribute("data-practice-fullscreen", focused);
    fullscreenBar.hidden = !focused;
    fullscreenEnter.hidden = focused;
    (focused ? fullscreenExit : fullscreenEnter).focus({ preventScroll: true });
  }

  function exitFullPracticeFocus() {
    if (!practiceFullscreen || fullscreenLeaving) return;
    fullscreenLeaving = true;
    if (embeddedPlayer) document.exitFullscreen().catch(syncFullPracticeFocus);
    else history.back();
  }

  function openFullPracticeTab() {
    const state = new Uint8Array(3 + (isFlashcards() ? 0 : fullSequence.length * 2));
    const wire = new DataView(state.buffer);
    wire.setUint8(0, cards[current].classList.contains("flipped") ? 1 : 0);
    wire.setUint16(1, current);
    if (!isFlashcards()) fullSequence.forEach((id, position) => wire.setUint16(3 + position * 2, id));
    const url = new URL(location.href);
    url.searchParams.delete("palette");
    url.searchParams.delete("notes");
    if (palette !== null) url.searchParams.set("palette", palette);
    if (pitchColors) url.searchParams.set("notes", "pitch");
    const token = btoa(String.fromCharCode(...state)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    url.searchParams.set("resume", token);
    fullscreenFallback.href = url.href;
    fullscreenFallback.hidden = false;
    fullscreenFallback.click();
  }

  function readFullPracticeResume(token, deck) {
    const binary = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
    if (![3, 7, 9, 11].includes(binary.length)) return null;
    const wire = new DataView(Uint8Array.from(binary, character => character.charCodeAt(0)).buffer);
    const flipped = wire.getUint8(0);
    const index = wire.getUint16(1);
    if (flipped > 1) return null;
    const sequence = [];
    for (let offset = 3; offset < binary.length; offset += 2) sequence.push(wire.getUint16(offset));
    if (sequence.length === 0) return index < deck.chords.length ? { index, flipped } : null;
    if (index >= sequence.length || sequence.some(id => id >= deck.chords.length)) return null;
    const playable = HPE.sequence.sequences(deck, sequence.length).some(candidate =>
      candidate.every((id, position) => id === sequence[position]));
    return playable ? { index, flipped, sequence } : null;
  }

  function enterFullPracticeFocus() {
    if (practiceFullscreen) return;
    history.pushState({ ...history.state, practiceFullscreen: location.search + location.hash }, "");
    syncFullPracticeFocus();
  }

  function showFullPracticeStart() {
    const resume = pendingResume;
    pendingResume = null;
    showStep(resume?.index ?? 0);
    if (resume?.flipped) setFlipped(cards[current], true);
    const route = location.search + location.hash;
    if (resume && history.state?.practiceResume !== route) {
      // Mark the regular entry too so reloading either view preserves it.
      history.replaceState({ ...history.state, practiceResume: route }, "");
      enterFullPracticeFocus();
    }
  }

  fullscreenEnter.addEventListener("click", () => {
    if (practiceFullscreen || fullscreenLeaving || !sourceDeck) return;
    if (embeddedPlayer) {
      if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
        const route = colorRoute;
        fullscreenLeaving = true;
        document.documentElement.requestFullscreen().catch(() => {
          syncFullPracticeFocus();
          if (sourceDeck && colorRoute === route) openFullPracticeTab();
        });
      } else {
        openFullPracticeTab();
      }
      return;
    }
    enterFullPracticeFocus();
  });
  fullscreenExit.addEventListener("click", exitFullPracticeFocus);
  fullscreenExit.addEventListener("keydown", handleArrowKey);
  window.addEventListener("popstate", syncFullPracticeFocus);
  window.addEventListener("pageshow", syncFullPracticeFocus);
  document.addEventListener("fullscreenchange", syncFullPracticeFocus);
  window.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !practiceFullscreen) return;
    event.preventDefault();
    exitFullPracticeFocus();
  });

  newProgression.addEventListener("click", () => {
    if (!sourceDeck || isFlashcards()) return;
    const keepFocus = document.activeElement === newProgression;
    fullSequence = HPE.sequence.pick(sourceDeck, Math.random, fullSequence, "basic").chords;
    renderLocation();
    if (keepFocus && !newProgression.hidden) newProgression.focus({ preventScroll: true });
  });

  function readFullPracticeLocation(search, hash) {
    const resume = !embeddedPlayer && search.match(/&resume=([A-Za-z0-9_-]{4,15})$/);
    const baseSearch = resume ? search.slice(0, resume.index) : search;
    const result = registry.isRegistrySource(baseSearch) ? resolveRegistry(baseSearch, hash) :
      HPEEmbedSnapshotResolve.resolveSnapshot(baseSearch, hash, snapshotCallbacks);
    if (!result.ok) return result;
    const tuning = result.value;
    if (colorRoute !== search + hash) {
      fullscreenFallback.hidden = true;
      pendingResume = resume && readFullPracticeResume(resume[1], tuning.deck);
      if (resume && !pendingResume) return { ok:false, code:"INVALID_PRACTICE_RESUME" };
      fullSequence = pendingResume?.sequence || HPE.sequence.pick(tuning.deck, Math.random, null, "basic").chords;
      mode = pendingResume?.sequence ? "progression" : "flashcards";
    }
    return { ok: true, value: { ...tuning, placement: tuning.placement || "above",
      progressionAvailable: Boolean(fullSequence?.length > 1) } };
  }

  function orderFullPracticeCards(deck, lang) {
    fullLanguage = lang;
    if (isFlashcards()) {
      fullOrder = deck.chords.map((_, index) => index);
      return [];
    }
    fullOrder = fullSequence;
    return fullOrder.map(index => ({ chord: deck.chords[index] }));
  }

  function mountFullPracticeCard(index) {
    cards[current]?.remove();
    delete cards[current];
    current = index;
    paintCards = [];
    const sourceIndex = fullOrder[current];
    const deck = displayDeck(sourceDeck, palette);
    const card = buildCard(deck, deck.chords[sourceIndex], sourceIndex + 1, current, cards.length, fullLanguage);
    card.hidden = false;
    cards[current] = card;
    surface.prepend(card);
    steps.forEach((step, position) => {
      if (position === current) step.setAttribute("aria-current", "step");
      else step.removeAttribute("aria-current");
    });
    setFlipped(card, false);
  }
