// Select mode: change several links at once.
import { activeProjects, itemsIn } from "./items.js";
import { $, ENVS, api, attempt, envTag, h, hooks, refresh, shortUrl, state, toast } from "./core.js";

const picked = new Set();
export const selectMode = { on: false };
export function setSelecting(on) { selectMode.on = on; picked.clear(); }
export const clearPicks = () => picked.clear();

export function syncPicks() {
  for (const panel of document.querySelectorAll(".panel.picks")) {
    const boxes = [...panel.querySelectorAll(".pick input")];
    for (const box of boxes) box.checked = picked.has(Number(box.value));
    const on = boxes.filter((b) => b.checked).length;
    const all = panel.querySelector(".pick-all");
    all.checked = on === boxes.length;
    all.indeterminate = on > 0 && on < boxes.length;
  }
  const bar = $("#bulk");
  bar.querySelector("strong").textContent = picked.size ? `${picked.size} selected` : "Select links to change them";
  for (const el of bar.querySelectorAll("select, input, button.apply")) el.disabled = !picked.size;
}
function pickCard(name, items) {
  const set = (list, on) => { for (const i of list) if (on) picked.add(i.id); else picked.delete(i.id); syncPicks(); };
  return h("div", { class: "panel picks" },
    h("label", { class: "card-head" }, h("h3", {}, h("input", { type: "checkbox", class: "pick-all", onchange: (e) => set(items, e.target.checked) }), name)),
    items.map((item) => h("label", { class: "row pick" + (item.env === "prod" ? " is-prod" : "") },
      h("input", { type: "checkbox", value: item.id, onchange: (e) => set([item], e.target.checked) }),
      h("div", { class: "label" }, h("b", {}, item.title), h("small", {}, shortUrl(item.url))), envTag(item))));
}
const applyPicks = attempt(async (what, change) => {
  const before = state.items.filter((i) => picked.has(i.id));
  // Only links that really change, with their old values for Undo.
  const pairs = before.map((i) => [i, change(i)]).filter(([i, c]) => Object.keys(c).some((k) => JSON.stringify(i[k]) !== JSON.stringify(c[k])));
  if (!pairs.length) { toast("They already have that"); return; }
  const undo = pairs.map(([i, c]) => ({ id: i.id, ...Object.fromEntries(Object.keys(c).map((k) => [k, i[k]])) }));
  await api("PATCH", "/items", pairs.map(([i, c]) => ({ id: i.id, ...c })));
  picked.clear();
  await refresh();
  toast(`${pairs.length} ${pairs.length === 1 ? "link" : "links"}: ${what}`, attempt(async () => { await api("PATCH", "/items", undo); await refresh(); }));
});
function bulkBar() {
  const menu = (label, options, onpick) => {
    const el = h("select", { "aria-label": label, onchange: () => onpick(el.value) }, h("option", { value: "-", selected: true }, label), options.map(([v, name]) => h("option", { value: v }, name)));
    return el;
  };
  const tag = h("input", { placeholder: "Add tag", "aria-label": "Add tag" });
  return h("form", { id: "bulk", onsubmit: (e) => {
    e.preventDefault();
    const name = tag.value.replaceAll(",", " ").trim().replace(/^#/, "");
    if (name && picked.size) applyPicks(`tagged #${name}`, (i) => ({ tags: [...new Set([...i.tags, name])] }));
  } },
  h("strong", {}),
  menu("Set environment", Object.entries(ENVS), (env) => applyPicks(ENVS[env].toLowerCase(), () => ({ env }))),
  menu("Move to project", [["", "Inbox"], ...activeProjects().map((p) => [p.id, p.name])], (id) => {
    const project = state.projects.find((p) => p.id === Number(id));
    applyPicks(`moved to ${project?.name || "Inbox"}`, () => ({ project_id: project?.id ?? null }));
  }),
  tag, h("button", { class: "apply" }, "Tag"),
  h("button", { class: "apply", type: "button", onclick: () => applyPicks("archived", () => ({ archived: true })) }, "Archive"),
  h("button", { class: "primary", type: "button", onclick: () => { setSelecting(false); hooks.render(); } }, "Done"));
}


export function selectPage(filters, match) {
  const cards = [...activeProjects().map((p) => [p.name, p.id]), ["Inbox", null]]
    .map(([name, id]) => [name, itemsIn(id).filter(match)]).filter(([, items]) => items.length);
  return [h("div", { class: "head board-head" }, h("h1", {}, "Select links"), filters),
    h("div", { class: "board" }, cards.map(([name, items]) => pickCard(name, items))), bulkBar()];
}
