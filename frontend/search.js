// The search window (⌘K).
import { $, WORDS, attempt, copy, countOpen, envTag, h, logo, projectOf, state } from "./core.js";
import { APP_TOOLS } from "./data.js";
import { itemForm } from "./forms.js";
import { activeItems, destination, icon, whereabouts } from "./items.js";
import { STATUSES } from "./progress.js";
import { TOOLS } from "./tools.js";

let hits = [], selected = 0;
function search(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = [];
  const score = (title, project, rest) => {
    let total = 0;
    for (const w of words) {
      if (title.split(/[\s./-]+/).some((t) => t.startsWith(w))) total += 6;
      else if (project.split(/\s+/).some((t) => t.startsWith(w))) total += 5;
      else if (w.length > 2 && title.includes(w)) total += 4;
      else if (rest.split(/[\s./-]+/).some((t) => t.startsWith(w))) total += 3;
      else if (w.length > 2 && rest.includes(w)) total += 1; // "db" must not find "sandbox"
      else return 0;
    }
    return total;
  };
  for (const item of words.length ? state.items : activeItems()) {
    const project = projectOf(item);
    const rest = [item.url, item.path, item.note, ...item.tags, WORDS[item.type], WORDS[item.env] || ""].join(" ").toLowerCase();
    const s = words.length ? score(item.title.toLowerCase(), (project?.name || "").toLowerCase(), rest) : 1;
    if (s) scored.push({ item, project, s: s + Math.min(2, Math.log10(1 + item.open_count)) + (item.pinned ? 0.5 : 0) });
  }
  if (words.length) for (const project of state.projects) {
    const s = score(project.name.toLowerCase(), "", `${project.description} ${project.status && STATUSES[project.status]}`.toLowerCase());
    if (s) scored.push({ project, s: s - 0.5 });
  }
  if (words.length) for (const tool of [...TOOLS, ...APP_TOOLS]) {
    const s = score(tool.title.toLowerCase(), "tools", tool.words);
    if (s) scored.push({ tool, s: s - 0.5 });
  }
  if (words.length) for (const note of state.pages) {
    const project = projectOf(note);
    const s = score(note.title.toLowerCase(), project.name.toLowerCase(), ("note page " + note.body).toLowerCase());
    if (s) scored.push({ note, project, s: s - 0.25 });
  }
  if (words.length) for (const query of state.queries) {
    const project = projectOf(query);
    const s = score(query.title.toLowerCase(), project.name.toLowerCase(), ("sql query " + query.body).toLowerCase());
    if (s) scored.push({ query, project, s: s - 0.25 });
  }
  // What is archived can be found, but comes after the rest.
  const rank = (hit) => hit.s - (hit.project?.archived || hit.item?.archived ? 100 : 0);
  return scored.sort((a, b) => rank(b) - rank(a)).slice(0, 40);
}
function drawHits() {
  const box = $("#results");
  box.replaceChildren(...(hits.length ? hits.map(({ item, note, query, tool, project }, i) => h("div", {
    class: "row" + (item?.env === "prod" ? " is-prod" : ""), role: "option", id: `hit-${i}`, "aria-selected": String(i === selected),
    onclick: (e) => choose(i, e), onmousemove: () => { if (selected !== i) { selected = i; markHit(); } },
  }, item ? icon(item.type) : note ? icon("doc") : query ? icon("query") : tool ? icon("tool") : logo(project) || icon("folder"), h("div", {}, h("b", {}, (item || note || query || tool || project).title || project.name), h("small", { class: "plain" }, item ? [project?.name || "Inbox", whereabouts(item)[0]].filter(Boolean).join(" · ") : note ? `${project.name} · Note` : query ? `${project.name} · SQL query` : tool ? "Tool" : "Project page")),
  (project?.archived || item?.archived) && h("span", { class: "tag" }, "Archived"), item && envTag(item))) : [h("p", {}, "Nothing matches. Try fewer words.")]));
  markHit();
}
function markHit() {
  [...$("#results").children].forEach((el, i) => el.setAttribute("aria-selected", String(i === selected)));
  $("#q").setAttribute("aria-activedescendant", hits.length ? `hit-${selected}` : "");
}
const choose = attempt(async (index, event) => {
  const hit = hits[index];
  if (!hit) return;
  $("#palette").close();
  if (hit.tool) { location.hash = `#/tools/${hit.tool.id}`; return; }
  if (hit.note) { location.hash = `#/n/${hit.note.id}`; return; }
  if (hit.query) { location.hash = `#/q/${hit.query.id}`; return; }
  if (!hit.item) { location.hash = `#/p/${hit.project.id}`; return; }
  if (event.altKey) return itemForm(hit.item);
  const to = destination(hit.item);
  if (event.metaKey || event.ctrlKey || !to) await copy(hit.item.url);
  else if (to.newTab) window.open(to.href, "_blank", "noopener,noreferrer");
  else location.href = to.href;
  countOpen(hit.item);
});
export function openSearch() {
  if ($("#form").open) return;
  $("#q").value = "";
  hits = search(""); selected = 0; drawHits();
  if (!$("#palette").open) $("#palette").showModal();
  $("#q").focus();
}
$("#q").addEventListener("input", () => { hits = search($("#q").value); selected = 0; drawHits(); $("#results").scrollTop = 0; });
$("#q").addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "Enter") { e.preventDefault(); choose(selected, e); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!hits.length) return;
    selected = (selected + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
    markHit();
    $(`#hit-${selected}`).scrollIntoView({ block: "nearest" });
  }
});
$("#palette").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
