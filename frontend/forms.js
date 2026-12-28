// The dialogs that add or change a link, a project or a list of links.
import { $, ENVS, TYPE_ONE, api, attempt, explain, h, logo, projectOf, refresh, shortUrl, state, toast } from "./core.js";
import { activeProjects, areas, remoteOf } from "./items.js";

const field = (label, input) => h("label", {}, label, input);
const select = (options, value) => {
  const el = h("select", {}, Object.entries(options).map(([v, name]) => h("option", { value: v }, name)));
  el.value = value;
  return el;
};
export function showForm(title, body, submitLabel, onsubmit, remove) {
  const dialog = $("#form");
  const problem = h("p", { class: "bad", role: "alert" });
  let busy = false;
  // One action at a time: a double click must not save twice.
  const run = async (action) => {
    if (busy) return;
    busy = true;
    problem.textContent = "";
    submit.disabled = true;
    try { await action(); dialog.close(); await refresh(); }
    catch (err) { if (dialog.open) problem.textContent = explain(err); else toast(explain(err)); }
    finally { busy = false; submit.disabled = false; }
  };
  const submit = h("button", { class: "primary" }, submitLabel);
  dialog.replaceChildren(h("form", { onsubmit: (e) => { e.preventDefault(); run(onsubmit); } },
    h("h2", { id: "form-title" }, title), body,
    h("div", { class: "buttons" }, problem,
      remove && h("button", { class: "danger", type: "button", onclick: () => { if (confirm(remove.ask)) run(remove.run); } }, remove.label),
      h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit)));
  if (!dialog.open) dialog.showModal();
}

// Enter in the folder filter opens the first match instead of sending the whole form.
function filterEnter(picker) {
  picker.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.target.tagName !== "INPUT") return;
    e.preventDefault();
    picker.querySelector(".picker-row .open")?.click();
  });
}

