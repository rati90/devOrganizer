// The pages, and which one the address shows.
import { $, ENVS, TYPES, api, backLink, explain, h, hooks, logo, state } from "./core.js";
import { APP_TOOLS } from "./data.js";
import { importForm, itemForm, projectForm, showForm } from "./forms.js";
import { activeItems, activeProjects, archivedIn, archivedProjects, areas, icon, inbox, itemsIn, mergeEnvs } from "./items.js";
import { renderNav, setArchived, toggleFavorite, toggleSide } from "./nav.js";
import { closeNote, newNotePage, notePage, notesList } from "./notes.js";
import { organizePage } from "./organize.js";
import { progressBadge, progressPanel } from "./progress.js";
import { newQueryPage, queriesPanel, queryPage } from "./queries.js";
import { requestPage } from "./request.js";
import { archiveItems, row, sortable } from "./rows.js";
import { openSearch } from "./search.js";
import { clearPicks, selectMode, selectPage, setSelecting, syncPicks } from "./select.js";
import "./theme.js";
import { toolsPage } from "./tools.js";

const CARD_LIMIT = 9;
const RECENT_LIMIT = 4;
let envFilter = "all";
let organizing = false;

function boardPage() {
  if (!state.items.length && !state.projects.length) {
    return [h("div", { class: "empty" }, "No links yet. Paste a list of links, or load the bookmark file you exported from your browser.", h("br"),
      h("button", { class: "primary", type: "button", onclick: () => importForm() }, "Import bookmarks"))];
  }
  if (organizing && activeProjects().length) {
    return organizePage([...areas()], (p) => {
      const rows = mergeEnvs(itemsIn(p.id));
      return [...rows.slice(0, CARD_LIMIT).map((r) => row(r)), rows.length > CARD_LIMIT && h("p", { class: "muted hollow" }, `${rows.length - CARD_LIMIT} more`)];
    }, () => renderNav("#/"), () => { organizing = false; render(); });
  }
  const live = activeItems();
  const countEnv = (env) => live.filter((i) => env === "all" || i.env === env).length;
  if (!countEnv(envFilter)) envFilter = "all";
  const match = (i) => envFilter === "all" || i.env === envFilter;
  const { "": unset, ...marked } = ENVS;
  const filters = h("div", { class: "segments", role: "group", "aria-label": "Environment" },
    [["all", "All"], ...Object.entries(marked), ["", unset]].filter(([key]) => countEnv(key)).map(([key, name]) => h("button", {
      type: "button", "aria-pressed": String(envFilter === key), onclick: () => { envFilter = key; clearPicks(); render(); },
    }, name, h("span", { class: "n" }, countEnv(key)))));

  if (selectMode.on) return selectPage(filters, match);
  const pinned = live.filter((i) => i.pinned && match(i)).sort((a, b) => a.id - b.id);
  const recent = live.filter((i) => i.last_opened && !i.pinned && match(i))
    .sort((a, b) => b.last_opened.localeCompare(a.last_opened)).slice(0, RECENT_LIMIT);
  const strip = (title, items) => items.length > 0 && h("section", {}, h("h2", {}, title),
    h("div", { class: "strip" }, items.map((i) => row([i], { compact: true }))));

  const card = (name, href, projectId, project) => {
    const all = itemsIn(projectId);
    const rows = mergeEnvs(all.filter(match));
    if (!rows.length && envFilter !== "all") return null;
    return sortable(h("div", { class: "panel" },
      h("div", { class: "card-head" }, h("h3", {}, logo(project), h("a", { href }, name)), project && progressBadge(project),
        h("button", { class: "quiet", type: "button", "aria-label": `Add link to ${name}`, title: "Add link", onclick: () => itemForm({ project_id: projectId }) }, "+")),
      rows.slice(0, CARD_LIMIT).map((r) => row(r)),
      !rows.length && h("p", { class: "muted hollow" }, "Drop a link here, or press +"),
      rows.length > CARD_LIMIT && h("a", { class: "more", href }, `${rows.length - CARD_LIMIT} more`)), projectId);
  };
  const group = (title, cards) => cards.some(Boolean) && h("section", {}, h("h2", {}, title), h("div", { class: "board" }, cards.filter(Boolean)));
  return [
    h("div", { class: "head board-head" }, h("h1", {}, "All links"), filters, h("div", { class: "actions" },
      h("button", { type: "button", onclick: () => { setSelecting(true); render(); scrollTo(0, 0); } }, "Select"),
      activeProjects().length > 1 && h("button", { type: "button", onclick: () => { organizing = true; render(); scrollTo(0, 0); } }, "Organize"))),
    strip("Pinned", pinned), strip("Recently opened", recent),
    inbox().length > 0 && group("To file", [card("Inbox", "#/inbox", null)]),
    ...[...areas()].map(([area, list]) => group(area, list.map((p) => card(p.name, `#/p/${p.id}`, p.id, p)))),
  ];
}

