// Note pages of a project, written in Markdown.
import { api, attempt, backLink, h, hooks, projectOf, refresh, state, toast } from "./core.js";
import { markdown } from "./markdown.js";

// Unsaved text by route, so it survives a redraw or a look at another page.
const drafts = new Map();
const changed = (d) => d.title !== d.was.title || d.body !== d.was.body;
window.addEventListener("beforeunload", (e) => { if ([...drafts.values()].some(changed)) e.preventDefault(); });

const when = (utc) => new Date(utc.replace(" ", "T") + "Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function notesList(project) {
  const pages = state.pages.filter((n) => n.project_id === project.id);
  const unsaved = (key) => drafts.has(key) && changed(drafts.get(key));
  const key = `new/${project.id}`;
  return h("section", {}, h("div", { class: "side-head" }, h("h2", {}, "Notes"),
    h("button", { class: "quiet", type: "button", onclick: () => { location.hash = `#/new-note/${project.id}`; } }, unsaved(key) ? "Continue draft" : "New page")),
  h("div", { class: "panel" }, pages.length ? pages.map((n) => h("a", { class: "note-link", href: `#/n/${n.id}` }, h("b", {}, n.title),
    h("small", {}, unsaved(`n/${n.id}`) ? "Unsaved changes" : when(n.updated_at))))
    : h("p", { class: "muted hollow" }, "How login works, how to test a payment, what to do when a webhook fails. Keep passwords and keys in your password manager.")));
}

const crumb = (project) => backLink(`#/p/${project.id}`, project.name);

export function notePage(note) {
  const key = `n/${note.id}`;
  const project = projectOf(note);
  if (drafts.has(key)) return editor(key, project, note);
  const edit = () => { drafts.set(key, { title: note.title, body: note.body, was: { title: note.title, body: note.body } }); hooks.render(); };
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
    h("div", { class: "head" }, h("div", {}, crumb(project), h("h1", {}, note.title), h("p", {}, `Updated ${when(note.updated_at)}`)), h("div", { class: "actions" }, h("button", { type: "button", onclick: edit }, "Edit page"))),
    h("article", { class: "prose paper" }, note.body.trim() ? markdown(note.body, toggle) : h("p", { class: "muted" }, "This page is empty.")),
  ];
}

export function newNotePage(project) {
  const key = `new/${project.id}`;
  if (!drafts.has(key)) drafts.set(key, { title: "", body: "", was: { title: "", body: "" } });
  return editor(key, project, null);
}

function editor(key, project, note) {
  const draft = drafts.get(key);
  const preview = h("article", { class: "prose paper", "aria-label": "Preview" });
  const draw = () => preview.replaceChildren(...(draft.body.trim() ? markdown(draft.body) : [h("p", { class: "muted" }, "The preview appears here.")]));
  const title = h("input", { value: draft.title, placeholder: "Page title", "aria-label": "Page title", maxlength: 200, oninput: () => { draft.title = title.value; } });
  const body = h("textarea", { value: draft.body, "aria-label": "Page text", spellcheck: "false", placeholder: "# Heading\n- [ ] checklist item\n**bold**, `code`, [link](https://…)\n\n```\ncode block\n```", oninput: () => { draft.body = body.value; draw(); } });
  const leave = () => { drafts.delete(key); if (note) hooks.render(); else location.hash = `#/p/${project.id}`; };
  const save = attempt(async () => {
    if (!title.value.trim()) { title.focus(); toast("Give the page a title"); return; }
    const data = { title: title.value.trim(), body: body.value };
    const saved = await api(note ? "PATCH" : "POST", note ? `/pages/${note.id}` : "/pages", note ? data : { ...data, project_id: project.id });
    drafts.delete(key);
    if (!note) history.replaceState(null, "", `#/n/${saved.id}`);
    await refresh();
    toast("Page saved");
  });
  const discard = () => { if (!changed(draft) || confirm("Discard your unsaved changes?")) leave(); };
  const remove = attempt(async () => {
    if (!confirm(`Delete “${note.title}”?`)) return;
    await api("DELETE", `/pages/${note.id}`);
    drafts.delete(key);
    location.hash = `#/p/${project.id}`;
    await refresh();
  });
  draw();
  return [
    h("div", { class: "head" }, h("div", {}, crumb(project), h("h1", {}, note ? "Edit page" : "New page")),
      h("div", { class: "actions" }, note && h("button", { class: "danger", type: "button", onclick: remove }, "Delete page"),
        h("button", { type: "button", onclick: discard }, "Cancel"), h("button", { class: "primary", type: "button", title: "⌘S", onclick: save }, "Save page"))),
    h("div", { class: "editor", onkeydown: (e) => { if ((e.metaKey || e.ctrlKey) && e.code === "KeyS") { e.preventDefault(); save(); } } }, h("div", {}, title, body), preview),
  ];
}
