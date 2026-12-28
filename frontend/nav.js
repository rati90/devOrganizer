// The side panel: projects, favorites, their order, and the narrow form.
import { $, api, attempt, h, logo, refresh, state, toast } from "./core.js";
import { projectForm } from "./forms.js";
import { activeProjects, archivedProjects, areas, icon, inbox } from "./items.js";
import { archiveItems, dropTarget } from "./rows.js";

// Two characters for the narrow panel: "Green Market" → GM, "PhotoDesk" → PD, "Keycloak" → Ke.
function shortName(name) {
  const words = name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").split(/[\s_-]+/).filter(Boolean);
  return words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...name].slice(0, 2).join("");
}
function showTip(el, text) {
  if (document.documentElement.dataset.side !== "closed" || innerWidth <= 760) return;
  const r = el.getBoundingClientRect();
  const tip = $("#tip");
  tip.textContent = text;
  tip.style.top = r.top + r.height / 2 + "px";
  tip.style.left = r.right + 10 + "px";
  tip.hidden = false;
}
const hideTip = () => { $("#tip").hidden = true; };

// ---------- project order and favorites ----------
const DRAG_PROJECT = "application/x-devorganizer-project";
const favorites = () => activeProjects().filter((p) => p.favorite !== null).sort((a, b) => a.favorite - b.favorite);
const layoutNow = () => [...areas().values()].flat().map((p) => ({ id: p.id, area: p.area, favorite: p.favorite }));

const saveLayout = attempt(async (projects, message) => {
  const before = layoutNow();
  if (JSON.stringify(before) === JSON.stringify(projects)) return;
  await api("PUT", "/layout", { projects });
  await refresh();
  toast(message, attempt(async () => { await api("PUT", "/layout", { projects: before }); await refresh(); }));
});

// to: { favorites: true } or { area }, and before: the project id it lands in front of, or null for the end.
function moveProject(id, to) {
  const places = layoutNow();
  const moved = places.find((p) => p.id === id);
  const put = (list) => { const at = list.findIndex((p) => p.id === to.before); list.splice(at < 0 ? list.length : at, 0, moved); };
  const favs = places.filter((p) => p.favorite !== null && p !== moved).sort((a, b) => a.favorite - b.favorite);
  let order = places;
  if (to.favorites) put(favs);
  else {
    // Group by group, so moving one project never changes the order of the groups.
    const groups = [...new Set(places.map((p) => p.area))].map((area) => [area, places.filter((p) => p.area === area && p !== moved)]);
    moved.area = to.area;
    put(groups.find(([area]) => area === to.area)[1]);
    order = groups.flatMap(([, list]) => list);
  }
  moved.favorite = null;
  favs.forEach((p, n) => { p.favorite = n; });
  const name = state.projects.find((p) => p.id === id).name;
  saveLayout(order, to.favorites ? `${name} is in Favorites` : `${name} moved to ${to.area || "Other"}`);
}
export function toggleFavorite(project) {
  if (project.favorite === null) { moveProject(project.id, { favorites: true, before: null }); return; }
  const places = layoutNow();
  places.find((p) => p.id === project.id).favorite = null;
  saveLayout(places, `${project.name} removed from Favorites`);
}
export const setArchived = attempt(async (project, archived) => {
  const set = async (on) => { await api("PATCH", `/projects/${project.id}`, { archived: on }); await refresh(); };
  await set(archived);
  toast(archived ? `${project.name} is in the Archive` : `${project.name} is back on the board`, attempt(() => set(!archived)));
});
// The Archive in the panel: projects and links dropped on it are archived.
function archiveTarget(el) {
  const ours = (e) => e.dataTransfer.types.includes(DRAG_PROJECT);
  el.addEventListener("dragover", (e) => { if (ours(e)) { e.preventDefault(); el.classList.add("drop"); } });
  el.addEventListener("dragleave", () => el.classList.remove("drop"));
  el.addEventListener("drop", (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    endSort();
    setArchived(state.projects.find((p) => p.id === Number(e.dataTransfer.getData(DRAG_PROJECT))), true);
  });
  return dropTarget(el, null, (ids) => archiveItems(state.items.filter((i) => ids.includes(i.id)), true));
}
const starButton = (p) => h("button", { class: "star", type: "button", "aria-pressed": String(p.favorite !== null),
  "aria-label": p.favorite === null ? `Add ${p.name} to Favorites` : `Remove ${p.name} from Favorites`, onclick: () => toggleFavorite(p) }, p.favorite === null ? "☆" : "★");