function grouped(items) {
  return Object.entries(TYPES).map(([type, name]) => {
    const list = items.filter((i) => i.type === type && type !== "repo"); // code has its own section
    return list.length > 0 && h("section", {}, h("h2", {}, name), sortable(h("div", { class: "panel" }, list.map((i) => row([i], { details: true }))), list[0].project_id, type));
  });
}

function chatsPanel(project, chats) {
  return h("section", {}, h("div", { class: "side-head" }, h("h2", {}, "Chats"),
    h("button", { class: "quiet", type: "button", onclick: () => itemForm({ project_id: project.id, type: "chat" }) }, "Add chat")),
  sortable(h("div", { class: "panel" }, chats.length ? chats.map((i) => row([i], { details: true }))
    : h("p", { class: "muted hollow" }, "Add this project's Telegram channels: @name or a t.me link.")), project.id, "chat"));
}

function codePanel(project, items) {
  return h("section", {}, h("div", { class: "side-head" }, h("h2", {}, "Code"),
    h("button", { class: "quiet", type: "button", onclick: () => itemForm({ project_id: project.id, type: "repo" }) }, "Add code")),
  sortable(h("div", { class: "panel" }, items.length ? items.map((i) => row([i], { details: true }))
    : h("p", { class: "muted hollow" }, "Add the folder you open in PyCharm and its Git repository.")), project.id, "repo"));
}

const restorable = (item, options) => row([item], { ...options, extra: h("button", { class: "restore", type: "button", "aria-label": `Restore ${item.title}`, onclick: () => archiveItems([item], false) }, "Restore") });
const opened = new Set(); // projects whose archived links are unfolded
function archivedPanel(projectId) {
  const list = archivedIn(projectId);
  const box = list.length > 0 && h("details", { class: "archived", open: opened.has(projectId), ontoggle: () => { if (box.open) opened.add(projectId); else opened.delete(projectId); } },
    h("summary", {}, `Archived links (${list.length})`), h("div", { class: "panel" }, list.map((i) => restorable(i, { details: true }))));
  return box;
}

function projectPage(project) {
  const all = itemsIn(project.id);
  const items = all.filter((i) => i.type !== "chat" && i.type !== "repo");
  const code = all.filter((i) => i.type === "repo");
  const links = items.length ? grouped(items) : h("div", { class: "empty" }, archivedIn(project.id).length ? "All links of this project are archived. You find them below." : "This project has no links yet. Add its docs, admin panel, API and tasks.", h("br"),
    h("button", { type: "button", onclick: () => itemForm({ project_id: project.id }) }, "Add link"));
  return [
    h("div", { class: "head" }, h("div", {}, project.archived ? backLink("#/archive", "Archive") : backLink("#/", "All links"), h("h1", {}, logo(project), project.name), project.description && h("p", {}, project.description)),
      h("div", { class: "actions" },
        !project.archived && h("button", { type: "button", "aria-pressed": String(project.favorite !== null), onclick: () => toggleFavorite(project) }, project.favorite === null ? "☆ Favorite" : "★ Favorite"),
        h("button", { type: "button", onclick: () => projectForm(project) }, "Edit project"),
        project.archived ? h("button", { class: "primary", type: "button", onclick: () => setArchived(project, false) }, "Restore")
          : h("button", { type: "button", onclick: () => setArchived(project, true) }, "Archive"))),
    project.archived && h("p", { class: "muted notice" }, "This project is in the Archive. Everything in it still works; it is only hidden from the board and the panel."),
    h("div", { class: "project" },
      h("div", {}, code.length ? [codePanel(project, code), links].flat() : [links, codePanel(project, code)].flat(), queriesPanel(project), archivedPanel(project.id)),
      h("div", {}, progressPanel(project, showForm), chatsPanel(project, all.filter((i) => i.type === "chat")), notesList(project))),
  ];
}

