// The logic behind the Tools tab. No page code and no network here, so it can be tested alone.

// ---------- JSON ----------
// Our own parser instead of JSON.parse: numbers keep their exact text (long ids are not rounded),
// repeated keys are noticed, and errors say where they are.
export class JsonProblem extends Error {
  constructor(message, text, at) {
    const before = text.slice(0, at).split("\n");
    super(`${message} (line ${before.length}, column ${before.at(-1).length + 1})`);
    this.at = at;
  }
}
const TOKEN = /[ \t\r\n]*(?:([{}[\]:,])|("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.])|true(?!\w)|false(?!\w)|null(?!\w)))/y;

export function parseJson(text) {
  let at = 0, start = 0, repeated = null;
  const fail = (message, where = start) => { throw new JsonProblem(message, text, where); };
  const next = () => {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) {
      start = at + text.slice(at).match(/^[ \t\r\n]*/)[0].length;
      if (start >= text.length) fail("The JSON ends too early", text.length);
      if (text[start] === '"') fail("This text has no closing quote, or a character that must be escaped");
      if (text[start] === "'") fail("Use double quotes, not single quotes");
      fail(`Unexpected “${text.slice(start, start + 12).split(/\s/)[0]}”`);
    }
    at = TOKEN.lastIndex;
    start = at - (m[1] || m[2] || m[3]).length;
    return { mark: m[1], string: m[2], raw: m[2] || m[3] };
  };
  const value = (token) => {
    if (token.raw) return { kind: "value", raw: token.raw };
    if (token.mark === "[") {
      const items = [];
      let t = next();
      if (t.mark === "]") return { kind: "list", items };
      for (;;) {
        items.push(value(t));
        t = next();
        if (t.mark === "]") return { kind: "list", items };
        if (t.mark !== ",") fail("A comma or ] is missing");
        t = next();
        if (t.mark === "]") fail("There is an extra comma before ]");
      }
    }
    if (token.mark === "{") {
      const entries = [];
      const seen = new Set();
      let t = next();
      if (t.mark === "}") return { kind: "object", entries };
      for (;;) {
        if (!t.string) fail("A key in double quotes is expected");
        const key = JSON.parse(t.string);
        if (seen.has(key)) repeated ??= key;
        seen.add(key);
        const rawKey = t.string;
        if (next().mark !== ":") fail("A colon is missing after the key");
        entries.push({ key, rawKey, value: value(next()) });
        t = next();
        if (t.mark === "}") return { kind: "object", entries };
        if (t.mark !== ",") fail("A comma or } is missing");
        t = next();
        if (t.mark === "}") fail("There is an extra comma before }");
      }
    }
    return fail(`Unexpected “${token.mark}”`);
  };
  const root = value(next());
  const rest = text.slice(at).search(/[^ \t\r\n]/);
  if (rest >= 0) fail("There is more text after the end of the JSON", at + rest);
  return { root, repeated };
}

export function printJson(node, { indent = 2, sort = false } = {}, pad = "") {
  if (node.kind === "value") return node.raw;
  const list = node.kind === "list";
  let parts = list ? node.items : node.entries;
  if (!parts.length) return list ? "[]" : "{}";
  if (sort && !list) parts = [...parts].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const inner = pad + " ".repeat(indent);
  const lines = parts.map((p) => (list ? printJson(p, { indent, sort }, inner) : `${p.rawKey}:${indent ? " " : ""}${printJson(p.value, { indent, sort }, inner)}`));
  const [open, close] = list ? "[]" : "{}";
  return indent ? `${open}\n${inner}${lines.join(`,\n${inner}`)}\n${pad}${close}` : `${open}${lines.join(",")}${close}`;
}

// Text that holds JSON, as in logs: "{\"id\":1}"
export function unwrapJson(root) {
  let inside = null;
  while (root.kind === "value" && root.raw[0] === '"') {
    try { root = parseJson(JSON.parse(root.raw)).root; } catch { break; }
    if (root.kind !== "value") inside = root;
  }
  return inside;
}

const sameValue = (a, b) => {
  if (a === b) return true;
  if (a[0] === '"' && b[0] === '"') return JSON.parse(a) === JSON.parse(b);
  const exact = (raw) => /^-?\d{1,15}(\.0+)?$/.test(raw) || (/^-?[\d.eE+-]+$/.test(raw) && raw.replace(/\D/g, "").length <= 15);
  return exact(a) && exact(b) && Number(a) === Number(b); // 1.0 and 1 are the same number
};
const step = (path, key) => (typeof key === "number" ? `${path}[${key}]` : /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? (path ? `${path}.${key}` : key) : `${path}[${JSON.stringify(key)}]`);

// → [{ path, change: "added" | "removed" | "changed", from, to }], the order of keys does not matter
export function compareJson(a, b, path = "", out = []) {
  if (a.kind === "object" && b.kind === "object") {
    const left = new Map(a.entries.map((e) => [e.key, e.value]));
    const right = new Map(b.entries.map((e) => [e.key, e.value]));
    for (const [key, node] of left) {
      if (right.has(key)) compareJson(node, right.get(key), step(path, key), out);
      else out.push({ path: step(path, key), change: "removed", from: node });
    }
    for (const [key, node] of right) if (!left.has(key)) out.push({ path: step(path, key), change: "added", to: node });
  } else if (a.kind === "list" && b.kind === "list") {
    for (let i = 0; i < Math.max(a.items.length, b.items.length); i++) {
      if (i >= b.items.length) out.push({ path: step(path, i), change: "removed", from: a.items[i] });
      else if (i >= a.items.length) out.push({ path: step(path, i), change: "added", to: b.items[i] });
      else compareJson(a.items[i], b.items[i], step(path, i), out);
    }
  } else if (a.kind !== b.kind || !sameValue(a.raw, b.raw)) out.push({ path: path || "(whole document)", change: "changed", from: a, to: b });
  return out;
}

function fromBase64(text) {
  const clean = text.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
}

// ---------- JWT ----------
export function decodeJwt(text) {
  const token = text.trim().replace(/^(authorization:\s*)?bearer\s+/i, "").replace(/\s+/g, "");
  const parts = token.split(".");
  if (parts.length === 5) throw new Error("This token is encrypted (JWE), so its content cannot be read without the key.");
  if (parts.length !== 3) throw new Error(`A JWT has three parts separated by dots; this has ${parts.length}.`);
  const read = (part, name) => {
    try { return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(part))).root; }
    catch { throw new Error(`The ${name} part cannot be read. Is the token complete?`); }
  };
  const header = read(parts[0], "header");
  const payload = read(parts[1], "payload");
  const times = {};
  for (const e of payload.entries || []) {
    if (["exp", "iat", "nbf", "auth_time"].includes(e.key) && e.value.kind === "value" && Number.isFinite(Number(e.value.raw))) times[e.key] = Number(e.value.raw) * 1000;
  }
  return { header, payload, times };
}

