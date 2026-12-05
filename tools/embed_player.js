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
  const swipe = HPE.swipe;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let cards = [];
  let steps = [];
  let current = 0;
  let drag;
  let motion;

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
    current = index;
    cards.forEach((card, step) => {
      card.hidden = step !== current;
      if (step === current) steps[step].setAttribute("aria-current", "step");
      else steps[step].removeAttribute("aria-current");
    });
    count.textContent = `${current + 1} / ${cards.length}`;
    announcement.textContent = `Chord ${current + 1} of ${cards.length}, ${steps[current].textContent}`;
  }

  function move(direction) {
    if (cards.length > 1) showStep((current + direction + cards.length) % cards.length);
  }

  function renderLocation(update = false) {
    const restoreFocus = update && document.hasFocus();
    clearDrag();
    clearMotion();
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
      credit.hidden = brand === "none";
      credit.querySelector("img").hidden = brand !== "co";
      credit.querySelector("span").textContent = brand === "co" ? "Handpan Theory" : "Chord cards by Handpan Theory";
      showStep(0);
      if (restoreFocus) title.focus({ preventScroll: true });
    } catch (error) {
      message.hidden = false;
      message.textContent = error.message;
      if (restoreFocus) message.focus({ preventScroll: true });
    }
  }

  function startPointer(event) {
    if (motion?.blocksDrag || drag || cards.length < 2 || !event.isPrimary || event.button !== 0 ||
        event.clientX <= 20 || event.clientX >= innerWidth - 20) return;
    const card = cards[current];
    if (!card.contains(event.target)) return;
    clearMotion();
    const { pointerId: id, clientX: x, clientY: y, timeStamp: time } = event;
    drag = { id, card, x, y, samples: [{ time, x }], moved: false };
    surface.classList.add("is-dragging");
  }

  function trackDrag({ clientX: x, clientY: y, timeStamp: time, pointerType, pointerId }) {
    drag.samples.push({ time, x });
    while (drag.samples.length > 2 && time - drag.samples[1].time > swipe.FLING_WINDOW_MS) {
      drag.samples.shift();
    }
    const dx = x - drag.x;
    const dy = y - drag.y;
    if (!drag.moved && Math.abs(dx) > swipe.SLOP_PX && Math.abs(dx) >= Math.abs(dy)) {
      drag.moved = true;
      if (pointerType === "mouse") surface.setPointerCapture(pointerId);
    }
    if (drag.moved && !reducedMotion.matches) drag.card.style.transform = swipe.xf(dx);
  }

  function commitDrag({ clientX: x, clientY: y }) {
    const { card, samples } = drag;
    const dx = x - drag.x;
    const dy = y - drag.y;
    const last = samples.pop();
    const first = samples.find(sample => last.time - sample.time <= swipe.FLING_WINDOW_MS) || last;
    const vx = (last.x - first.x) / (last.time - first.time) || 0;
    const release = swipe.releaseDecision({
      dx, dy, vx, moved: Math.abs(dx) > swipe.SLOP_PX || Math.abs(dy) > swipe.SLOP_PX,
      reducedMotion: reducedMotion.matches,
    });
    clearDrag();
    if (release.kind === "fly") {
      animateCard(card, swipe.xf(dx), swipe.xf(-release.dir * innerWidth), swipe.OUT_MS, swipe.OUT_EASE, () => {
        move(release.dir);
        animateCard(cards[current], `translate3d(${release.dir * swipe.IN_PX}px,0,0)`, "none", swipe.IN_MS, swipe.EASE);
      });
    } else if (release.kind === "spring") {
      animateCard(card, swipe.xf(dx), "none", swipe.BACK_MS, swipe.EASE);
    } else if (release.dir) move(release.dir);
  }

  function matchesPointer(event) {
    return drag?.id === event.pointerId;
  }

  element("previous").addEventListener("click", () => move(-1));
  element("next").addEventListener("click", () => move(1));
  controls.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
  window.addEventListener("pointerdown", event => {
    if (drag && event.pointerType === "touch" && !event.isPrimary) clearDrag();
  }, true);
  surface.addEventListener("pointerdown", startPointer);
  surface.addEventListener("pointermove", event => {
    if (matchesPointer(event)) trackDrag(event);
  });
  surface.addEventListener("pointerup", event => {
    if (matchesPointer(event)) commitDrag(event);
  });
  surface.addEventListener("pointerleave", event => {
    if (event.pointerType !== "touch" && matchesPointer(event) && !surface.hasPointerCapture(event.pointerId)) clearDrag();
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    surface.addEventListener(type, event => {
      if (matchesPointer(event)) clearDrag();
    });
  }
  window.addEventListener("blur", () => {
    clearDrag();
    clearMotion();
  });
  window.addEventListener("hashchange", () => renderLocation(true));
  renderLocation();
})();
