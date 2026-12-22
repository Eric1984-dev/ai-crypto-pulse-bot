// Left menu. On an iPad (touch, 760-1280 px wide) the menu is hidden so the page gets the full width;
// a tap on an empty spot of the screen slides it in, a tap outside it (or Escape) hides it again.
// On a mouse the menu stays visible (icons only on narrow windows, opening on hover).
(function (windowRef, documentRef) {
  "use strict";
  const rail = documentRef.querySelector(".rail");
  if (!rail || !windowRef.matchMedia) return;
  const tablet = windowRef.matchMedia("(min-width: 760px) and (max-width: 1280px) and (hover: none)");
  const scrim = documentRef.createElement("div");
  scrim.className = "rail-scrim";
  scrim.hidden = true;
  documentRef.body.append(scrim);

  const setOpen = (open) => {
    const next = Boolean(open) && tablet.matches;
    rail.classList.toggle("is-open", next);
    scrim.hidden = !next;
  };
  const interactive = "a, button, input, select, textarea, summary, label, canvas, [role=\"button\"], [role=\"tooltip\"], [contenteditable], dialog";

  documentRef.addEventListener("click", (event) => {
    if (!tablet.matches) return;
    const target = event.target;
    if (rail.contains(target)) return;
    if (target === scrim) { setOpen(false); return; }
    if (target.closest && target.closest(interactive)) return;
    const selection = windowRef.getSelection && windowRef.getSelection();
    if (selection && String(selection).length > 0) return;
    setOpen(true);
  });
  documentRef.addEventListener("keydown", (event) => { if (event.key === "Escape") setOpen(false); });
  if (tablet.addEventListener) tablet.addEventListener("change", () => setOpen(false));
}(window, document));
