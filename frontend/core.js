export const TYPES = {
  service: "Apps and panels", api: "API requests", database: "Databases", server: "Servers",
  workflow: "Workflows", repo: "Code", doc: "Documentation", design: "Design and boards", task: "Tasks", chat: "Chats",
};
export const TYPE_ONE = {
  service: "App or panel", api: "API request", database: "Database", server: "Server",
  workflow: "Workflow", repo: "Code or repository", doc: "Documentation", design: "Design or board", task: "Task", chat: "Chat or channel",
};
export const ENVS = { "": "Not set", prod: "Production", staging: "Staging", test: "Test", local: "Local" };
export const ENV_SHORT = { prod: "PROD", staging: "staging", test: "test", local: "local" };
// Extra words that find an item, beyond what is written on it.
export const WORDS = {
  service: "app panel admin", api: "api request", database: "db database", server: "server host ssh",
  workflow: "workflow automation", repo: "repo repository code git pycharm", doc: "docs documentation wiki", design: "design board", task: "task ticket jira", chat: "chat channel telegram tg",
  prod: "prod production", staging: "stg stage staging", test: "test sandbox demo", local: "local localhost",
};
export const ICONS = {
  service: "M2 3h12v10H2zM2 6h12", api: "M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4",
  database: "M3 4c0-2.5 10-2.5 10 0v8c0 2.5-10 2.5-10 0zM3 4c0 2.5 10 2.5 10 0M3 8c0 2.5 10 2.5 10 0",
  server: "M2 3h12v4H2zM2 9h12v4H2zM4.5 5h1M4.5 11h1", workflow: "M2 6h4v4H2zM10 2h4v4h-4zM10 10h4v4h-4zM6 8h2M10 4H8v8h2",
  repo: "M5 5v6M5 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M5 14a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M11 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M11 7c0 2-6 1-6 4",
  doc: "M4 2h5l3 3v9H4zM6 8h4M6 11h4", design: "M2 14l1-4 8-8 3 3-8 8zM9 4l3 3", task: "M2.5 2.5h11v11h-11zM5 8l2 2 4-4", chat: "M2 3h12v8H7l-3 3v-3H2z", query: "M3 4c0-2.5 10-2.5 10 0v8c0 2.5-10 2.5-10 0zM3 4c0 2.5 10 2.5 10 0M6 9.5h4M6 12h2", archive: "M2 3h12v3H2zM3 6v7h10V6M6.5 9h3", folder: "M2 4h4l1.5 2H14v7H2z", tool: "M3 4l3.5 4L3 12M8 12h5",
  inbox: "M4 3h8l2 6v4H2V9zM2 9h3.5l1 2h3l1-2H14",
};

export const state = { projects: [], items: [], pages: [], queries: [], logos: {}, template: [] };
export const $ = (sel) => document.querySelector(sel);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch("/api" + path, {
      method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body),
    });
  } catch { throw new Error("The server is not running"); }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => { throw new Error("The server had a problem. See: docker compose logs"); });
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Some fields are not valid");
  return data;
}

let toastTimer;
export function toast(text, undo) {
  // Hidden and shown again, so it is always above an open dialog.
  const el = $("#toast");
  el.hidePopover();
  el.showPopover();
  el.replaceChildren(text, ...(undo ? [h("button", { type: "button", onclick: () => { el.hidePopover(); undo(); } }, "Undo")] : []));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.hidePopover(), undo ? 7000 : 3000);
}
// What to tell the person. A TypeError and the like is a mistake in this code, so it also goes to the console.
export function explain(err) {
  if (err.constructor === Error || err instanceof DOMException) return err.message;
  console.error(err);
  return "Something went wrong here. Reload the page and try again";
}
export const attempt = (fn) => async (...args) => {
  try { await fn(...args); } catch (err) { toast(explain(err)); }
};

// app.js puts its render() here, so the other files can redraw without importing it.
export const hooks = { render() {} };
export async function refresh() { Object.assign(state, await api("GET", "/state")); hooks.render(); }

export const isWeb = (url) => /^https?:\/\//i.test(url);
export const projectOf = (item) => state.projects.find((p) => p.id === item.project_id);
export function shortUrl(url) {
  try {
    const u = new URL(url);
    return isWeb(url) ? u.host + (u.pathname === "/" ? "" : decodeURI(u.pathname)) : url;
  } catch { return url; }
}
export const logo = (project) => state.logos[project?.id] !== undefined
  && h("img", { class: "logo", alt: "", src: `/api/projects/${project.id}/logo?v=${state.logos[project.id]}`, draggable: "false" });
// git@host:group/project.git and the like → the page of that repository
export function remotePage(url) {
  const scp = url.match(/^[\w.-]+@([\w.-]+):(?!\d+(?:\/|$))(.+)$/);
  const ssh = url.match(/^(?:ssh|git):\/\/(?:[^@/]+@)?([^:/]+)(?::\d+)?\/(.+)$/);
  const [, host, path] = scp || ssh || [];
  // Some GitLab servers clone from git.gitlab.… while their pages are on gitlab.…
  if (host) return `https://${host.replace(/^git\.(?=gitlab\.)/, "")}/${path.replace(/\.git\/?$/, "")}`;
  return isWeb(url) ? url.replace(/^(https?:\/\/)git\.(?=gitlab\.)/, "$1").replace(/\.git\/?$/, "") : null;
}
export const backLink = (href, name) => h("a", { class: "back", href }, h("span", { "aria-hidden": "true" }, "←"), `Back to ${name}`);
export const pycharmLink = (path) => `pycharm://open?file=${encodeURIComponent(path)}`;
export async function copy(text, message = "Address copied") { await navigator.clipboard.writeText(text); toast(message); }
export function countOpen(item) {
  item.open_count++;
  item.last_opened = new Date().toISOString().slice(0, 19).replace("T", " ");
  api("POST", `/items/${item.id}/open`).catch(() => {});
}
export const envTag = (item) => item.env && h("span", { class: `env ${item.env}` }, ENV_SHORT[item.env]);

