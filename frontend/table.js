// Read CSV and Excel (.xlsx) files into rows, and rows into JSON. Nothing leaves the browser.
// A cell is null (empty) or { kind: "value", raw } with raw being JSON text, as toolkit.js prints it.
const text = (s) => ({ kind: "value", raw: JSON.stringify(s) });

// ---------- CSV ----------
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1251").decode(bytes); } // what Excel writes on a Russian Windows
}

export function guessSeparator(source) {
  const counts = { "\t": 0, ";": 0, ",": 0, "|": 0 };
  let quoted = false;
  for (const c of source.slice(0, 100000)) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === "\n" && Object.values(counts).some(Boolean)) break;
    else if (!quoted && c in counts) counts[c]++;
  }
  const [best, n] = Object.entries(counts).reduce((a, b) => (b[1] > a[1] ? b : a));
  return n ? best : ",";
}

export function parseCsv(source, separator) {
  const s = source.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], at = 0;
  const plain = new RegExp(`[^${separator === "|" ? "\\|" : separator}\\r\\n]*`, "y");
  while (at < s.length) {
    let cell = "";
    if (s[at] === '"') {
      const opened = at++;
      for (;;) {
        const end = s.indexOf('"', at);
        if (end < 0) throw new Error(`A quote opened on line ${s.slice(0, opened).split("\n").length} is never closed.`);
        cell += s.slice(at, end);
        at = end + 1;
        if (s[at] !== '"') break;
        cell += '"';
        at++;
      }
    }
    plain.lastIndex = at;
    cell += plain.exec(s)[0];
    at = plain.lastIndex;
    row.push(cell);
    if (s[at] === separator) { at++; if (at < s.length) continue; row.push(""); }
    if (s[at] === "\r" && s[at + 1] === "\n") at++;
    at++;
    rows.push(row);
    row = [];
  }
  return rows;
}

// Numbers only when nothing would be lost: 007, +7999… and 20-digit ids stay text.
export function csvCell(value, detect) {
  if (!detect) return text(value);
  const s = value.trim();
  if (!s) return null;
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(s) && s.replace(/\D/g, "").length <= 15) return { kind: "value", raw: s };
  if (/^(true|false)$/i.test(s)) return { kind: "value", raw: s.toLowerCase() };
  return text(value);
}