export function itemForm(item = {}) {
  const url = h("input", { required: true, value: (item.id ? remoteOf(item) : item.url) || "", placeholder: item.type === "chat" ? "@channel or https://t.me/…" : "https://… or host:port", spellcheck: "false" });
  const title = h("input", { value: item.title || "" });
  const project = h("input", { list: "project-names", value: projectOf(item)?.name || "", placeholder: "Leave empty for Inbox" });
  const type = select(TYPE_ONE, item.type || "service");
  const env = select(ENVS, item.env || "");
  const tags = h("input", { value: (item.tags || []).join(", "), placeholder: "payments, webhook" });
  const note = h("textarea", { rows: 2, value: item.note || "" });
  const hint = h("p", { class: "hint" });
  const isNew = h("p", { class: "hint" });
  const showNew = () => {
    const name = project.value.trim();
    const known = state.projects.find((p) => p.name.toLowerCase() === name.toLowerCase());
    isNew.textContent = !name ? "" : !known ? `“${name}” is a new project. It will be created.` : known.archived ? `“${known.name}” is in the Archive, so this link will not be on the board.` : "";
  };
  project.addEventListener("input", showNew);
  const path = h("input", { value: item.path || "", placeholder: "/Users/you/PycharmProjects/supplier-api", spellcheck: "false" });
  const gitHint = h("p", { class: "muted git-hint", role: "status" });
  const picker = h("div", { class: "picker", hidden: true });
  const browse = attempt(async (at) => {
    const here = await api("GET", `/folders?path=${encodeURIComponent(at)}`);
    const filter = h("input", { placeholder: "Filter", "aria-label": "Filter folders", oninput: () => show() });
    const list = h("div", { class: "picker-list" });
    const pick = async (f) => {
      path.value = f.path;
      path.dispatchEvent(new Event("input"));
      await readGit();
      picker.hidden = true;
      choose.focus();
    };
    const show = () => {
      const wanted = here.folders.filter((f) => f.name.toLowerCase().includes(filter.value.trim().toLowerCase()));
      list.replaceChildren(...(wanted.length ? wanted.map((f) => h("div", { class: "picker-row" },
        h("button", { class: "quiet open", type: "button", title: `Look inside ${f.name}`, onclick: () => browse(f.path) }, f.name, f.git && h("span", { class: "tag" }, "Git")),
        here.path && h("button", { type: "button", "aria-label": `Choose ${f.name}`, onclick: () => pick(f) }, "Choose")))
        : [h("p", { class: "muted" }, here.path || filter.value ? "No folders here." : "No code folders are shared with the app. Add them in compose.yaml.")]));
    };
    picker.replaceChildren(h("div", { class: "picker-head" },
      here.parent !== null && h("button", { type: "button", onclick: () => browse(here.parent) }, "← Up"),
      h("span", { class: "mono", title: here.path }, here.path ? here.path.split("/").slice(-2).join("/") : "Your code folders"),
      here.path && h("button", { type: "button", onclick: () => pick(here) }, "Choose this one")) , filter, list);
    show();
    picker.hidden = false;
    filter.focus();
  });
  filterEnter(picker);
  // Start next to the folder already chosen, or where code was last added from.
  const startAt = () => cleanPath().split("/").slice(0, -1).join("/") || state.items.findLast((i) => i.path)?.path.split("/").slice(0, -1).join("/") || "";
  const choose = h("button", { type: "button", onclick: async () => {
    if (!picker.hidden) { picker.hidden = true; return; }
    const at = startAt();
    const known = at && await api("GET", `/folders?path=${encodeURIComponent(at)}`).then(() => true, () => false);
    browse(known ? at : "");
  } }, "Choose folder");
  const folder = h("div", { class: "folder" }, h("label", {}, "Folder on this Mac", path), choose, picker, gitHint);
  const address = field("Address", url);
  // Pasted from Finder, a terminal ("My\\ Code") or in quotes: all become a plain path.
  const cleanPath = () => {
    let p = path.value.trim().replace(/^(["'])(.*)\1$/, "$2");
    if (p.startsWith("file://")) p = decodeURIComponent(p.slice(7));
    return p.replace(/\\(.)/g, "$1").replace(/(.)\/+$/, "$1");
  };
  // Take the Git address from the folder itself. What the person wrote is never replaced without asking.
  let filled = "", asked = 0;
  const readGit = async () => {
    const at = cleanPath(), mine = ++asked;
    const say = (text, ...more) => { if (mine === asked) gitHint.replaceChildren(text, ...more); };
    if (!at.startsWith("/")) { say(""); return; }
    let repo;
    try { ({ repo } = await api("GET", `/folders?path=${encodeURIComponent(at)}`)); }
    catch { say("The app cannot look into this folder, so write the Git address yourself. The folders it may read are listed in compose.yaml."); return; }
    if (mine !== asked) return;
    const use = (text) => { url.value = filled = text; url.dispatchEvent(new Event("input")); };
    const written = url.value.trim();
    if (written === filled && written !== repo.remote) use(repo.remote);
    const place = repo.where ? ` in the folder “${repo.where}”` : "";
    if (repo.remote && url.value.trim() !== repo.remote) say(`This folder's Git address is ${repo.remote} `, h("button", { class: "quiet", type: "button", onclick: () => { use(repo.remote); readGit(); } }, "Use it"));
    else if (repo.remote) say(`Git address found${place}.`);
    else if (repo.several.length) say(`There are several repositories inside: ${repo.several.join(", ")}. Choose one of them.`);
    else say(repo.found ? "This Git repository has no remote address yet." : "There is no Git repository in this folder.");
  };
  let typing;
  path.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(readGit, 400); });
  const showFields = () => {
    const code = type.value === "repo";
    folder.hidden = !code;
    url.required = !(code && path.value.trim());
    address.firstChild.textContent = code ? "Git repository" : "Address";
    if (code) url.placeholder = "git@gitlab.example.com:team/project.git or https://…";
  };
  type.addEventListener("input", showFields);
  path.addEventListener("input", () => {
    showFields();
    if (!url.value.trim() && !touched.has(title)) title.value = cleanPath().split("/").pop();
  });
  // Fields the person has set themselves are never overwritten by a guess.
  const touched = new Set();
  if (item.title) touched.add(title);
  if (item.project_id) touched.add(project);
  if (item.type) touched.add(type);
  for (const el of [title, project, type, env]) el.addEventListener("input", () => touched.add(el));

  let latest = 0;
  const suggest = attempt(async () => {
    const mine = ++latest;
    if (!url.value.trim()) return;
    const g = await api("POST", "/guess", { url: url.value });
    if (mine !== latest) return;
    if (!touched.has(title)) title.value = g.title;
    if (!touched.has(type)) { type.value = g.type; showFields(); }
    if (!touched.has(env)) env.value = g.env;
    if (!touched.has(project)) { project.value = state.projects.find((p) => p.id === g.project_id)?.name || ""; showNew(); }
    const lines = [];
    if (g.existing) lines.push(`Already saved as “${g.existing.title}”${state.items.some((i) => i.id === g.existing.id && i.archived) ? ", in the Archive" : ""}.`);
    if (g.removed.length) lines.push(`Will be removed from the address before saving: ${g.removed.join(", ")}.`);
    hint.textContent = lines.join(" ");
    hint.className = "hint warn";
  });
  if (!item.id) { url.addEventListener("input", suggest); suggest(); }
  if (item.path) readGit(); // saved earlier, perhaps without its Git address
  showFields();

  showForm(item.id ? "Edit link" : item.type === "chat" ? "Add chat" : item.type === "repo" ? "Add code" : "Add link", [
    folder, address, hint, field("Title", title), field("Project", project), isNew,
    h("datalist", { id: "project-names" }, activeProjects().map((p) => h("option", { value: p.name }))),
    h("div", { class: "pair" }, field("Type", type), field("Environment", env)),
    h("details", { open: Boolean(item.tags?.length || item.note) }, h("summary", {}, "Tags and note"), field("Tags", tags), field("Note", note)),
    !item.id && h("p", { class: "hint" }, "Have many? ", h("button", { class: "quiet", type: "button", onclick: () => importForm(item.project_id) }, "Import a list")),
  ].filter(Boolean), item.id ? "Save link" : item.type === "chat" ? "Add chat" : item.type === "repo" ? "Add code" : "Add link", async () => {
    const place = type.value === "repo" ? cleanPath() : "";
    if (place && !place.startsWith("/")) throw new Error("Write the full folder path, starting with /");
    const name = project.value.trim();
    let target = state.projects.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (name && !target) target = await api("POST", "/projects", { name });
    const body = {
      url: url.value.trim() || place, path: place, title: title.value.trim() || shortUrl(url.value.trim() || place), project_id: target?.id ?? null,
      type: type.value, env: env.value, tags: tags.value.split(","), note: note.value.trim(),
    };
    await api(item.id ? "PATCH" : "POST", item.id ? `/items/${item.id}` : "/items", body);
    toast(target ? `Saved to ${target.name}` : "Saved to Inbox");
    if (target && (!item.id || target.id !== item.project_id)) autoLogos([target.id]);
  }, item.id && { label: "Delete link", ask: `Delete “${item.title}”?`, run: () => api("DELETE", `/items/${item.id}`) });
}

// After something is added: look for logos quietly, one project at a time.
async function autoLogos(ids, site = "") {
  for (const id of ids) {
    if (state.logos[id] !== undefined) continue;
    try {
      const { source } = await api("POST", `/projects/${id}/logo/find`, { site, auto: true });
      if (source) await refresh();
    } catch { /* no logo there: the project simply keeps its letters */ }
  }
}

// Acts at once, apart from the form's Save button.
function logoField(project) {
  const box = h("div", { class: "logo-field" });
  const site = h("input", { placeholder: "Website, or leave empty to use this project's links", "aria-label": "Website to take the logo from", spellcheck: "false" });
  const file = h("input", { type: "file", accept: "image/*,.ico,.svg", hidden: true, onchange: attempt(async () => {
    const picture = file.files[0];
    file.value = "";
    if (!picture) return;
    if (picture.size > 500000) throw new Error("Use a picture smaller than 500 KB");
    const url = await new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = fail; r.readAsDataURL(picture); });
    await api("PUT", `/projects/${project.id}/logo`, { data: url.split(",")[1] || "" });
    await refresh(); draw();
  }) });
  const find = async () => {
    const button = box.querySelector("button");
    button.disabled = true;
    button.textContent = "Looking…";
    try {
      const { source } = await api("POST", `/projects/${project.id}/logo/find`, { site: site.value });
      await refresh();
      toast(`Logo found on ${shortUrl(source).split("/")[0]}`);
    } finally { draw(); }
  };
  const draw = () => box.replaceChildren(...[h("b", {}, "Logo"), site, h("div", { class: "actions" }, logo(project),
    h("button", { type: "button", onclick: attempt(find) }, "Find on website"),
    h("button", { type: "button", onclick: () => file.click() }, "Upload picture"), file,
    logo(project) && h("button", { type: "button", onclick: attempt(async () => { await api("DELETE", `/projects/${project.id}/logo`); await refresh(); draw(); }) }, "Remove"))]);
  site.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); attempt(find)(); } });
  draw();
  return box;
}

