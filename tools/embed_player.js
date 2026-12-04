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
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let cards = [];
  let steps = [];
  let current = 0;
  let drag;


  function clearDrag() {
    if (drag) drag.card.style.transform = "";
    drag = undefined;
    surface.classList.remove("is-dragging");
  }

  function showStep(index, direction = 0) {
    clearDrag();
    current = index;
    cards.forEach((card, step) => {
      card.hidden = step !== current;
      if (step === current) steps[step].setAttribute("aria-current", "step");
      else steps[step].removeAttribute("aria-current");
    });
    count.textContent = `${current + 1} / ${cards.length}`;
    announcement.textContent = `Chord ${current + 1} of ${cards.length}, ${steps[current].textContent}`;
    if (direction && !reducedMotion.matches) {
      cards[current].animate(
        [{ transform: `translateX(${direction * 10}px)` }, { transform: "none" }],
        { duration: 145, easing: "ease-out" },
      );
    }
  }

  function move(direction, animate = false) {
    if (cards.length) showStep((current + direction + cards.length) % cards.length, animate ? direction : 0);
  }

  function renderLocation(update = false) {
    const restoreFocus = update && document.hasFocus();
    clearDrag();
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

  function beginDrag(source, id, target, { clientX: x, clientY: y }, time) {
    const card = cards[current];
    if (!card?.contains(target)) return false;
    drag = { source, id, card, x, y, samples: [{ time, x }], claimed: false };
    surface.classList.add("is-dragging");
    return true;
  }

  function trackDrag({ clientX: x, clientY: y }, time) {
    drag.samples.push({ time, x });
    while (drag.samples.length > 2 && time - drag.samples[1].time > HPE.swipe.FLING_WINDOW_MS) {
      drag.samples.shift();
    }
    const dx = x - drag.x;
    const dy = y - drag.y;
    const horizontal = Math.abs(dx) > Math.max(Math.abs(dy), HPE.swipe.SLOP_PX);
    drag.card.style.transform = horizontal && !reducedMotion.matches
      ? `translateX(${Math.max(-24, Math.min(24, dx / 4))}px)`
      : "";
  }

  function commitDrag({ clientX: x, clientY: y }, time) {
    const start = drag.samples.find(sample => time - sample.time <= HPE.swipe.FLING_WINDOW_MS)
      || drag.samples[drag.samples.length - 1];
    const velocity = (x - start.x) / Math.max(1, time - start.time);
    const direction = HPE.swipe.decision(x - drag.x, y - drag.y, velocity);
    clearDrag();
    if (direction) move(direction, true);
  }

  function matchesPointer(event) {
    return drag?.source === "pointer" && drag.id === event.pointerId;
  }

  function startPointer(event) {
    if (drag || event.pointerType === "touch" || !event.isPrimary ||
        (event.pointerType === "mouse" && event.button !== 0)) return;
    if (beginDrag("pointer", event.pointerId, event.target, event, event.timeStamp) &&
        event.pointerType === "mouse") surface.setPointerCapture(event.pointerId);
  }

  function startTouch(event) {
    if (event.touches.length !== 1) {
      clearDrag();
      return;
    }
    if (drag) return;
    const touch = event.changedTouches[0];
    beginDrag("touch", touch.identifier, touch.target, touch, event.timeStamp);
  }

  function moveTouch(event) {
    if (drag?.source !== "touch") return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== drag.id) {
      clearDrag();
      return;
    }
    if (!drag.claimed) {
      const dx = Math.abs(touch.clientX - drag.x);
      const dy = Math.abs(touch.clientY - drag.y);
      if (Math.max(dx, dy) <= HPE.swipe.SLOP_PX) return;
      if (dx <= 1.25 * dy) {
        clearDrag();
        return;
      }
    }
    // Claim only a clear single-finger move. If native scrolling already won,
    // abandon the chord change instead of scrolling and stepping together.
    if (event.cancelable) event.preventDefault();
    if (!event.defaultPrevented) {
      clearDrag();
      return;
    }
    drag.claimed = true;
    trackDrag(touch, event.timeStamp);
  }

  function endTouch(event) {
    if (drag?.source !== "touch") return;
    const touch = Array.from(event.changedTouches).find(point => point.identifier === drag.id);
    if (!touch) return;
    if (drag.claimed && event.touches.length === 0) commitDrag(touch, event.timeStamp);
    else clearDrag();
  }

  element("previous").addEventListener("click", () => move(-1));
  element("next").addEventListener("click", () => move(1));
  controls.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
  surface.addEventListener("pointerdown", startPointer);
  surface.addEventListener("pointermove", event => {
    if (matchesPointer(event)) trackDrag(event, event.timeStamp);
  });
  surface.addEventListener("pointerup", event => {
    if (matchesPointer(event)) commitDrag(event, event.timeStamp);
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    surface.addEventListener(type, event => {
      if (matchesPointer(event)) clearDrag();
    });
  }
  window.addEventListener("touchstart", startTouch, { capture: true, passive: true });
  surface.addEventListener("touchmove", moveTouch, { passive: false });
  surface.addEventListener("touchend", endTouch, { passive: true });
  surface.addEventListener("touchcancel", () => {
    if (drag?.source === "touch") clearDrag();
  }, { passive: true });
  window.addEventListener("blur", clearDrag);
  window.addEventListener("hashchange", () => renderLocation(true));
  renderLocation();
})();
