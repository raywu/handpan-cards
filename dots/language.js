"use strict";

const picker = document.getElementById("dots-language-picker");
picker?.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !picker.open) return;
  event.preventDefault();
  picker.open = false;
  picker.querySelector("summary").focus();
});