export function projectForm(project) {
  const name = h("input", { required: true, value: project?.name || "" });
  const area = h("input", { list: "area-names", value: project?.area || "", placeholder: "Suppliers, Infrastructure…" });
  const description = h("input", { value: project?.description || "" });
  const website = h("input", { placeholder: "example.com", spellcheck: "false" });
  const steps = h("input", { type: "checkbox" });
  let chosen = false;
  steps.addEventListener("change", () => { chosen = true; });
  area.addEventListener("input", () => { if (!chosen) steps.checked = area.value.trim().toLowerCase() === "suppliers"; });
  showForm(project ? "Edit project" : "New project", [
    field("Name", name), field("Group", area), h("datalist", { id: "area-names" }, [...areas().keys()].map((a) => h("option", { value: a }))),
    field("Description", description), project ? logoField(project) : field("Website (optional): saved as a link, and its logo is used", website),
    !project && h("label", { class: "check" }, steps, `Start with the checklist (${state.template.length} steps)`),
  ].filter(Boolean), project ? "Save project" : "Create project", async () => {
    const body = { name: name.value.trim(), area: area.value.trim(), description: description.value.trim(),
      ...(!project && steps.checked ? { status: "planned", checklist: state.template.map((title) => ({ title, done: false })) } : {}) };
    const saved = await api(project ? "PATCH" : "POST", project ? `/projects/${project.id}` : "/projects", body);
    if (project) return;
    const site = website.value.trim();
    if (site) {
      const url = site.includes("://") ? site : `https://${site}`;
      await api("POST", "/items", { url, title: "Website", project_id: saved.id });
      autoLogos([saved.id], url);
    }
    await refresh();
    location.hash = `#/p/${saved.id}`;
  }, project && {
    label: "Delete project", ask: `Delete “${project.name}”? Its links move to the Inbox. Its chats move too. Its ${state.pages.filter((n) => n.project_id === project.id).length} notes and ${state.queries.filter((q) => q.project_id === project.id).length} SQL queries are deleted.`,
    run: async () => { await api("DELETE", `/projects/${project.id}`); location.hash = "#/"; },
  });
}

export function importForm(projectId) {
  const text = h("textarea", { rows: 9, required: true, placeholder: "One link per line", spellcheck: "false" });
  const file = h("input", { type: "file", accept: ".html,.htm,.txt", onchange: async () => { if (file.files[0]) text.value = await file.files[0].text(); } });
  const project = select({ "": "Inbox", ...Object.fromEntries(activeProjects().map((p) => [p.id, p.name])) }, projectId || "");
  showForm("Import bookmarks", [
    field("Bookmark file exported from the browser", file), field("Or paste links", text),
    field("Put links without a folder in", project),
    h("p", { class: "hint" }, "Bookmark folders become projects. Links you already have are skipped."),
  ], "Import", async () => {
    const r = await api("POST", "/import", { text: text.value, project_id: project.value ? Number(project.value) : null });
    const known = new Set(state.projects.map((p) => p.id));
    await refresh();
    autoLogos(state.projects.filter((p) => !known.has(p.id)).map((p) => p.id));
    toast(`${r.added} added, ${r.skipped} already saved`);
  });
}

