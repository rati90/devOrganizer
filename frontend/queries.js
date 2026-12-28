// Saved SQL of a project: read it, fill in its {{values}}, copy it. The app never runs it.
import { api, attempt, backLink, copy, h, hooks, projectOf, refresh, state, toast } from "./core.js";
import { codeEditor, codeLines } from "./code.js";
import { fillTokens, formatSql, joinTokens, sqlDanger, sqlTokens, valueNames } from "./sql.js";

const drafts = new Map(); // unsaved text by route
const typed = new Map(); // values by query id, kept until the page is reloaded
const changed = (d) => d.title !== d.was.title || d.body !== d.was.body;
window.addEventListener("beforeunload", (e) => { if ([...drafts.values()].some(changed)) e.preventDefault(); });

const crumb = (project) => backLink(`#/p/${project.id}`, project.name);
const DANGER = { changes: "This query changes data. Check which database you are in before you run it.",
  everything: "This query changes or deletes every row: there is no WHERE." };
const warning = (sql) => { const danger = sqlDanger(sql); return danger && h("p", { class: `notice ${danger === "everything" ? "bad" : "warn"}` }, DANGER[danger]); };

export function queriesPanel(project) {
  const list = state.queries.filter((q) => q.project_id === project.id);
  const key = `new/${project.id}`;
  return h("section", {}, h("div", { class: "side-head" }, h("h2", {}, "SQL queries"),
    h("button", { class: "quiet", type: "button", onclick: () => { location.hash = `#/new-query/${project.id}`; } }, drafts.has(key) && changed(drafts.get(key)) ? "Continue draft" : "Add query")),
  h("div", { class: "panel" }, list.length ? list.map((q) => {
    const names = valueNames(q.body);
    return h("a", { class: "note-link", href: `#/q/${q.id}` }, h("b", {}, q.title), h("small", {}, names.length ? `Asks for ${names.join(", ")}` : "Ready to copy"));
  }) : h("p", { class: "muted hollow" }, "Save the SQL you use often, then copy it from here into pgAdmin.")));
}

export function queryPage(query) {
  const key = `q/${query.id}`;
  const project = projectOf(query);
  if (drafts.has(key)) return editor(key, project, query);
  const names = valueNames(query.body);
  if (!typed.has(query.id)) typed.set(query.id, {});
  const values = typed.get(query.id);
  const code = h("div", { class: "code-view", tabindex: 0, "aria-label": "SQL" });
  const draw = () => code.replaceChildren(...codeLines(fillTokens(query.body, values)));
  const copySql = attempt(async () => {
    const empty = names.filter((n) => !values[n]?.trim());
    await copy(joinTokens(fillTokens(query.body, values)), empty.length ? `Copied, but still empty: ${empty.join(", ")}` : "Query copied");
  });
  const edit = () => { drafts.set(key, { title: query.title, body: query.body, was: { title: query.title, body: query.body } }); hooks.render(); };
  draw();
  return [
    h("div", { class: "head" }, h("div", {}, crumb(project), h("h1", {}, query.title)), h("div", { class: "actions" },
      h("button", { type: "button", onclick: edit }, "Edit query"),
      h("button", { class: "primary", type: "button", onclick: copySql }, "Copy SQL"))),
    names.length > 0 && h("form", { class: "sql-values", onsubmit: (e) => { e.preventDefault(); copySql(); } },
      names.map((name, i) => h("label", {}, name, h("input", { class: "mono", value: values[name] || "", "data-focus": i === 0, spellcheck: "false", autocomplete: "off",
        oninput: (e) => { values[name] = e.target.value; draw(); } }))), h("button", { hidden: true })),
    warning(query.body), code,
  ];
}

export function newQueryPage(project) {
  const key = `new/${project.id}`;
  if (!drafts.has(key)) drafts.set(key, { title: "", body: "", was: { title: "", body: "" } });
  return editor(key, project, null);
}

function editor(key, project, query) {
  const draft = drafts.get(key);
  const title = h("input", { value: draft.title, placeholder: "Find order by external ID", maxlength: 200, "data-focus": !query, oninput: () => { draft.title = title.value; } });
  const notes = h("div", {});
  const body = h("textarea", { value: draft.body, "aria-label": "SQL", spellcheck: "false", autocomplete: "off",
    placeholder: "SELECT id, status, created_at\nFROM orders\nWHERE external_id = '{{external_id}}';", oninput: () => { draft.body = body.value; check(); } });
  const check = () => {
    const names = valueNames(draft.body);
    notes.replaceChildren(...[h("p", { class: "muted" }, names.length ? `Asks for: ${names.join(", ")}` : "Write {{external_id}} where the value is different each time. You will be asked for it."), warning(draft.body)].filter(Boolean));
  };
  const format = attempt(async () => {
    if (!body.value.trim()) return;
    const pretty = await formatSql(body.value);
    if (pretty === body.value) { toast("Already formatted"); return; }
    // Typed in like a person would, so ⌘Z brings the old text back.
    body.focus();
    body.select();
    if (!document.execCommand("insertText", false, pretty)) { body.value = pretty; body.dispatchEvent(new Event("input")); }
    body.setSelectionRange(0, 0);
    body.scrollTop = 0;
  });
  const save = attempt(async () => {
    if (!draft.title.trim()) { title.focus(); toast("Give the query a title"); return; }
    if (!draft.body.trim()) { body.focus(); toast("Write or paste the SQL"); return; }
    const data = { title: draft.title.trim(), body: draft.body };
    const saved = await api(query ? "PATCH" : "POST", query ? `/queries/${query.id}` : "/queries", query ? data : { ...data, project_id: project.id });
    drafts.delete(key);
    if (!query) history.replaceState(null, "", `#/q/${saved.id}`);
    await refresh();
    toast("Query saved");
  });
  const cancel = () => {
    if (changed(draft) && !confirm("Discard your unsaved changes?")) return;
    drafts.delete(key);
    if (query) hooks.render(); else location.hash = `#/p/${project.id}`;
  };
  const remove = attempt(async () => {
    if (!confirm(`Delete “${query.title}”?`)) return;
    await api("DELETE", `/queries/${query.id}`);
    drafts.delete(key);
    location.hash = `#/p/${project.id}`;
    await refresh();
  });
  check();
  return [
    h("div", { class: "head" }, h("div", {}, crumb(project), h("h1", {}, query ? "Edit query" : "New query")), h("div", { class: "actions" },
      query && h("button", { class: "danger", type: "button", onclick: remove }, "Delete query"),
      h("button", { type: "button", onclick: format }, "Format SQL"),
      h("button", { type: "button", onclick: cancel }, "Cancel"), h("button", { class: "primary", type: "button", title: "⌘S", onclick: save }, "Save query"))),
    h("div", { class: "sql-editor", onkeydown: (e) => { if ((e.metaKey || e.ctrlKey) && e.code === "KeyS") { e.preventDefault(); save(); } } },
      h("label", {}, "Title", title), codeEditor(body, sqlTokens).box, notes),
  ];
}
