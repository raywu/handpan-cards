(() => {
  "use strict";

  const element = id => document.getElementById(id);
  const surface = element("touch-surface");
  const title = element("title");
  const count = element("count");
  const controls = element("controls");
  const announcement = element("announcement");
  const message = element("message");
  const credit = element("credit");
  const practiceLink = element("practice-link");
  const creditLabel = element("credit-label");
  const swipe = HPE.swipe;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let cards = [];
  let steps = [];
  let current = 0;
  let drag;
  let motion;
  let wheel;
  let suppressPointerClick = false;
  const WHEEL_COMMIT_PX = 80;
  const WHEEL_GAP_MS = 160;

  function storefrontHost() {
    if (window.parent === window || !document.referrer) return "unknown";
    let referrer;
    try {
      referrer = new URL(document.referrer);
    } catch {
      return "unknown";
    }
    if (referrer.protocol !== "https:" && referrer.protocol !== "http:") return "unknown";
    const host = referrer.hostname.replace(/\.$/, "");
    if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,58}[a-z0-9])$/i.test(host) ||
        /(^|\.)(handpantheory\.com|handpan-cards(?:-dev)?\.pages\.dev)$/i.test(host) ||
        host.endsWith(".localhost") || host === location.hostname) return "unknown";
    return host;
  }

  function updateCredit(brand, practice, scale, route) {
    const unbranded = brand === "none";
    const canLink = window.parent === window || new URLSearchParams(location.search).get("linkout") === "1";
    const showLink = canLink && (!unbranded || practice === "1");
    credit.hidden = unbranded && !showLink;
    practiceLink.hidden = !showLink;
    creditLabel.hidden = unbranded || showLink;
    practiceLink.classList.toggle("is-neutral", unbranded);
    element("practice-link-action").textContent = unbranded ? "Practice this scale" : "Powered by Handpan Theory";
    const domain = element("practice-link-domain");
    domain.hidden = !unbranded;
    domain.textContent = unbranded ? "handpantheory.com" : "";
    for (const mark of credit.querySelectorAll("img")) mark.hidden = brand !== "co";
    practiceLink.removeAttribute("href");
    if (!showLink) return;
    const destination = new URL(route, "https://handpantheory.com");
    destination.searchParams.set("utm_source", storefrontHost());
    destination.searchParams.set("utm_content", scale);
    destination.searchParams.set("utm_campaign", "embed_widget");
    practiceLink.href = destination.href;
  }

  function flipButton(card) {
    return card.querySelector(".flip-card");
  }

  function setFlipped(card, flipped) {
    card.classList.toggle("flipped", flipped);
    const button = flipButton(card);
    button.setAttribute("aria-pressed", String(flipped));
    button.setAttribute("aria-describedby", flipped ? button.dataset.name : button.dataset.notes);
    element(button.dataset.notes).hidden = flipped;
    card.querySelector(".widget-answer").setAttribute("aria-hidden", String(flipped));
    card.querySelector(".widget-name").setAttribute("aria-hidden", String(!flipped));
  }

  function clearWheel() {
    if (!wheel) return;
    clearTimeout(wheel.timer);
    wheel.card.style.transform = "";
    wheel = undefined;
  }

  function clearDrag() {
    if (drag) drag.card.style.transform = "";
    drag = undefined;
    surface.classList.remove("is-dragging");
  }

  function clearMotion() {
    motion?.animation.cancel();
    motion = undefined;
  }

  function animateCard(card, from, to, duration, easing, advance) {
    const animation = card.animate([{ transform: from }, { transform: to }], {
      duration, easing, fill: advance ? "forwards" : "none",
    });
    motion = { animation, blocksDrag: !!advance };
    animation.onfinish = () => {
      if (motion?.animation !== animation) return;
      clearMotion();
      advance?.();
    };
  }

  function showStep(index) {
    clearDrag();
    clearMotion();
    const restoreFlipFocus = cards[current] && document.activeElement === flipButton(cards[current]);
    current = index;
    cards.forEach((card, step) => {
      card.hidden = step !== current;
      setFlipped(card, false);
      if (step === current) steps[step].setAttribute("aria-current", "step");
      else steps[step].removeAttribute("aria-current");
    });
    if (restoreFlipFocus) flipButton(cards[current]).focus({ preventScroll: true });
    count.textContent = `${current + 1} / ${cards.length}`;
    announcement.textContent = `Chord ${current + 1} of ${cards.length}, ${steps[current].textContent}`;
  }

  function move(direction, fromWheel = false) {
    if (!fromWheel) clearWheel();
    if (cards.length > 1) showStep((current + direction + cards.length) % cards.length);
  }

  function renderLocation(update = false) {
    const restoreFocus = update && document.hasFocus();
    clearDrag();
    clearMotion();
    clearWheel();
    suppressPointerClick = false;
    surface.replaceChildren();
    cards = [];
    steps = [];
    announcement.textContent = "";
    message.hidden = true;
    title.textContent = document.title = "Handpan Theory chord player";
    count.hidden = controls.hidden = credit.hidden = true;
    try {
      const decoded = HPEEmbed.readFragment(location.hash);
      if (!decoded.ok) throw new Error(decoded.message);
      const result = HPEEmbed.normalizeRecord(location.hash ? decoded.value : { catalog: "d-kurd-10" }, EMBED_CATALOG);
      if (!result.ok) throw new Error(result.message);
      const template = element(result.tuning.id);
      const name = HPEEmbed.titleFor(result.value, result.tuning);
      const brand = result.value.brand || "credit";
      title.textContent = document.title = name + " chord progression";
      surface.style.setProperty("--root", template.dataset.root);
      surface.append(template.content.cloneNode(true));
      cards = [...surface.querySelectorAll(".card")];
      steps = [...surface.querySelectorAll("[data-chord]")];
      count.hidden = controls.hidden = false;
      updateCredit(brand, result.value.practice, result.tuning.name, template.dataset.practice);
      showStep(0);
      if (restoreFocus) title.focus({ preventScroll: true });
    } catch (error) {
      message.hidden = false;
      message.textContent = error.message;
      if (restoreFocus) message.focus({ preventScroll: true });
    }
  }

  function startPointer(event) {
    if (event.isPrimary && event.button === 0) suppressPointerClick = false;
    if (motion?.blocksDrag || drag || !cards.length || !event.isPrimary || event.button !== 0 ||
        event.clientX <= 20 || event.clientX >= innerWidth - 20) return;
    const card = cards[current];
    if (!card.contains(event.target)) return;
    clearWheel();
    clearMotion();
    const { pointerId: id, clientX: x, clientY: y, timeStamp: time } = event;
    drag = { id, card, x, y, samples: [{ time, x }], moved: false, exceededSlop: false };
    surface.classList.add("is-dragging");
  }

  function trackDrag({ clientX: x, clientY: y, timeStamp: time, pointerType, pointerId }) {
    drag.samples.push({ time, x });
    while (drag.samples.length > 2 && time - drag.samples[1].time > swipe.FLING_WINDOW_MS) {
      drag.samples.shift();
    }
    const dx = x - drag.x;
    const dy = y - drag.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > swipe.SLOP_PX) drag.exceededSlop = true;
    if (cards.length < 2) return;
    if (!drag.moved && Math.abs(dx) > swipe.SLOP_PX && Math.abs(dx) >= Math.abs(dy)) {
      drag.moved = true;
      if (pointerType === "mouse") surface.setPointerCapture(pointerId);
    }
    if (drag.moved && !reducedMotion.matches) drag.card.style.transform = swipe.xf(dx);
  }

  function commitDrag({ clientX: x, clientY: y, pointerType }) {
    const { card, samples } = drag;
    const dx = x - drag.x;
    const dy = y - drag.y;
    const last = samples.pop();
    const first = samples.find(sample => last.time - sample.time <= swipe.FLING_WINDOW_MS) || last;
    const vx = (last.x - first.x) / (last.time - first.time) || 0;
    const moved = drag.exceededSlop || Math.max(Math.abs(dx), Math.abs(dy)) > swipe.SLOP_PX;
    if (cards.length < 2) {
      suppressPointerClick = moved;
      clearDrag();
      return;
    }
    const release = swipe.releaseDecision({
      dx, dy, vx, moved,
      reducedMotion: reducedMotion.matches,
    });
    suppressPointerClick = release.eatClick;
    clearDrag();
    if (release.kind === "fly") fly(card, dx, release.dir, pointerType === "mouse" ? vx : null);
    else if (release.kind === "spring") {
      if (dx) animateCard(card, swipe.xf(dx), "none", swipe.BACK_MS, swipe.EASE);
    } else if (release.dir) move(release.dir);
  }

  function fly(card, dx, dir, mouseVelocity = null, fromWheel = false) {
    const timing = mouseVelocity === null
      ? { end: innerWidth, duration: swipe.OUT_MS, easing: swipe.OUT_EASE }
      : swipe.outTiming(mouseVelocity, dir, dx, innerWidth);
    animateCard(card, swipe.xf(dx), swipe.xf(-dir * timing.end), timing.duration, timing.easing, () => {
      move(dir, fromWheel);
      animateCard(cards[current], swipe.xf(dir * swipe.IN_PX), "none", swipe.IN_MS, swipe.EASE);
    });
  }

  function endWheel() {
    const ended = wheel;
    clearWheel();
    if (ended.axis === "x" && !ended.fired && !ended.skip && !motion?.blocksDrag && !reducedMotion.matches) {
      animateCard(ended.card, swipe.xf(-ended.dx), "none", swipe.BACK_MS, swipe.EASE);
    }
  }

  function trackWheel(event) {
    if (event.ctrlKey || cards.length < 2) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    if (!dx && !dy) return;
    if (wheel && swipe.wheelTrack(wheel, Math.abs(dx)) && wheel.fired) clearWheel();
    if (!wheel) {
      if (!cards[current].contains(event.target)) return;
      wheel = {
        card: cards[current], axis: Math.abs(dx) > Math.abs(dy) ? "x" : "y",
        dx: 0, fired: false, skip: !!drag, hi: Math.abs(dx), lo: Infinity, r: false,
      };
    }
    clearTimeout(wheel.timer);
    wheel.timer = setTimeout(endWheel, WHEEL_GAP_MS);
    if (wheel.axis !== "x" || wheel.skip) return;
    event.preventDefault();
    if (wheel.fired || motion?.blocksDrag) return;
    clearMotion();
    wheel.card = cards[current];
    wheel.dx += dx;
    if (Math.abs(wheel.dx) > WHEEL_COMMIT_PX) {
      wheel.fired = true;
      wheel.lo = Infinity;
      const dir = Math.sign(wheel.dx);
      wheel.card.style.transform = "";
      if (reducedMotion.matches) move(dir, true);
      else fly(wheel.card, -wheel.dx, dir, null, true);
    } else if (!reducedMotion.matches) wheel.card.style.transform = swipe.xf(-wheel.dx);
  }

  function cancelPointer() {
    suppressPointerClick = true;
    clearDrag();
  }

  function matchesPointer(event) {
    return drag?.id === event.pointerId;
  }

  element("previous").addEventListener("click", () => move(-1));
  element("next").addEventListener("click", () => move(1));
  function handleArrowKey(event) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  }
  controls.addEventListener("keydown", handleArrowKey);
  surface.addEventListener("keydown", handleArrowKey);
  surface.addEventListener("wheel", trackWheel, { passive: false });
  surface.addEventListener("click", event => {
    const card = cards[current];
    if (!card || event.target !== flipButton(card)) return;
    if (event.detail && (suppressPointerClick || motion?.blocksDrag)) return;
    setFlipped(card, !card.classList.contains("flipped"));
  });
  window.addEventListener("pointerdown", event => {
    if (drag && event.pointerType === "touch" && !event.isPrimary) cancelPointer();
  }, true);
  surface.addEventListener("pointerdown", startPointer);
  surface.addEventListener("pointermove", event => {
    if (matchesPointer(event)) trackDrag(event);
  });
  surface.addEventListener("pointerup", event => {
    if (matchesPointer(event)) commitDrag(event);
  });
  surface.addEventListener("pointerleave", event => {
    if (event.pointerType !== "touch" && matchesPointer(event) && !surface.hasPointerCapture(event.pointerId)) cancelPointer();
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    surface.addEventListener(type, event => {
      if (matchesPointer(event)) cancelPointer();
    });
  }
  window.addEventListener("blur", () => {
    cancelPointer();
    clearWheel();
    clearMotion();
  });
  window.addEventListener("hashchange", () => renderLocation(true));
  renderLocation();
})();
