// Note pages of a project, written in Markdown.
import { $, api, attempt, backLink, h, hooks, projectOf, refresh, state, toast } from "./core.js";
import { markdown } from "./markdown.js";

// Unsaved text by route, so it survives a redraw or a look at another page.
const drafts = new Map();
const changed = (d) => d.title !== d.was.title || d.body !== d.was.body;
window.addEventListener("beforeunload", (e) => { if ([...drafts.values()].some(changed)) e.preventDefault(); });

// A page opened from its project shows in a dialog above it. null: no dialog, the page has the whole screen.
let above = null; // { note: id } or { project: id }
const find = (list, id) => list.find((x) => x.id === id);
function drawAbove() {
  const note = above.note && find(state.pages, above.note);
  const project = above.project && find(state.projects, above.project);
  if (!note && !project) { closeNote(); return; }
  $("#note").replaceChildren(...(note ? notePage(note, true) : newNotePage(project, true)));
}
function openAbove(what) {
  const dialog = $("#note");
  above = what;
  drawAbove();
  dialog.showModal();
  dialog.scrollTop = 0;
}
export function closeNote() { if ($("#note").open) $("#note").close(); }
$("#note").addEventListener("close", () => { above = null; $("#note").replaceChildren(); hooks.render(); }); // the list may now say "Unsaved changes"
$("#note").addEventListener("pointerdown", (e) => { if (e.target === e.currentTarget && outside(e)) closeNote(); });
function outside(e) {
  const box = e.currentTarget.getBoundingClientRect();
  return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
}
const redraw = () => { if (above) drawAbove(); else hooks.render(); };

const when = (utc) => new Date(utc.replace(" ", "T") + "Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function notesList(project) {
  const pages = state.pages.filter((n) => n.project_id === project.id);
  const unsaved = (key) => drafts.has(key) && changed(drafts.get(key));
  const key = `new/${project.id}`;
  return h("section", {}, h("div", { class: "side-head" }, h("h2", {}, "Notes"),
    h("button", { class: "quiet", type: "button", onclick: () => openAbove({ project: project.id }) }, unsaved(key) ? "Continue draft" : "New page")),
  h("div", { class: "panel" }, pages.length ? pages.map((n) => h("a", { class: "note-link", href: `#/n/${n.id}`, onclick: (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab or window, as with any link
    e.preventDefault();
    openAbove({ note: n.id });
  } }, h("b", {}, n.title),
    h("small", {}, unsaved(`n/${n.id}`) ? "Unsaved changes" : when(n.updated_at))))
    : h("p", { class: "muted hollow" }, "How login works, how to test a payment, what to do when a webhook fails. Keep passwords and keys in your password manager.")));
}

const crumb = (project, dialog) => !dialog && backLink(`#/p/${project.id}`, project.name);

export function notePage(note, dialog = false) {
  const key = `n/${note.id}`;
  const project = projectOf(note);
  if (drafts.has(key)) return editor(key, project, note, dialog);
  const edit = () => { drafts.set(key, { title: note.title, body: note.body, was: { title: note.title, body: note.body } }); redraw(); };
  // Saved one after another, so quick clicks cannot arrive in the wrong order.
  let queue = Promise.resolve();
  const toggle = (line) => {
    const lines = note.body.split("\n");
    lines[line] = lines[line].replace(/\[([ xX])\]/, (_, mark) => (mark === " " ? "[x]" : "[ ]"));
    note.body = lines.join("\n");
    const body = note.body;
    queue = queue.then(attempt(() => api("PATCH", `/pages/${note.id}`, { body })));
  };
  return [
    h("div", { class: "head" }, h("div", {}, crumb(project, dialog), h("h1", {}, note.title), h("p", {}, `Updated ${when(note.updated_at)}`)), h("div", { class: "actions" },
      dialog && h("a", { class: "button", href: `#/n/${note.id}` }, "Full page"),
      h("button", { type: "button", onclick: edit }, "Edit page"),
      dialog && h("button", { type: "button", autofocus: true, onclick: closeNote }, "Close"))),
    h("article", { class: "prose paper" }, note.body.trim() ? markdown(note.body, toggle) : h("p", { class: "muted" }, "This page is empty.")),
  ];
}

export function newNotePage(project, dialog = false) {
  const key = `new/${project.id}`;
  if (!drafts.has(key)) drafts.set(key, { title: "", body: "", was: { title: "", body: "" } });
  return editor(key, project, null, dialog);
}

function editor(key, project, note, dialog) {
  const draft = drafts.get(key);
  const preview = h("article", { class: "prose paper", "aria-label": "Preview" });
  const draw = () => preview.replaceChildren(...(draft.body.trim() ? markdown(draft.body) : [h("p", { class: "muted" }, "The preview appears here.")]));
  const title = h("input", { value: draft.title, placeholder: "Page title", "aria-label": "Page title", maxlength: 200, oninput: () => { draft.title = title.value; } });
  const body = h("textarea", { value: draft.body, "aria-label": "Page text", spellcheck: "false", placeholder: "# Heading\n- [ ] checklist item\n**bold**, `code`, [link](https://…)\n\n```\ncode block\n```", oninput: () => { draft.body = body.value; draw(); } });
  const leave = () => { drafts.delete(key); if (note) redraw(); else if (dialog) closeNote(); else location.hash = `#/p/${project.id}`; };
  const save = attempt(async () => {
    if (!title.value.trim()) { title.focus(); toast("Give the page a title"); return; }
    const data = { title: title.value.trim(), body: body.value };
    const saved = await api(note ? "PATCH" : "POST", note ? `/pages/${note.id}` : "/pages", note ? data : { ...data, project_id: project.id });
    drafts.delete(key);
    if (!note && dialog && above) above = { note: saved.id };
    else if (!note && !dialog) history.replaceState(null, "", `#/n/${saved.id}`);
    await refresh();
    if (above) drawAbove();
    toast("Page saved");
  });
  const discard = () => { if (!changed(draft) || confirm("Discard your unsaved changes?")) leave(); };
  const remove = attempt(async () => {
    if (!confirm(`Delete “${note.title}”?`)) return;
    await api("DELETE", `/pages/${note.id}`);
    drafts.delete(key);
    if (dialog) closeNote(); else location.hash = `#/p/${project.id}`;
    await refresh();
  });
  draw();
  return [
    h("div", { class: "head" }, h("div", {}, crumb(project, dialog), h("h1", {}, note ? "Edit page" : "New page")),
      h("div", { class: "actions" }, note && h("button", { class: "danger", type: "button", onclick: remove }, "Delete page"),
        h("button", { type: "button", onclick: discard }, "Cancel"), h("button", { class: "primary", type: "button", title: "⌘S", onclick: save }, "Save page"))),
    h("div", { class: "editor", onkeydown: (e) => { if ((e.metaKey || e.ctrlKey) && e.code === "KeyS") { e.preventDefault(); save(); } } }, h("div", {}, title, body), preview),
  ];
}
