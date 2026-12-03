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
  const contacts = new Set();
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
    contacts.clear();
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
    if (event.pointerType === "touch") {
      contacts.add(event.pointerId);
      if (contacts.size > 1) clearDrag();
    }
  }

  function endPointer(event) {
    contacts.delete(event.pointerId);
  }

  function startDrag(event) {
    if (!event.isPrimary || contacts.size > 1 || (event.pointerType === "mouse" && event.button !== 0) || !cards.length) return;
    const card = cards[current];
    if (!card.contains(event.target)) return;
    drag = {
      id: event.pointerId,
      card,
      x: event.clientX,
      y: event.clientY,
      samples: [{ time: event.timeStamp, x: event.clientX }],
    };
    surface.classList.add("is-dragging");
    // Touch has implicit capture. Leave native scrolling and pinch free to cancel it.
    if (event.pointerType === "mouse") surface.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    drag.samples.push({ time: event.timeStamp, x: event.clientX });
    while (drag.samples.length > 2 && event.timeStamp - drag.samples[1].time > HPE.swipe.FLING_WINDOW_MS) {
      drag.samples.shift();
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const isSwipe = Math.abs(dx) > Math.max(Math.abs(dy), HPE.swipe.SLOP_PX);
    drag.card.style.transform = isSwipe && !reducedMotion.matches
      ? `translateX(${Math.max(-24, Math.min(24, dx / 4))}px)`
      : "";
  }

  function finishDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const start = drag.samples.find(sample => event.timeStamp - sample.time <= HPE.swipe.FLING_WINDOW_MS)
      || drag.samples[drag.samples.length - 1];
    const elapsed = Math.max(1, event.timeStamp - start.time);
    const velocity = (event.clientX - start.x) / elapsed;
    const direction = HPE.swipe.decision(event.clientX - drag.x, event.clientY - drag.y, velocity);
    clearDrag();
    if (direction) move(direction, true);
  }

  function cancelPointer(event) {
    if (drag?.id === event.pointerId) clearDrag();
  }

  element("previous").addEventListener("click", () => move(-1));
  element("next").addEventListener("click", () => move(1));
  controls.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
  window.addEventListener("pointerdown", startPointer, true);
  window.addEventListener("pointerup", endPointer, true);
  window.addEventListener("pointercancel", endPointer, true);
  surface.addEventListener("pointerdown", startDrag);
  surface.addEventListener("pointermove", moveDrag);
  surface.addEventListener("pointerup", finishDrag);
  surface.addEventListener("pointercancel", cancelPointer);
  surface.addEventListener("lostpointercapture", event => {
    endPointer(event);
    cancelPointer(event);
  });
  window.addEventListener("blur", () => {
    contacts.clear();
    clearDrag();
  });
  window.addEventListener("hashchange", () => renderLocation(true));
  renderLocation();
})();
