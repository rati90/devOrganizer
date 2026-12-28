// The Tools tab. What is typed here stays in this browser tab: nothing is sent or stored.
import { codeEditor, codeLines } from "./code.js";
import { attempt, copy, h, toast } from "./core.js";
import { paint } from "./request.js";
import { DATABASES, chosen, formatSql, sqlTokens } from "./sql.js";
import { csvCell, decodeText, guessSeparator, openWorkbook, parseCsv, rowsToJson } from "./table.js";
import { compareJson, decodeJwt, generatePassword, htmlTokens, parseJson, printJson, readTime, relative, unwrapJson } from "./toolkit.js";

const field = (label, input) => h("label", { class: "tool-field" }, label, input);
const area = (label, rows, placeholder, oninput) => h("textarea", { "aria-label": label, rows, placeholder, spellcheck: "false", autocomplete: "off", oninput });
const copyButton = (text, name = "Copy") => h("button", { class: "quiet", type: "button", onclick: attempt(() => copy(text(), "Copied")) }, name);
const later = (fn) => { let timer; return () => { clearTimeout(timer); timer = setTimeout(fn, 150); }; };
const problem = (err) => (err instanceof RangeError ? "This JSON is nested too deeply." : err.message);

function jsonTool() {
  const out = h("div", {});
  const mode = h("select", { "aria-label": "Format", onchange: () => draw() }, h("option", { value: "2" }, "2 spaces"), h("option", { value: "4" }, "4 spaces"), h("option", { value: "0" }, "Compact"));
  const sort = h("input", { type: "checkbox", onchange: () => draw() });
  const input = area("JSON", 22, "Paste JSON here", later(() => draw()));
  const draw = () => {
    if (!input.value.trim()) { out.replaceChildren(h("p", { class: "muted" }, "The result appears here.")); return; }
    try {
      const { root, repeated } = parseJson(input.value);
      const inside = unwrapJson(root);
      const text = printJson(inside || root, { indent: Number(mode.value), sort: sort.checked });
      out.replaceChildren(...[h("div", { class: "side-head" }, h("p", { class: "good" }, inside ? "Valid. The JSON was inside a text value, so it was unpacked." : "Valid JSON"), copyButton(() => text)),
        repeated !== null && h("p", { class: "warn" }, `The key “${repeated}” appears more than once in the same object. Most programs keep only the last one.`),
        h("pre", { class: "answer", tabindex: 0 }, paint(text))].filter(Boolean));
    } catch (err) {
      out.replaceChildren(h("p", { class: "bad" }, problem(err)), err.at === undefined ? "" : h("button", { type: "button", onclick: () => { input.focus(); input.setSelectionRange(err.at, Math.min(input.value.length, err.at + 1)); } }, "Show me where"));
    }
  };
  draw();
  return [h("div", { class: "tool-options" }, mode, h("label", { class: "check" }, sort, "Sort keys")), h("div", { class: "halves" }, input, out)];
}

function compareTool() {
  const out = h("div", { class: "tool-result" });
  const left = area("First JSON", 12, "First JSON, for example the old payload", later(() => draw()));
  const right = area("Second JSON", 12, "Second JSON, for example the new payload", later(() => draw()));
  const short = (node) => { const s = printJson(node, { indent: 0 }); return s.length > 300 ? s.slice(0, 300) + "…" : s; };
  const draw = () => {
    if (!left.value.trim() || !right.value.trim()) { out.replaceChildren(h("p", { class: "muted" }, "Paste both to see the differences. The order of keys does not matter; the order of lists does.")); return; }
    const parsed = [];
    for (const [name, box] of [["First", left], ["Second", right]]) {
      try { parsed.push(parseJson(box.value).root); } catch (err) { out.replaceChildren(h("p", { class: "bad" }, `${name} JSON: ${problem(err)}`)); return; }
    }
    const found = compareJson(...parsed);
    if (!found.length) { out.replaceChildren(h("p", { class: "good" }, "They hold the same data.")); return; }
    out.replaceChildren(h("p", {}, h("strong", {}, `${found.length} ${found.length === 1 ? "difference" : "differences"}`), found.length > 500 ? ", showing the first 500" : ""),
      h("div", { class: "table" }, h("table", { class: "diff" }, h("thead", {}, h("tr", {}, ["Where", "First", "Second"].map((t) => h("th", {}, t)))),
        h("tbody", {}, found.slice(0, 500).map((d) => h("tr", {}, h("td", {}, d.path),
          h("td", { class: d.from ? "old" : "muted" }, d.from ? short(d.from) : "not there"), h("td", { class: d.to ? "new" : "muted" }, d.to ? short(d.to) : "not there")))))));
  };
  draw();
  return [h("div", { class: "halves" }, left, right), out];
}