// ---------- rows → JSON ----------
export function rowsToJson(rows, named) {
  const full = rows.filter((r) => r.some((c) => c && c.raw !== '""'));
  const width = full.reduce((w, r) => r.reduce((last, c, i) => (c && c.raw !== '""' ? Math.max(last, i + 1) : last), w), 0);
  const empty = { kind: "value", raw: "null" };
  if (!named || !full.length) return { root: { kind: "list", items: full.map((r) => ({ kind: "list", items: Array.from({ length: width }, (_, i) => r[i] || empty) })) }, rows: full.length, columns: width };
  const used = new Set();
  const names = Array.from({ length: width }, (_, i) => {
    const cell = full[0][i];
    const value = cell ? JSON.parse(cell.raw) : "";
    const base = String(value ?? "").trim() || `column_${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    return { key: name, rawKey: JSON.stringify(name) };
  });
  // A column with neither a name nor a value is only a gap in the sheet.
  const kept = names.map((_, i) => i).filter((i) => full.some((r) => r[i] && r[i].raw !== '""'));
  return { root: { kind: "list", items: full.slice(1).map((r) => ({ kind: "object", entries: kept.map((i) => ({ ...names[i], value: r[i] || empty })) })) }, rows: full.length - 1, columns: kept.length };
}

// ---------- Excel ----------
const MAX_PART = 300_000_000;

// An .xlsx file is a zip of XML files. → name => Promise<bytes | null>
export function openZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("The file is damaged or is not an Excel file.");
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("The file is damaged.");
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    files.set(name.toLowerCase(), { method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const file = files.get(name.toLowerCase());
    if (!file) return null;
    if (file.size > MAX_PART) throw new Error("This file is too large to open here.");
    const start = file.offset + 30 + view.getUint16(file.offset + 26, true) + view.getUint16(file.offset + 28, true);
    const data = bytes.subarray(start, start + file.packed);
    if (file.method === 0) return data;
    if (file.method !== 8) throw new Error("The file is compressed in a way that is not supported.");
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_PART) { reader.cancel(); throw new Error("This file is too large to open here."); }
      parts.push(value);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  };
}

const pad = (n, size = 2) => String(n).padStart(size, "0");
// Excel keeps dates as days since 1900 (or 1904 in some files from old Macs).
export function excelDate(serial, kind, from1904) {
  if (kind === "elapsed") {
    const s = Math.round(serial * 86400);
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }
  const days = from1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial; // Excel believes 1900 had a 29 February
  const date = new Date(Math.round((days - 25569) * 86400) * 1000);
  if (Number.isNaN(date.getTime())) return null;
  const iso = date.toISOString();
  if (serial >= 0 && serial < 1 && !from1904) return iso.slice(11, 19);
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 19);
}
export function dateKind(id, code) {
  if (code === undefined) return (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || id === 45 || id === 47 || (id >= 50 && id <= 58) ? "date" : id === 46 ? "elapsed" : null;
  const bare = code.replace(/"[^"]*"|\\.|_.|\*./g, "");
  if (/\[(h+|m+|s+)\]/i.test(bare)) return "elapsed";
  return /[ymdhs]/i.test(bare.replace(/\[[^\]]*\]/g, "").replace(/general/gi, "")) ? "date" : null;
}

const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
const richText = (node) => all(node, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("").replace(/_x([0-9A-F]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

// → { sheets: [name], read(name) → Promise<rows> }
export async function openWorkbook(bytes) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error("This is an old .xls file or it has a password. In Excel, save it as .xlsx without a password.");
  const unzip = openZip(bytes);
  const xml = async (name) => {
    const data = await unzip(name);
    if (!data) return null;
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(data), "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("A part of the file is damaged.");
    return doc;
  };
  const book = await xml("xl/workbook.xml");
  const relations = await xml("xl/_rels/workbook.xml.rels");
  if (!book || !relations) throw new Error("This is not an Excel .xlsx file.");
  const targets = new Map(all(relations, "Relationship").map((r) => [r.getAttribute("Id"), r]));
  const locate = (target) => (target.startsWith("/") ? target.slice(1) : new URL(target, "http://x/xl/").pathname.slice(1));
  const part = (type) => { const r = [...targets.values()].find((x) => x.getAttribute("Type").endsWith(`/${type}`)); return r ? xml(locate(r.getAttribute("Target"))) : null; };
  const from1904 = /^(1|true)$/.test(all(book, "workbookPr")[0]?.getAttribute("date1904") || "");
  const strings = await part("sharedStrings");
  const shared = strings ? all(strings, "si").map(richText) : [];
  const styles = await part("styles");
  const codes = new Map(styles ? all(styles, "numFmt").map((f) => [f.getAttribute("numFmtId"), f.getAttribute("formatCode")]) : []);
  const xfs = styles && all(styles, "cellXfs")[0];
  const kinds = xfs ? all(xfs, "xf").map((x) => { const id = x.getAttribute("numFmtId") || "0"; return dateKind(Number(id), codes.get(id)); }) : [];
  const sheets = new Map(all(book, "sheet").map((s) => {
    const id = [...s.attributes].find((a) => a.localName === "id" && a.prefix)?.value;
    return [s.getAttribute("name"), targets.get(id)];
  }).filter(([, r]) => r?.getAttribute("Type").endsWith("/worksheet")).map(([name, r]) => [name, locate(r.getAttribute("Target"))]));

  const cell = (c) => {
    const type = c.getAttribute("t") || "n";
    if (type === "inlineStr") return text(richText(c));
    const v = all(c, "v")[0]?.textContent;
    if (v === undefined || v === "") return null;
    if (type === "s") return text(shared[Number(v)] ?? "");
    if (type === "b") return { kind: "value", raw: v === "1" ? "true" : "false" };
    if (type !== "n") return text(v); // text from a formula, an error such as #N/A, or an ISO date
    const number = Number(Number(v).toPrecision(15)); // Excel itself keeps 15 digits: 1.1 is stored as 1.1000000000000001
    if (!Number.isFinite(number)) return text(v);
    const kind = kinds[Number(c.getAttribute("s") || 0)];
    const date = kind && excelDate(number, kind, from1904);
    return date ? text(date) : { kind: "value", raw: String(number) };
  };
  return {
    sheets: [...sheets.keys()],
    async read(name) {
      const sheet = await xml(sheets.get(name));
      return all(sheet, "row").map((r) => {
        const row = [];
        let next = 0;
        for (const c of all(r, "c")) {
          const letters = c.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
          if (letters) next = [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
          row[next++] = cell(c);
        }
        return Array.from(row, (c) => c || null);
      });
    },
  };
}