function inboxPage() {
  const items = inbox();
  return [
    h("div", { class: "head" }, h("div", {}, h("h1", {}, "Inbox"), h("p", {}, "Links that don't belong to a project yet. Edit one to file it."))),
    items.length ? grouped(items) : h("div", { class: "empty" }, "Everything is filed."), archivedPanel(null),
  ];
}

function archivePage() {
  const list = archivedProjects();
  const away = new Set(list.map((p) => p.id));
  const links = state.items.filter((i) => i.archived && !away.has(i.project_id));
  const inside = (p) => {
    const count = (all, one, many) => { const n = all.filter((x) => x.project_id === p.id).length; return n && `${n} ${n === 1 ? one : many}`; };
    return [count(state.items, "link", "links"), count(state.pages, "note", "notes"), count(state.queries, "query", "queries")].filter(Boolean).join(", ") || "Empty";
  };
  return [
    h("div", { class: "head" }, h("div", {}, h("h1", {}, "Archive"), h("p", {}, "Projects and links you do not need now. Nothing is deleted, and search still finds them."))),
    list.length > 0 && h("section", {}, h("h2", {}, "Projects"), h("div", { class: "panel archive" }, list.map((p) => h("div", { class: "row" }, logo(p) || icon("folder"),
      h("a", { class: "link label", href: `#/p/${p.id}` }, h("b", {}, p.name), h("small", { class: "plain" }, [p.area, inside(p)].filter(Boolean).join(" · "))),
      h("button", { type: "button", "aria-label": `Restore ${p.name}`, onclick: () => setArchived(p, false) }, "Restore"))))),
    links.length > 0 && h("section", {}, h("h2", {}, "Links"), h("div", { class: "panel archive" }, links.map((i) => restorable(i, { compact: true })))),
    !list.length && !links.length && h("div", { class: "empty" }, "The Archive is empty. Drag a project or a link onto Archive in the left panel, or use Archive on a project page or in a link's ⋯ menu."),
  ];
}

function missingPage() {
  return [h("div", { class: "head" }, h("h1", {}, "Nothing here")),
    h("div", { class: "empty" }, "This page was deleted, or the address is wrong.", h("br"), h("a", { class: "button", href: "#/" }, "Go to All links"))];
}