const dateLine = (ms) => `${new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })} (${relative(ms)})`;

function jwtTool() {
  const out = h("div", { class: "tool-result" });
  const input = area("Token", 5, "eyJhbGciOi… (with or without “Bearer”)", () => draw());
  const block = (name, node) => { const text = printJson(node); return h("section", {}, h("div", { class: "side-head" }, h("h2", {}, name), copyButton(() => text)), h("pre", { class: "answer" }, paint(text))); };
  const draw = () => {
    if (!input.value.trim()) { out.replaceChildren(); return; }
    try {
      const { header, payload, times } = decodeJwt(input.value);
      const now = Date.now();
      const verdict = times.exp !== undefined && times.exp <= now ? ["bad", "Expired"] : times.nbf > now ? ["warn", "Not valid yet"] : times.exp !== undefined ? ["good", "Not expired"] : ["warn", "This token has no expiry date"];
      const names = { exp: "Expires", iat: "Issued", nbf: "Valid from", auth_time: "Logged in" };
      out.replaceChildren(h("p", {}, h("strong", { class: verdict[0] }, verdict[1]), h("span", { class: "muted" }, "  The signature is not checked, so this does not prove the token is genuine.")),
        h("dl", { class: "facts" }, Object.entries(names).filter(([k]) => times[k] !== undefined).flatMap(([k, name]) => [h("dt", {}, name), h("dd", {}, dateLine(times[k]))])),
        block("Payload", payload), block("Header", header));
    } catch (err) { out.replaceChildren(h("p", { class: "bad" }, err.message)); }
  };
  return [input, out];
}

// Text as a person would read it, with line breaks where the page has blocks.
function readableText(doc) {
  const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TR|UL)$/;
  let out = "";
  const walk = (node) => {
    if (node.nodeType === 3) { out += node.parentElement?.closest("pre") ? node.data : node.data.replace(/\s+/g, " "); return; }
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|HEAD|SVG)$/i.test(node.tagName)) return;
    if (node.tagName === "BR") { out += "\n"; return; }
    if (node.tagName === "IMG") { if (node.alt) out += `[${node.alt}]`; return; }
    const block = BLOCK.test(node.tagName);
    if (block) out += "\n";
    if (node.tagName === "LI") out += "• ";
    node.childNodes.forEach(walk);
    if (/^T[DH]$/.test(node.tagName)) out += "\t";
    if (block) out += "\n";
  };
  if (doc.body) walk(doc.body);
  return out.replace(/•\s+/g, "• ").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function sqlTool() {
  const out = h("div", { class: "tool-result" });
  const input = area("SQL", 22, "Paste SQL here, for example a long line from a log", later(() => draw()));
  const code = codeEditor(input, sqlTokens);
  const choice = (key, options, fallback) => {
    const el = h("select", { onchange: () => { localStorage.setItem(`sql-${key}`, el.value); draw(); } }, Object.entries(options).map(([v, name]) => h("option", { value: v }, name)));
    el.value = chosen(key, fallback);
    return el;
  };
  const database = choice("language", DATABASES, "postgresql");
  const letters = choice("case", { upper: "SELECT", lower: "select", preserve: "As written" }, "upper");
  let run = 0;
  const draw = async () => {
    const mine = ++run;
    if (!input.value.trim()) { out.replaceChildren(h("p", { class: "muted" }, "The formatted query appears here.")); return; }
    try {
      const pretty = await formatSql(input.value);
      if (mine !== run) return;
      out.replaceChildren(h("div", { class: "side-head" }, h("p", { class: "good" }, "Formatted"), copyButton(() => pretty)),
        h("div", { class: "code-view", tabindex: 0, "aria-label": "Formatted SQL" }, codeLines(sqlTokens(pretty))));
    } catch (err) { if (mine === run) out.replaceChildren(h("p", { class: "bad" }, err.message)); }
  };
  draw();
  return [h("div", { class: "tool-options" }, field("Database", database), field("Keywords", letters)), h("div", { class: "halves" }, code.box, out)];
}

