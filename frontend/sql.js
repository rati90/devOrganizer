// SQL text: colors, the {{values}} to fill in, and warnings. No page here, so it can be tested alone.
const KEYWORDS = new Set(`add all alter analyze and any as asc begin between by cascade case cast check column commit conflict constraint create cross
  current_date current_timestamp database default delete desc distinct do drop else end except exists explain false fetch filter first following for foreign from
  full function grant group having if ilike in index inner insert intersect interval into is join key last lateral left like limit materialized natural
  not nothing null nulls offset on only or order outer over partition preceding primary range recursive references regexp rename replace returning
  revoke right rollback row rows schema select set similar some table temporary then to transaction trigger true truncate unbounded union unique
  update using vacuum values view when where window with`.split(/\s+/));
const VALUE = /\{\{\s*([\p{L}\p{N}_][\p{L}\p{N}_ .-]*?)\s*\}\}/gu;

// → [kind, text, quoted]; the texts join back into the source.
// Kinds: t = keyword, s = text in quotes, a = "name" in quotes, n = number, c = comment, v = {{value}} (quoted: inside '…')
export function sqlTokens(source) {
  const out = [];
  const token = /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(\$(\w*)\$[\s\S]*?(?:\$\3\$|$)|\b[eE]'(?:\\[\s\S]|''|[^'\\])*(?:'|\\?$)|'(?:''|[^'])*(?:'|$))|("(?:""|[^"])*(?:"|$)|`[^`]*(?:`|$))|(\{\{[^{}\n]*\}\})|([\p{L}_][\p{L}\p{N}_$]*)|(\d+(?:\.\d+)?)/gu;
  let last = 0;
  const withValues = (kind, text, quoted) => {
    let at = 0;
    for (const m of text.matchAll(VALUE)) {
      if (m.index > at) out.push([kind, text.slice(at, m.index)]);
      out.push(["v", m[0], quoted]);
      at = m.index + m[0].length;
    }
    if (at < text.length) out.push([kind, text.slice(at)]);
  };
  for (const m of source.matchAll(token)) {
    if (!m[0]) continue;
    if (m.index > last) out.push(["", source.slice(last, m.index)]);
    last = m.index + m[0].length;
    if (m[1]) out.push(["c", m[0]]);
    else if (m[2]) withValues("s", m[0], m[0].startsWith("$") ? "" : "'");
    else if (m[4]) withValues("a", m[0], m[0][0]);
    else if (m[5]) withValues("", m[0], "");
    else out.push([m[6] ? (KEYWORDS.has(m[0].toLowerCase()) ? "t" : "") : "n", m[0]]);
  }
  if (last < source.length) out.push(["", source.slice(last)]);
  return out;
}

const nameOf = (text) => text.slice(2, -2).trim();
export const valueNames = (source) => [...new Set(sqlTokens(source).filter(([kind]) => kind === "v").map(([, text]) => nameOf(text)))];

// Puts the values in. Inside quotes, a quote in the value is doubled, so O'Neil does not break the query.
export function fillTokens(source, values) {
  return sqlTokens(source).map(([kind, text, quoted]) => {
    const value = kind === "v" ? (values[nameOf(text)] ?? "").trim() : "";
    return value ? ["v filled", quoted ? value.replaceAll(quoted, quoted + quoted) : value] : [kind, text];
  });
}
export const joinTokens = (tokens) => tokens.map(([, text]) => text).join("");

// → null, "changes" or "everything" (an UPDATE or DELETE without WHERE)
export function sqlDanger(source) {
  let danger = null;
  const words = sqlTokens(source).filter(([kind, text]) => kind === "t" || text.includes(";")).map(([kind, text]) => (kind === "t" ? text.toLowerCase() : ";"));
  let open = false; // an UPDATE or DELETE that has not met its WHERE yet
  words.push(";");
  words.forEach((word, i) => {
    const before = words[i - 1];
    if (/^(update|delete)$/.test(word) && !/^(for|on|do)$/.test(before)) { danger ??= "changes"; open = true; }
    else if (/^(insert|drop|alter|truncate|create|grant|revoke)$/.test(word)) { danger ??= "changes"; if (word === "truncate") danger = "everything"; }
    else if (word === "where") open = false;
    else if (word === ";" && open) { danger = "everything"; open = false; }
  });
  return danger;
}

// ---------- formatting, done by the sql-formatter library ----------
export const DATABASES = { postgresql: "PostgreSQL", mysql: "MySQL", mariadb: "MariaDB", sqlite: "SQLite", transactsql: "SQL Server", plsql: "Oracle", clickhouse: "ClickHouse", sql: "Other" };

// The query without spacing and letter case; quoted text stays exactly as it is.
const essence = (source) => sqlTokens(source).map(([kind, text]) => (kind === "s" || kind === "a" || kind === "v" ? text : text.replace(/\s+/g, "").toLowerCase())).join("");

export function prettySql(library, source, { language = "postgresql", keywordCase = "upper" } = {}) {
  let pretty;
  try { pretty = library.format(source, { language, keywordCase, tabWidth: 2, linesBetweenQueries: 1, paramTypes: { custom: [{ regex: String.raw`\{\{[^{}\n]*\}\}` }] } }); }
  catch (err) {
    const [, line, column] = err.message.match(/line (\d+) column (\d+)/) || [];
    const where = err.message.includes("«EOF»") ? "It ends too early: maybe a bracket or a quote is not closed." : line ? `Look near line ${line}, column ${column}.` : "";
    throw new Error(`This SQL could not be read. ${where}`.trim());
  }
  if (essence(pretty) !== essence(source)) throw new Error("Formatting would change this query, so it was left as it is");
  return pretty;
}

let loading;
const loadLibrary = () => (loading ??= new Promise((done, fail) => {
  const script = document.createElement("script");
  script.src = "/static/vendor/sql-formatter.min.js"; // 320 KB, so only when it is needed
  script.onload = () => done(window.sqlFormatter);
  script.onerror = () => { loading = null; fail(new Error("The formatter could not be loaded")); };
  document.head.append(script);
}));
// The database is chosen on the Tools tab and remembered in this browser.
export const chosen = (key, fallback) => localStorage.getItem(`sql-${key}`) || fallback;
export const formatSql = async (source) => prettySql(await loadLibrary(), source, { language: chosen("language", "postgresql"), keywordCase: chosen("case", "upper") });
