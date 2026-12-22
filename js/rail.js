// Left menu on every signed-in page. On iPad the first touch opens the labels, the next touch picks an item.
(function (windowRef, documentRef) {
  "use strict";
  const rail = documentRef.querySelector(".rail");
  if (!rail || !windowRef.matchMedia) return;
  const narrow = windowRef.matchMedia("(min-width: 861px) and (max-width: 1280px)");
  let pointerType = "mouse";
  const setOpen = (open) => rail.classList.toggle("is-expanded", open);
  rail.addEventListener("pointerdown", (event) => { pointerType = event.pointerType || "mouse"; }, true);
  rail.addEventListener("click", (event) => {
    if (!narrow.matches || pointerType !== "touch") return;
    if (!rail.classList.contains("is-expanded")) {
      event.preventDefault();
      setOpen(true);
    }
  }, true);
  documentRef.addEventListener("pointerdown", (event) => { if (!rail.contains(event.target)) setOpen(false); });
  documentRef.addEventListener("keydown", (event) => { if (event.key === "Escape") setOpen(false); });
}(window, document));