function htmlTool() {
  const out = h("div", { class: "tool-result" });
  const input = area("HTML", 22, "Paste HTML here, for example an email template", later(() => draw()));
  const code = codeEditor(input, htmlTokens);
  const view = h("select", { onchange: () => draw() }, [["page", "Page"], ["phone", "Page on a phone"], ["text", "Text only"]].map(([v, n]) => h("option", { value: v }, n)));
  const online = h("input", { type: "checkbox", onchange: () => draw() });
  const file = h("input", { type: "file", accept: ".html,.htm,.txt,text/html", hidden: true, onchange: attempt(async () => {
    const picked = file.files[0];
    file.value = "";
    if (picked) { input.value = await picked.text(); input.scrollTop = 0; code.repaint(); draw(); }
  }) });
  const draw = () => {
    let html = input.value;
    if (!html.trim()) { out.replaceChildren(h("p", { class: "muted" }, "The page appears here.")); return; }
    const parse = (text) => new DOMParser().parseFromString(text, "text/html"); // never runs scripts or loads anything
    const escaped = !/<[a-z!/]/i.test(html) && /&lt;[a-z!/]/i.test(html);
    if (escaped) html = parse(html).documentElement.textContent;
    const note = escaped && h("p", { class: "muted" }, "The tags were written as &lt;…&gt;, so they were decoded first.");
    if (view.value === "text") {
      const text = readableText(parse(html));
      out.replaceChildren(...[note, h("div", { class: "side-head" }, h("p", { class: "muted" }, `${text.length} characters`), copyButton(() => text)), h("pre", { class: "answer reading", tabindex: 0 }, text || "(no text)")].filter(Boolean));
      return;
    }
    // sandbox="": no scripts, forms or access to this app. The policy also stops loading from the internet.
    const from = online.checked ? "https: http: data:" : "data:";
    const policy = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${from}; font-src ${from}; style-src 'unsafe-inline'${online.checked ? " https: http:" : ""}"><base target="_blank">`;
    out.replaceChildren(...[note, h("iframe", { class: "html-page " + view.value, title: "Page preview", sandbox: "", referrerpolicy: "no-referrer", srcdoc: policy + html })].filter(Boolean));
  };
  draw();
  return [h("div", { class: "tool-options" }, field("Show as", view), h("button", { type: "button", onclick: () => file.click() }, "Open a file"), file,
    h("label", { class: "check" }, online, "Load pictures and styles from the internet (the sender may see that you opened it)")), h("div", { class: "halves" }, code.box, out)];
}