// What an address shows → { draw, title, projectId (the project it belongs to) }
function resolve(route) {
  const [, kind, id] = route.match(/^#\/(p|n|new-note|q|new-query|r)\/(\d+)$/) || [];
  const found = (list) => list.find((x) => x.id === Number(id));
  const project = kind === "p" && found(state.projects);
  if (project) return { draw: () => projectPage(project), title: project.name, projectId: project.id };
  const note = kind === "n" && found(state.pages);
  if (note) return { draw: () => notePage(note), title: note.title, projectId: note.project_id };
  const noteFor = kind === "new-note" && found(state.projects);
  if (noteFor) return { draw: () => newNotePage(noteFor), title: "New page", projectId: noteFor.id };
  const query = kind === "q" && found(state.queries);
  if (query) return { draw: () => queryPage(query), title: query.title, projectId: query.project_id };
  const queryFor = kind === "new-query" && found(state.projects);
  if (queryFor) return { draw: () => newQueryPage(queryFor), title: "New query", projectId: queryFor.id };
  const request = kind === "r" && found(state.items);
  if (request) return { draw: () => requestPage(request), title: request.title, projectId: request.project_id };
  if (/^#\/tools(\/|$)/.test(route)) return { draw: () => toolsPage(route, APP_TOOLS), title: "Tools", tools: true };
  if (route === "#/inbox") return { draw: inboxPage, title: "Inbox" };
  if (route === "#/archive") return { draw: archivePage, title: "Archive" };
  if (["", "#", "#/"].includes(route)) return { draw: boardPage };
  return { draw: missingPage, title: "Nothing here" };
}
const here = () => resolve(location.hash.split("?")[0]);

// Drawing replaces every element, so the focus is put back on the same button or link.
const CONTROLS = "a, button, input, select, textarea";
const nameOf = (el) => [el.tagName, el.getAttribute("href"), el.getAttribute("aria-label") || el.textContent].join();
function keepFocus(draw) {
  const el = document.activeElement?.closest("#nav, #main") && document.activeElement;
  const name = el && nameOf(el);
  const twins = () => [...document.querySelectorAll(`#nav :is(${CONTROLS}), #main :is(${CONTROLS})`)].filter((x) => nameOf(x) === name);
  const at = el ? twins().indexOf(el) : -1;
  draw();
  if (at >= 0 && !el.isConnected) { const now = twins(); (now[at] || now.at(-1))?.focus({ preventScroll: true }); }
}

function render() {
  const route = location.hash.split("?")[0] || "#/";
  const page = here();
  document.title = (page.title ? page.title + " · " : "") + "devorganizer";
  for (const [tab, on] of [["#tab-links", !page.tools], ["#tab-tools", page.tools]]) {
    if (on) $(tab).setAttribute("aria-current", "page"); else $(tab).removeAttribute("aria-current");
  }
  document.documentElement.toggleAttribute("data-tools", Boolean(page.tools)); // projects have no use there
  if ($("#menu").matches(":popover-open")) $("#menu").hidePopover();
  keepFocus(() => {
    const away = archivedProjects().some((p) => p.id === page.projectId);
    renderNav(away ? "#/archive" : page.projectId ? `#/p/${page.projectId}` : route);
    $("#main").replaceChildren(...page.draw().flat().filter(Boolean));
  });
  if ($("#bulk")) syncPicks();
}

// Opened by the bookmarks bar button: only the form shows, and the window goes away with it.
function saveWindow() {
  const root = document.documentElement;
  root.toggleAttribute("data-save-window", true);
  $("#form").addEventListener("close", () => {
    window.close();
    root.removeAttribute("data-save-window"); // seen only if the browser keeps the window open
  }, { once: true });
}

function onRoute() {
  closeNote();
  const [route, query] = location.hash.split("?");
  if (route === "#main") { history.replaceState(null, "", lastRoute); $("#main").focus(); return; } // the "Skip to content" link
  lastRoute = location.hash || "#/";
  if (route === "#/add") {
    const params = new URLSearchParams(query);
    history.replaceState(null, "", "#/");
    render();
    itemForm({ url: params.get("url") || "", title: params.get("title") || "" });
    if (params.has("window") || window.opener) saveWindow();
    return;
  }
  organizing = false;
  setSelecting(false);
  render();
  scrollTo(0, 0);
}
let lastRoute = "#/";

// ---------- start ----------
hooks.render = render;
const addHere = () => itemForm({ project_id: here().projectId });
$("#open-search").addEventListener("click", openSearch);
$("#open-add").addEventListener("click", addHere);
document.addEventListener("keydown", (e) => {
  // e.code, so the shortcuts also work with a Russian keyboard layout.
  if ((e.metaKey || e.ctrlKey) && e.code === "KeyK") { e.preventDefault(); openSearch(); return; }
  if ((e.metaKey || e.ctrlKey) && e.code === "KeyB" && !e.target.closest("textarea, dialog")) { e.preventDefault(); toggleSide(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input, textarea, select, dialog")) return;
  if (e.code === "Slash") { e.preventDefault(); openSearch(); }
  if (e.code === "KeyN") { e.preventDefault(); addHere(); }
});

async function start() {
  try { Object.assign(state, await api("GET", "/state")); }
  catch (err) {
    $("#main").replaceChildren(h("div", { class: "head" }, h("h1", {}, "Your links could not be loaded")),
      h("div", { class: "empty" }, `${explain(err)}. Your data is safe. In the project folder run:`, h("p", {}, h("code", {}, "docker compose up -d")),
        h("button", { class: "primary", type: "button", onclick: start }, "Try again")));
    return;
  }
  onRoute();
  // Moving to another page also moves the keyboard and the screen reader there.
  window.onhashchange = () => { onRoute(); if (!$("dialog[open]")) ($("#main [data-focus]") || $("#main")).focus({ preventScroll: true }); };
}
start();