// ---------- time ----------
// → { ms, note } for a Unix time in s, ms, µs or ns, an ISO date, or 31.12.2026 10:00
export function readTime(text) {
  const s = text.trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const digits = s.replace("-", "").split(".")[0].length;
    const [unit, divide] = digits <= 11 ? ["seconds", 0.001] : digits <= 14 ? ["milliseconds", 1] : digits <= 17 ? ["microseconds", 1e3] : ["nanoseconds", 1e6];
    const ms = Math.round(Number(s) / divide);
    return Number.isNaN(new Date(ms).getTime()) ? null : { ms, note: `Read as Unix time in ${unit}.` };
  }
  const ru = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (ru) {
    const [, d, m, y, hh = 0, mm = 0, ss = 0] = ru.map((x) => (x === undefined ? undefined : Number(x)));
    const date = new Date(y, m - 1, d, hh, mm, ss);
    return date.getMonth() === m - 1 && date.getDate() === d && hh < 24 && mm < 60 && ss < 60 ? { ms: date.getTime(), note: "Read as day.month.year in your local time." } : null;
  }
  if (!/^\d{4}-\d{2}/.test(s) && !/^[A-Z][a-z]{2}\b/.test(s)) return null;
  const ms = Date.parse(s.replace(/^(\d{4}-\d{2}-\d{2}) +(?=\d)/, "$1T").replace(/ +(?=(?:Z|[+-]\d{2}:?\d{2})$)/, ""));
  if (Number.isNaN(ms)) return null;
  const zoned = /(Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(s) && /:/.test(s);
  return { ms, note: zoned ? "" : /^\d{4}-\d{2}(-\d{2})?$/.test(s) ? "No time given, so read as midnight UTC." : "No time zone given, so read as your local time." };
}
export function relative(ms, now = Date.now()) {
  const seconds = Math.round((ms - now) / 1000);
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of [["year", 31557600], ["month", 2629800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  }
  return format.format(seconds, "second");
}

export function generatePassword(length, symbols) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789" + (symbols ? "!#$%&*+-=?@_" : "");
  const limit = 256 - (256 % alphabet.length); // reject the tail so every character is equally likely
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(64))) {
      if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

// HTML source as [kind, text] pieces that join back into exactly the same source.
// Kinds: t = tag, a = attribute, s = value, c = comment, e = entity, "" = text.
export function htmlTokens(source) {
  const out = [];
  let at = 0;
  const push = (kind, text) => { if (text) out.push([kind, text]); at += text.length; };
  const take = (re) => { re.lastIndex = at; return re.exec(source)?.[0] || ""; };
  while (at < source.length) {
    push("", take(/[^<&]+/y));
    const comment = take(/<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>?/y);
    if (comment) { push("c", comment); continue; }
    const tag = take(/<\/?[a-z][^\s/>]*/iy);
    if (!tag) { const entity = take(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/iy); push(entity ? "e" : "", entity || source.slice(at, at + 1)); continue; }
    push("t", tag);
    while (at < source.length && source[at] !== ">") {
      push("", take(/\s+/y));
      push("t", take(/\/+/y));
      push("a", take(/[^\s=/>]+/y));
      const equals = take(/\s*=\s*/y);
      if (equals) { push("", equals); push("s", take(/"[^"]*"?|'[^']*'?|[^\s>]+/y)); }
    }
    push("t", source.slice(at, at + 1));
    const raw = /^<(script|style|textarea|title)$/i.exec(tag)?.[1];
    if (raw) { // a < in here is not a tag
      const end = source.slice(at).search(new RegExp(`</${raw}(?![a-z\\d-])`, "i"));
      push("", end < 0 ? source.slice(at) : source.slice(at, at + end));
    }
  }
  return out;
}