function tableTool() {
  const out = h("div", { class: "tool-result", role: "status" });
  let book = null, name = "table", run = 0;
  const redraw = () => draw();
  const input = area("CSV", 22, "Paste CSV, or cells copied from Excel or Google Sheets.\nOr drop an .xlsx or .csv file here.", later(() => { book = null; name = "table"; showBook(); draw(); }));
  const check = (label, checked) => { const box = h("input", { type: "checkbox", checked, onchange: redraw }); return [box, h("label", { class: "check" }, box, label)]; };
  const [named, namedLabel] = check("First row holds the names", true);
  const [detect, detectLabel] = check("Recognize numbers and true/false", true);
  const separator = h("select", { onchange: redraw }, [["", "Automatic"], [",", "Comma"], [";", "Semicolon"], ["\t", "Tab"], ["|", "Vertical bar"]].map(([v, n]) => h("option", { value: v }, n)));
  const sheet = h("select", { onchange: redraw });
  const sheetField = field("Sheet", sheet);
  const separatorField = field("Separator", separator);
  const showBook = () => {
    sheetField.hidden = !book;
    separatorField.hidden = detectLabel.hidden = Boolean(book); // Excel knows its own types
    sheet.replaceChildren(...(book?.sheets || []).map((s) => h("option", {}, s)));
  };
  const load = async (picked) => {
    const mine = ++run;
    out.replaceChildren(h("p", { class: "muted" }, `Reading ${picked.name}…`));
    try {
      if (picked.size > 50_000_000) throw new Error("This file is larger than 50 MB.");
      const bytes = new Uint8Array(await picked.arrayBuffer());
      const excel = (bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf);
      const opened = excel ? await openWorkbook(bytes) : null;
      if (mine !== run) return;
      book = opened;
      name = picked.name.replace(/\.[^.]+$/, "");
      input.value = excel ? "" : decodeText(bytes).replace(/^\uFEFF/, "");
      input.placeholder = excel ? `${picked.name} is open.\nPaste CSV here to replace it.` : "Paste CSV here";
      showBook();
      draw();
    } catch (err) { if (mine === run) out.replaceChildren(h("p", { class: "bad" }, err.message)); }
  };
  const file = h("input", { type: "file", accept: ".xlsx,.xlsm,.csv,.tsv,.txt,.xls", hidden: true, onchange: () => { const [picked] = file.files; if (picked) load(picked); file.value = ""; } });
  input.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
  input.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) { e.preventDefault(); load(e.dataTransfer.files[0]); } });
  const draw = async () => {
    const mine = ++run;
    if (!book && !input.value.trim()) { out.replaceChildren(h("p", { class: "muted" }, "The JSON appears here.")); return; }
    try {
      const rows = book ? await book.read(sheet.value) : parseCsv(input.value, separator.value || guessSeparator(input.value)).map((r) => r.map((c) => csvCell(c, detect.checked)));
      if (mine !== run) return; // another file or sheet was chosen meanwhile
      const table = rowsToJson(rows, named.checked);
      const json = printJson(table.root);
      const long = json.length > 200_000;
      const save = () => {
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        h("a", { href: url, download: `${name}${book && book.sheets.length > 1 ? ` ${sheet.value}` : ""}.json` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      };
      out.replaceChildren(...[h("div", { class: "side-head" }, h("p", { class: "good" }, `${table.rows} ${table.rows === 1 ? "row" : "rows"}, ${table.columns} ${table.columns === 1 ? "column" : "columns"}`),
        h("div", {}, copyButton(() => json), h("button", { class: "quiet", type: "button", onclick: save }, "Download"))),
      long && h("p", { class: "muted" }, "Only the beginning is shown. Copy and Download give all of it."),
      h("pre", { class: "answer", tabindex: 0 }, paint(long ? json.slice(0, 200_000) : json))].filter(Boolean));
    } catch (err) { if (mine === run) out.replaceChildren(h("p", { class: "bad" }, err.message)); }
  };
  showBook();
  draw();
  return [h("div", { class: "tool-options" }, h("button", { class: "primary", type: "button", onclick: () => file.click() }, "Open Excel or CSV file"), file, sheetField, separatorField, namedLabel, detectLabel),
    h("div", { class: "halves" }, input, out)];
}

function timeTool() {
  const out = h("div", { class: "tool-result" });
  const input = h("input", { spellcheck: "false", autocomplete: "off", placeholder: "1700000000, 2026-12-28T10:00:00Z or 28.12.2026 10:00", oninput: () => draw() });
  const zones = ["", ...(Intl.supportedValuesOf?.("timeZone") || [])];
  const zone = h("select", { onchange: () => { localStorage.setItem("zone", zone.value); draw(); } }, zones.map((z) => h("option", { value: z }, z.replaceAll("_", " ") || "None")));
  zone.value = zones.includes(localStorage.getItem("zone")) ? localStorage.getItem("zone") : "";
  const inZone = (ms, timeZone) => new Date(ms).toLocaleString("sv-SE", { timeZone, timeZoneName: "longOffset" });
  const draw = () => {
    if (!input.value.trim()) { out.replaceChildren(); return; }
    const time = readTime(input.value);
    if (!time) { out.replaceChildren(h("p", { class: "bad" }, "This is not a time I can read. Try Unix time, 2026-12-28 10:00 or 28.12.2026 10:00.")); return; }
    const line = (name, text) => [h("dt", {}, name), h("dd", { class: "mono" }, text, copyButton(() => text))];
    out.replaceChildren(...[time.note && h("p", { class: "muted" }, time.note), h("dl", { class: "facts" },
      line("Your time", inZone(time.ms)), zone.value && line(zone.value.replaceAll("_", " "), inZone(time.ms, zone.value)), line("UTC", new Date(time.ms).toISOString()),
      line("Unix seconds", String(Math.floor(time.ms / 1000))), line("Unix milliseconds", String(time.ms)),
      h("dt", {}, "From now"), h("dd", {}, relative(time.ms)))].filter(Boolean));
  };
  const now = () => { input.value = String(Math.floor(Date.now() / 1000)); draw(); };
  now();
  return [h("div", { class: "send" }, input, h("button", { type: "button", onclick: now }, "Now")), h("div", { class: "tool-options" }, field("Also show time in", zone)), out];
}

function passwordTool() {
  const out = h("output", {});
  const len = h("input", { type: "number", min: 8, max: 128, value: 24 });
  const sym = h("input", { type: "checkbox", checked: true });
  const make = () => { out.textContent = generatePassword(Math.min(128, Math.max(8, Math.floor(Number(len.value)) || 24)), sym.checked); };
  len.addEventListener("input", make); sym.addEventListener("change", make);
  make();
  return [h("div", { class: "panel tool" }, out, h("div", { class: "opts" }, h("label", {}, "Length", len), h("label", {}, sym, "Symbols"),
    h("button", { type: "button", onclick: make }, "Generate"),
    h("button", { class: "primary", type: "button", onclick: attempt(async () => { await navigator.clipboard.writeText(out.textContent); toast("Password copied"); }) }, "Copy")))];
}

export const TOOLS = [
  { id: "json", title: "JSON formatter", words: "json format pretty validate minify", build: jsonTool },
  { id: "compare", title: "JSON compare", words: "json compare diff difference", build: compareTool },
  { id: "table", title: "Excel and CSV to JSON", words: "excel xlsx csv tsv table spreadsheet convert converter json", build: tableTool },
  { id: "sql", title: "SQL formatter", words: "sql query format pretty beautify postgres mysql", build: sqlTool },
  { id: "jwt", title: "JWT decoder", words: "jwt token decode keycloak bearer", build: jwtTool },
  { id: "html", title: "HTML reader", words: "html page email template preview render view text", build: htmlTool },
  { id: "time", title: "Time converter", words: "time timestamp unix epoch date convert", build: timeTool },
  { id: "password", title: "Password generator", words: "password generate random", build: passwordTool },
];
const built = new Map(); // each tool is built once, so its text is still there when you come back

// extra: [{ id, title, build }] pages that belong to the app itself; these are drawn anew each time
export function toolsPage(route, extra) {
  const all = [...TOOLS, ...extra];
  const tool = all.find((t) => route === `#/tools/${t.id}`) || all[0];
  if (TOOLS.includes(tool) && !built.has(tool.id)) built.set(tool.id, h("div", { class: "tool-body" }, tool.build()));
  return [h("div", { class: "tools-layout" },
    h("div", { class: "tool-list", role: "navigation", "aria-label": "Tools" }, all.map((t) => h("a", { href: `#/tools/${t.id}`, "aria-current": t === tool ? "page" : null }, t.title))),
    h("div", {}, h("div", { class: "head" }, h("div", {}, h("h1", {}, tool.title), TOOLS.includes(tool) && h("p", {}, tool.id === "html" ? "Shows a page without running its scripts. Nothing you paste is sent or saved." : "Works only in this browser tab. Nothing is sent or saved."))),
      built.get(tool.id) || h("div", { class: "tool-body" }, tool.build())))];
}
