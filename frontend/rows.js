// One link on screen: its row, its ⋯ menu, and dragging it to another place.
import { $, ENVS, ENV_SHORT, api, attempt, copy, countOpen, envTag, h, projectOf, pycharmLink, refresh, remotePage, shortUrl, state, toast } from "./core.js";
import { itemForm } from "./forms.js";
import { destination, icon, isCode, isRequest, remoteOf, reorder, whereabouts } from "./items.js";

function codeButtons(item, compact) {
  const page = remotePage(remoteOf(item));
  return h("span", { class: "envs" },
    item.path && !compact && h("a", { class: "env go", href: pycharmLink(item.path), title: `Open ${item.path} in PyCharm`, onclick: () => countOpen(item) }, "PyCharm"),
    page && h("a", { class: "env go", href: page, target: "_blank", rel: "noopener noreferrer", title: page, onclick: () => countOpen(item) }, "Git"));
}
function opener(item, cls, children) {
  const to = destination(item);
  return to
    ? h("a", { class: cls, href: to.href, ...(to.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {}), title: item.path ? `Open ${item.path} in PyCharm` : item.url, onclick: () => countOpen(item) }, children)
    : h("button", { class: cls, type: "button", title: `Copy ${item.url}`, onclick: attempt(() => { countOpen(item); return copy(item.url); }) }, children);
}

const patchItem = attempt(async (item, change, message) => {
  await api("PATCH", `/items/${item.id}`, change);
  await refresh();
  if (message) toast(message);
});

export const archiveItems = attempt(async (items, archived) => {
  const set = async (on) => { await api("PATCH", "/items", items.map((i) => ({ id: i.id, archived: on }))); await refresh(); };
  await set(archived);
  const what = items.length === 1 ? items[0].title : `${items.length} links`;
  toast(archived ? `${what}: archived` : `${what}: restored`, attempt(() => set(!archived)));
});

function openMenu(button, items) {
  const menu = $("#menu");
  const act = (fn) => () => { menu.hidePopover(); fn(); };
  const entry = (label, fn) => h("button", { type: "button", onclick: act(fn) }, label);
  // The same as dragging, for the keyboard and touch screens.
  const own = button.closest(".row");
  const step = (label, to, side) => own.closest("[data-project]") && to?.matches(".row")
    && entry(label, () => placeItems(idsOf(own), items[0].project_id, { ids: idsOf(to), side }));
  const steps = () => [step("Move up", own.previousElementSibling, "before"), step("Move down", own.nextElementSibling, "after")].filter(Boolean);
  const fill = (item) => menu.replaceChildren(...[
    h("p", { title: item.url }, shortUrl(item.url)),
    entry("Edit", () => itemForm(item)),
    isRequest(item) && entry("Open in browser", () => window.open(item.url, "_blank", "noopener,noreferrer")),
    item.path && entry("Copy folder path", attempt(() => copy(item.path, "Folder path copied"))),
    isCode(item) && remoteOf(item) && entry("Copy git clone command", attempt(() => copy(`git clone ${remoteOf(item)}`, "Command copied"))),
    remoteOf(item) && entry("Copy address", attempt(() => copy(item.url))),
    entry(item.pinned ? "Unpin" : "Pin to top", () => patchItem(item, { pinned: !item.pinned })),
    ...steps(),
    entry(item.archived ? "Restore" : "Archive", () => archiveItems([item], !item.archived)),
    h("p", { id: "env-label" }, "Environment"),
    h("div", { class: "filters", role: "group", "aria-labelledby": "env-label" }, Object.entries(ENVS).map(([env, name]) => h("button", {
      type: "button", "aria-pressed": String(item.env === env), onclick: act(() => patchItem(item, { env }, `${item.title}: ${name.toLowerCase()}`)),
    }, name)))].filter(Boolean));
  if (items.length === 1) fill(items[0]);
  else menu.replaceChildren(h("p", {}, "Which one?"), ...items.map((item) => h("button", {
    type: "button", onclick: () => { fill(item); place(); menu.querySelector("button").focus(); },
  }, `${ENVS[item.env]} · ${shortUrl(item.url)}`)), h("p", {}, "All of them"), ...steps(), entry("Archive", () => archiveItems(items, true)));
  const at = button.getBoundingClientRect();
  const place = () => {
    menu.style.left = Math.max(8, Math.min(at.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = (at.bottom + menu.offsetHeight + 8 > innerHeight ? Math.max(8, at.top - menu.offsetHeight - 4) : at.bottom + 4) + "px";
  };
  menu.showPopover();
  place();
  menu.querySelector("button").focus();
}

const idsOf = (rowEl) => rowEl.dataset.ids.split(" ").map(Number);
const listOf = (projectId) => state.items.filter((i) => i.project_id === projectId).map((i) => i.id);

// Put links into a project: next to the anchor row, or at the end when there is none.
const placeItems = attempt(async (ids, projectId, anchor) => {
  const moved = state.items.filter((i) => ids.includes(i.id) && (anchor || i.project_id !== projectId));
  if (!moved.length) return;
  const sources = new Set([projectId, ...moved.map((i) => i.project_id)]);
  const before = [...sources].map((id) => ({ project_id: id, ids: listOf(id) }));
  const after = reorder(before[0].ids, moved.map((i) => i.id), anchor);
  if (after.join() === before[0].ids.join()) return;
  await api("PUT", "/items/order", { project_id: projectId, ids: after });
  await refresh();
  toast(sources.size > 1 ? `Moved to ${state.projects.find((p) => p.id === projectId)?.name || "Inbox"}` : "Order saved", attempt(async () => {
    for (const list of before) await api("PUT", "/items/order", list);
    await refresh();
  }));
});

const DRAG = "application/x-devorganizer";
let dragged = []; // the links being dragged; the browser hides the drag's data until the drop
const clearMarks = () => { for (const el of document.querySelectorAll(".row:is(.mark-before, .mark-end), .drop")) el.classList.remove("mark-before", "mark-end", "drop"); };

// A place in the side panel: links dropped on a project go to its end; action does something else with them.
export function dropTarget(el, projectId, action = (ids) => placeItems(ids, projectId)) {
  const ours = (e) => e.dataTransfer.types.includes(DRAG);
  el.addEventListener("dragover", (e) => { if (ours(e)) { e.preventDefault(); el.classList.add("drop"); } });
  el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("drop"); });
  el.addEventListener("drop", (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    clearMarks();
    action(JSON.parse(e.dataTransfer.getData(DRAG)));
  });
  return el;
}

