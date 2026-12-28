// Organize mode: move project panels on the board. Every move is saved at once.
import { api, attempt, h, logo, refresh, state, toast } from "./core.js";

let queue = Promise.resolve();
function save(onsaved) {
  const places = [...document.querySelectorAll(".organize .board")].flatMap((board) =>
    [...board.querySelectorAll(".panel")].map((p) => ({ id: Number(p.dataset.id), area: board.dataset.area })));
  // One after another, so an earlier move cannot overwrite a later one.
  queue = queue.then(attempt(async () => {
    try { await api("PUT", "/layout", { projects: places }); } catch (err) { await refresh(); throw err; }
    const place = new Map(places.map((p, n) => [p.id, { ...p, n }]));
    for (const p of state.projects) p.area = place.get(p.id)?.area ?? p.area;
    const order = (p) => place.get(p.id)?.n ?? Infinity;
    state.projects.sort((a, b) => order(a) - order(b) || a.id - b.id);
    onsaved();
    toast("Position saved");
  }));
}

function startDrag(e, panel, onsaved) {
  if (e.button !== 0) return;
  // On a touch screen only the panel's title drags; the rest still scrolls.
  if (e.pointerType === "touch" && !e.target.closest(".card-head")) return;
  const from = { x: e.clientX, y: e.clientY };
  const box = panel.getBoundingClientRect();
  const home = { board: panel.parentElement, next: panel.nextSibling };
  let at = from, ghost = null, over = null, frame = 0;

  const place = () => {
    const el = document.elementFromPoint(at.x, at.y);
    const board = el?.closest(".organize .board") || el?.closest(".organize section")?.querySelector(".board");
    if (!board) { over = null; return; }
    const target = el.closest(".panel");
    if (target === panel) { over = null; return; }
    if (target) {
      if (target === over) return; // moved for this one already; wait until the pointer leaves it
      over = target;
      const r = target.getBoundingClientRect();
      const before = board === panel.parentElement
        ? Boolean(target.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING)
        : at.x < r.left + r.width / 2;
      if (before) target.before(panel); else target.after(panel);
      return;
    }
    over = null;
    const last = [...board.querySelectorAll(".panel")].at(-1);
    const r = last?.getBoundingClientRect();
    if (board !== panel.parentElement || (last !== panel && at.y > r.top && (at.x > r.right || at.y > r.bottom))) board.append(panel);
  };
  const tick = () => {
    const edge = 80;
    const speed = at.y < edge + 50 ? at.y - edge - 50 : at.y > innerHeight - edge ? at.y - innerHeight + edge : 0;
    if (speed) { scrollBy(0, speed / 5); place(); }
    frame = requestAnimationFrame(tick);
  };
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    at = { x: ev.clientX, y: ev.clientY };
    if (!ghost) {
      if (Math.hypot(at.x - from.x, at.y - from.y) < 5) return;
      ghost = panel.cloneNode(true);
      ghost.classList.add("ghost");
      ghost.style.width = box.width + "px";
      document.body.append(ghost);
      panel.classList.add("moving");
      frame = requestAnimationFrame(tick);
    }
    ghost.style.transform = `translate(${box.left + at.x - from.x}px, ${box.top + at.y - from.y}px)`;
    place();
  };
  const finish = (keep) => {
    cancelAnimationFrame(frame);
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", cancel);
    removeEventListener("keydown", key, true);
    if (!ghost) return;
    ghost.remove();
    panel.classList.remove("moving");
    if (!keep) home.board.insertBefore(panel, home.next);
    else if (panel.parentElement !== home.board || panel.nextSibling !== home.next) save(onsaved);
  };
  const up = (ev) => { if (ev.pointerId === e.pointerId) finish(true); };
  const cancel = (ev) => { if (ev.pointerId === e.pointerId) finish(false); };
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); finish(false); } };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", cancel);
  addEventListener("keydown", key, true);
  if (e.pointerType === "mouse") { e.preventDefault(); panel.focus({ preventScroll: true }); }
}

function moveByKey(e, panel, onsaved) {
  const back = e.key === "ArrowLeft" || e.key === "ArrowUp";
  if (!back && e.key !== "ArrowRight" && e.key !== "ArrowDown") return;
  e.preventDefault();
  const near = back ? panel.previousElementSibling : panel.nextElementSibling;
  if (near) { if (back) near.before(panel); else near.after(panel); }
  else {
    const boards = [...document.querySelectorAll(".organize .board")];
    const board = boards[boards.indexOf(panel.parentElement) + (back ? -1 : 1)];
    if (!board) return;
    if (back) board.append(panel); else board.prepend(panel);
  }
  panel.focus();
  panel.scrollIntoView({ block: "nearest" });
  save(onsaved);
}

// groups: [[name, projects]]; rowsOf(project) draws its links; onsaved redraws the sidebar.
export function organizePage(groups, rowsOf, onsaved, ondone) {
  const panel = (project) => {
    const el = h("div", { class: "panel", tabindex: 0, "data-id": project.id, role: "group", "aria-label": `${project.name}. Use the arrow keys to move it.`,
      onpointerdown: (e) => startDrag(e, el, onsaved), onkeydown: (e) => moveByKey(e, el, onsaved) },
    h("div", { class: "card-head" }, h("h3", {}, logo(project), project.name), h("span", { class: "grip", "aria-hidden": "true" }, "⠿")),
    h("div", { inert: true }, rowsOf(project)));
    return el;
  };
  const shift = (button, step) => {
    const section = button.closest("section");
    const other = step < 0 ? section.previousElementSibling : section.nextElementSibling;
    if (!other) return;
    if (step < 0) other.before(section); else other.after(section);
    button.focus();
    section.scrollIntoView({ block: "nearest" });
    save(onsaved);
  };
  return [
    h("div", { class: "head" }, h("div", {}, h("h1", {}, "Organize"), h("p", {}, "Drag a panel where you want it, also into another group. Each move is saved.")),
      h("button", { class: "primary", type: "button", onclick: ondone }, "Done")),
    h("div", { class: "organize" }, groups.map(([name, projects]) => h("section", {},
      h("div", { class: "side-head" }, h("h2", {}, name), h("div", {},
        h("button", { class: "quiet", type: "button", "aria-label": `Move group ${name} up`, onclick: (e) => shift(e.currentTarget, -1) }, "↑"),
        h("button", { class: "quiet", type: "button", "aria-label": `Move group ${name} down`, onclick: (e) => shift(e.currentTarget, 1) }, "↓"))),
      h("div", { class: "board", "data-area": projects[0].area }, projects.map(panel))))),
  ];
}
