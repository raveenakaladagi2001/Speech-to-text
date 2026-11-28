/* Clear tooltips for buttons and controls.
 *
 * Replaces the browser's small native tooltip (the `title` attribute) with a high-contrast one, and also labels
 * icon-only buttons from their aria-label. Presentation only: it never changes behaviour. The original `title` is
 * put back as soon as the pointer or focus leaves, so everything else (including tests) still sees it.
 */
(() => {
  const SHOW_DELAY = 220;
  const tip = document.createElement("div");
  tip.className = "tooltip";
  tip.setAttribute("role", "tooltip");
  tip.id = "app-tooltip";
  document.body.append(tip);

  let target = null;
  let timer = 0;

  const labelOf = (el) => {
    const title = el.getAttribute("title") || el.dataset.tip;
    if (title && title.trim()) return title.trim();
    // Icon-only buttons: use their accessible name.
    if ((el.matches("button, summary") && !el.textContent.trim()) && el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
    return "";
  };

  const place = (el) => {
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const gap = 10;
    const sideways = el.closest(".sidebar") && window.innerWidth > 680 && r.width < 80; // icon rail: label to the right
    let x, y, side;
    if (sideways) {
      x = r.right + gap; y = r.top + r.height / 2 - t.height / 2; side = "right";
    } else {
      x = r.left + r.width / 2 - t.width / 2;
      y = r.top - t.height - gap; side = "top";
      if (y < 8) { y = r.bottom + gap; side = "bottom"; }
    }
    x = Math.max(8, Math.min(x, window.innerWidth - t.width - 8));
    y = Math.max(8, Math.min(y, window.innerHeight - t.height - 8));
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    tip.dataset.side = side;
  };

  const hide = () => {
    clearTimeout(timer);
    tip.classList.remove("show");
    if (target) {
      if (target.dataset.tip !== undefined && target.dataset.tipFromTitle === "1") {
        target.setAttribute("title", target.dataset.tip); // give the native attribute back
        delete target.dataset.tip; delete target.dataset.tipFromTitle;
      }
      target.removeAttribute("aria-describedby");
    }
    target = null;
  };

  const show = (el) => {
    if (el === target) return;
    hide();
    const text = labelOf(el);
    if (!text) return;
    target = el;
    if (el.hasAttribute("title")) { // hide the native tooltip while ours is showing
      el.dataset.tip = el.getAttribute("title"); el.dataset.tipFromTitle = "1"; el.removeAttribute("title");
    }
    timer = setTimeout(() => {
      if (target !== el || !el.isConnected) return;
      tip.textContent = text;
      tip.classList.add("measure");
      place(el);
      tip.classList.remove("measure");
      tip.classList.add("show");
      el.setAttribute("aria-describedby", tip.id);
    }, SHOW_DELAY);
  };

  const findTarget = (node) => (node instanceof Element ? node.closest("[title], [data-tip], button[aria-label], summary[aria-label]") : null);

  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const el = findTarget(e.target);
    if (el && labelOf(el)) show(el); else if (target) hide();
  });
  document.addEventListener("pointerout", (e) => { if (target && !target.contains(e.relatedTarget)) hide(); });
  document.addEventListener("focusin", (e) => {
    const el = findTarget(e.target);
    if (el && el.matches(":focus-visible") && labelOf(el)) show(el);
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  window.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
})();
