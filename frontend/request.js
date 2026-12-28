// One saved API request: change its values, send it, read the answer.
import { ENVS, api, attempt, backLink, copy, envTag, explain, h, projectOf, refresh, toast } from "./core.js";

// What is on screen, by item id, so a redraw or a visit elsewhere keeps it.
const open = new Map();
const decode = (s) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };

function parse(url) {
  const [address, query = ""] = url.split("#")[0].split(/\?(.*)/s);
  // Untouched parts are sent back exactly as they were written.
  return { address, params: query.split("&").filter(Boolean).map((raw) => {
    const at = raw.indexOf("=");
    return { raw, name: decode(at < 0 ? raw : raw.slice(0, at)), value: at < 0 ? "" : decode(raw.slice(at + 1)) };
  }) };
}
function build({ address, params }) {
  const query = params.filter((p) => p.raw || p.name.trim()).map((p) => p.raw ?? `${encodeURIComponent(p.name.trim())}=${encodeURIComponent(p.value)}`).join("&");
  return address.trim() + (query ? (address.includes("?") ? "&" : "?") + query : "");
}

function table(title, rows, onedit, addLabel, valueHint) {
  const box = h("section", {});
  const draw = (focusLast) => {
    box.replaceChildren(h("div", { class: "side-head" }, h("h2", {}, title),
      h("button", { class: "quiet", type: "button", onclick: () => { rows.push({ name: "", value: "" }); draw(true); } }, addLabel)),
    ...rows.map((r, i) => {
      const input = (key, label, placeholder) => h("input", { value: r[key], "aria-label": `${label} ${i + 1}`, placeholder, spellcheck: "false", autocomplete: "off", oninput: (e) => { r[key] = e.target.value; delete r.raw; onedit(); } });
      return h("div", { class: "kv" }, input("name", "Name", "Name"), input("value", "Value", valueHint),
        h("button", { class: "quiet", type: "button", "aria-label": `Remove ${r.name || "row"}`, onclick: () => { rows.splice(i, 1); onedit(); draw(); } }, "×"));
    }));
    if (focusLast) box.querySelector(".kv:last-child input").focus();
  };
  draw();
  return box;
}

export function paint(text) {
  if (text.length > 200000) return [text];
  const token = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  const out = [];
  let last = 0;
  for (const m of text.matchAll(token)) {
    const cls = m[2] ? "k" : m[1] ? "s" : "n";
    const part = m[1] || m[0];
    out.push(text.slice(last, m.index), h("span", { class: cls }, part));
    last = m.index + part.length;
  }
  return [...out, text.slice(last)];
}
const size = (bytes) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

function answer(result) {
  if (!result) return h("div", { class: "empty" }, "Press Send to see the answer here.");
  if (result.loading) return h("div", { class: "empty" }, "Waiting for the answer…");
  if (result.error) return h("div", { class: "empty warn" }, result.error);
  return h("div", {}, h("div", { class: "side-head" },
    h("p", {}, h("strong", { class: result.status < 400 ? "good" : "bad" }, `${result.status} ${result.reason}`), h("span", { class: "muted" }, `  ${result.ms} ms, ${size(result.size)}`)),
    h("button", { class: "quiet", type: "button", onclick: attempt(() => copy(result.body, "Answer copied")) }, "Copy")),
  result.location && h("p", { class: "warn" }, `It redirects to ${result.location}. That often means you need to log in or add a token.`),
  result.truncated && h("p", { class: "warn" }, "The answer is too large, so only the first part is shown."),
  h("pre", { class: "answer", tabindex: 0 }, result.body ? (result.json ? paint(result.body) : result.body) : "(empty answer)"));
}

export function requestPage(item) {
  if (!open.has(item.id)) open.set(item.id, { title: item.title, ...parse(item.url), headers: item.headers.map((x) => ({ ...x })), result: null });
  const view = open.get(item.id);
  const project = projectOf(item);
  const out = h("div", { class: "result" });
  const showAnswer = () => out.replaceChildren(answer(view.result));
  const headers = () => view.headers.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), value: x.value }));

  const send = attempt(async () => {
    if (view.result?.loading) return;
    view.result = { loading: true };
    showAnswer();
    try { view.result = await api("POST", "/run", { url: build(view), headers: headers() }); }
    catch (err) { view.result = { error: explain(err) }; }
    // The page may have been redrawn while waiting.
    if (out.isConnected) showAnswer();
    else if (location.hash === `#/r/${item.id}`) document.querySelector(".result")?.replaceChildren(answer(view.result));
  });
  const save = (asNew) => attempt(async () => {
    const url = build(view);
    const body = { title: view.title.trim() || item.title, url, headers: headers() };
    const saved = asNew
      ? await api("POST", "/items", { ...body, type: "api", env: item.env, project_id: item.project_id, tags: item.tags, note: item.note })
      : await api("PATCH", `/items/${item.id}`, body);
    if (asNew) { open.set(saved.id, view); open.delete(item.id); location.hash = `#/r/${saved.id}`; }
    await refresh();
    toast(saved.url === url ? "Request saved" : "Saved, but secret values were left out of the address");
  });

  const saved = JSON.stringify([item.title, build(parse(item.url)), item.headers.map((x) => ({ name: x.name, value: x.value }))]);
  const saveButton = h("button", { type: "button", onclick: save(false) }, "Save changes");
  const edited = () => { saveButton.disabled = JSON.stringify([view.title.trim(), build(view), headers()]) === saved; };
  edited();
  const title = h("input", { value: view.title, oninput: (e) => { view.title = e.target.value; edited(); } });
  const address = h("input", { class: "mono", value: view.address, spellcheck: "false", "aria-label": "Address", oninput: (e) => { view.address = e.target.value; edited(); } });
  const hint = h("p", { class: "muted" });
  api("GET", "/secrets").then((names) => {
    hint.textContent = names.length ? `Tokens you can use as a value: ${names.map((n) => "${" + n + "}").join(", ")}`
      : "For a token, add a line like CMS_TOKEN=… to db/data/secrets.env, then write Bearer ${CMS_TOKEN} here.";
  }).catch(() => {});
  showAnswer();
  return [
    h("div", { class: "head" }, h("div", {}, project ? backLink(`#/p/${project.id}`, project.name) : backLink("#/inbox", "Inbox"), h("h1", {}, item.title, " ", envTag(item))),
      h("div", { class: "actions" },
        h("button", { type: "button", onclick: () => window.open(build(view), "_blank", "noopener,noreferrer") }, "Open in browser"),
        h("button", { type: "button", onclick: save(true) }, "Save as new"), saveButton)),
    h("form", { class: "send", onsubmit: (e) => { e.preventDefault(); send(); } }, h("span", { class: "method" }, "GET"), address, h("button", { class: "primary" }, "Send")),
    item.env === "prod" && h("p", { class: "bad notice" }, `This request goes to ${ENVS.prod.toLowerCase()}.`),
    h("form", { class: "request", onsubmit: (e) => { e.preventDefault(); send(); } }, h("div", {},
      h("label", { class: "name" }, "Title", title),
      table("Query parameters", view.params, edited, "Add parameter", "Value"),
      table("Headers", view.headers, edited, "Add header", "Value"), hint,
      h("button", { hidden: true })), out),
  ];
}