// A panel of rows: links dropped here land where the line shows. type: accept only links of that type.
export function sortable(panel, projectId, type) {
  panel.dataset.project = projectId ?? "";
  const spot = (e) => {
    const rows = [...panel.querySelectorAll(".row")];
    const next = rows.find((r) => { const box = r.getBoundingClientRect(); return e.clientY < box.top + box.height / 2; });
    return next ? { row: next, side: "before" } : { row: rows.at(-1), side: "after" };
  };
  const ours = (e) => e.dataTransfer.types.includes(DRAG) && (!type || state.items.some((i) => dragged.includes(i.id) && i.type === type));
  panel.addEventListener("dragover", (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    clearMarks();
    const { row: at, side } = spot(e);
    if (at) at.classList.add(side === "before" ? "mark-before" : "mark-end");
    if (!at || state.items.some((i) => dragged.includes(i.id) && i.project_id !== projectId)) panel.classList.add("drop");
  });
  panel.addEventListener("dragleave", (e) => { if (!panel.contains(e.relatedTarget)) clearMarks(); });
  panel.addEventListener("drop", (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    const { row: at, side } = spot(e);
    clearMarks();
    placeItems(JSON.parse(e.dataTransfer.getData(DRAG)), projectId, at && { ids: idsOf(at), side });
  });
  return panel;
}

// One row for one link, or for the same link in several environments.
// compact: on the narrow cards at the top, with the project's name and fewer buttons. extra: a button of its own.
export function row(items, { compact = false, details = false, extra = null } = {}) {
  const [item] = items;
  const many = items.length > 1;
  const code = !many && isCode(item);
  const label = [h("b", {}, item.title),
    compact && h("small", { class: "plain" }, projectOf(item)?.name || "Inbox"),
    details && whereabouts(item).map((line) => h("small", {}, line)),
    details && item.note && h("small", { class: "plain wrap" }, item.note)];
  return h("div", {
    class: "row" + (!many && item.env === "prod" ? " is-prod" : ""), draggable: "true", "data-ids": items.map((i) => i.id).join(" "),
    ondragend: () => { dragged = []; clearMarks(); },
    ondragstart: (e) => { dragged = items.map((i) => i.id); e.dataTransfer.setData(DRAG, JSON.stringify(items.map((i) => i.id))); e.dataTransfer.effectAllowed = "copyMove"; },
  }, icon(item.type),
  many ? h("div", { class: "label" }, label.flat()) : opener(item, "link label", label.flat()),
  !many && item.tags.map((t) => h("span", { class: "tag" }, "#" + t)),
  !many && !destination(item) && h("span", { class: "tag" }, "Copy"),
  many ? h("span", { class: "envs" }, items.map((i) => opener(i, `env ${i.env || "unset"}`, ENV_SHORT[i.env] || "not set"))) : [code && codeButtons(item, compact), envTag(item)], extra,
  h("button", { class: "quiet dots", type: "button", "aria-label": `Actions for ${item.title}`, onclick: (e) => openMenu(e.currentTarget, items) }, "⋯"));
}

$("#menu").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const buttons = [...e.currentTarget.querySelectorAll("button")];
  const step = e.key === "ArrowDown" ? 1 : -1;
  buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
});
// The menu hangs on its button, so it closes when the page moves under it.
addEventListener("scroll", (e) => { if (e.target === document && $("#menu").matches(":popover-open")) $("#menu").hidePopover(); }, { passive: true, capture: true });