function clearMarks() { for (const el of document.querySelectorAll(".mark-before, .mark-end")) el.classList.remove("mark-before", "mark-end"); }
function endSort() { clearMarks(); $("#nav").classList.remove("sorting"); }
function sortSpot(e) {
  const group = e.dataTransfer.types.includes(DRAG_PROJECT) && e.target.closest(".nav-group");
  if (!group) return null;
  const next = [...group.querySelectorAll(".nav-row")].find((row) => { const r = row.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  return { group, next };
}
$("#nav").addEventListener("dragover", (e) => {
  const spot = sortSpot(e);
  clearMarks();
  if (!spot) return;
  e.preventDefault();
  if (spot.next) spot.next.classList.add("mark-before"); else spot.group.classList.add("mark-end");
});
$("#nav").addEventListener("dragleave", (e) => { if (!e.currentTarget.contains(e.relatedTarget)) clearMarks(); });
$("#nav").addEventListener("drop", (e) => {
  const spot = sortSpot(e);
  if (!spot) return;
  e.preventDefault();
  endSort();
  const id = Number(e.dataTransfer.getData(DRAG_PROJECT));
  let next = spot.next;
  if (next && Number(next.dataset.id) === id) next = next.nextElementSibling;
  const before = next ? Number(next.dataset.id) : null;
  moveProject(id, "favorites" in spot.group.dataset ? { favorites: true, before } : { area: spot.group.dataset.area, before });
});

export function renderNav(route) {
  hideTip();
  const tipped = (name) => ({ onmouseenter: (e) => showTip(e.currentTarget, name), onmouseleave: hideTip, onfocus: (e) => showTip(e.currentTarget, name), onblur: hideTip });
  // count: only for the Inbox, where it means links that still need a project.
  const link = (href, name, count, short = shortName(name)) => h("a", { href, "aria-label": count ? `${name}, ${count}` : name, "aria-current": route === href ? "page" : null, ...tipped(count ? `${name} · ${count}` : name) },
    h("span", { class: "abbr" + (typeof short === "string" ? " letters" : ""), "aria-hidden": "true" }, short), h("span", { class: "name" }, name), count > 0 && h("span", { class: "count" }, count));
  const favs = favorites();
  const entry = (p) => {
    const a = dropTarget(link(`#/p/${p.id}`, p.name, 0, logo(p) || undefined), p.id);
    a.addEventListener("dragstart", (e) => { hideTip(); e.dataTransfer.setData(DRAG_PROJECT, String(p.id)); e.dataTransfer.effectAllowed = "move"; $("#nav").classList.add("sorting"); });
    a.addEventListener("dragend", endSort);
    return h("div", { class: "nav-row", "data-id": p.id }, a, starButton(p));
  };
  const group = (name, attrs, list, empty) => h("div", { class: "nav-group", ...attrs }, h("h2", {}, name), list.length ? list.map(entry) : empty);
  $("#nav").replaceChildren(
    dropTarget(link("#/inbox", "Inbox", inbox().length, icon("inbox")), null),
    group("Favorites", { "data-favorites": true }, favs, h("p", { class: "nav-hint" }, h("span", { class: "abbr only-narrow" }, "☆"), h("span", { class: "name" }, "Drag a project here"))),
    ...[...areas()].map(([area, list]) => group(area, { "data-area": list[0].area }, list.filter((p) => p.favorite === null))),
    h("button", { class: "quiet", type: "button", "aria-label": "New project", onclick: () => projectForm(), ...tipped("New project") }, h("span", { class: "abbr" }, "+"), h("span", { class: "name" }, "New project")),
    archiveTarget(link("#/archive", "Archive", 0, icon("archive"))));
}

// ---------- side panel ----------
function drawSide() {
  const shown = document.documentElement.dataset.side !== "closed";
  const label = shown ? "Minimize projects panel (⌘B)" : "Expand projects panel (⌘B)";
  $("#side").setAttribute("aria-label", label);
  $("#side").setAttribute("aria-expanded", String(shown));
  $("#side").title = label;
}
export function toggleSide() {
  const next = document.documentElement.dataset.side === "closed" ? "open" : "closed";
  localStorage.setItem("side", next);
  document.documentElement.dataset.side = next;
  drawSide();
  hideTip();
}
$("#side").addEventListener("click", toggleSide);
drawSide();

