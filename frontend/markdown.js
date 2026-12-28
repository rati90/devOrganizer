// A small Markdown renderer. It builds elements and never HTML strings, so pasted text cannot run code.
import { attempt, copy, h } from "./core.js";

const INLINE = /(`[^`]+`)|(\*\*.+?\*\*)|(\*[^*\s](?:[^*]*[^*\s])?\*)|(\[[^\]]+\]\((?:https?|tg):[^\s)]+\))|(https?:\/\/[^\s<>"')\]]+)/;
const link = (href, text) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

function inline(text) {
  const out = [];
  let m;
  while ((m = INLINE.exec(text))) {
    if (m.index) out.push(text.slice(0, m.index));
    let used = m[0];
    if (m[1]) out.push(h("code", {}, used.slice(1, -1)));
    else if (m[2]) out.push(h("strong", {}, inline(used.slice(2, -2))));
    else if (m[3]) out.push(h("em", {}, inline(used.slice(1, -1))));
    else if (m[4]) { const at = used.indexOf("]("); out.push(link(used.slice(at + 2, -1), used.slice(1, at))); }
    else { used = used.replace(/[.,;:!?]+$/, ""); out.push(link(used, used)); }
    text = text.slice(m.index + used.length);
  }
  return [...out, text];
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

// ontoggle(line) is called when a checklist box on that source line is clicked.
export function markdown(source, ontoggle) {
  const lines = source.split("\n");
  const out = [];
  let i = 0;
  const list = (indent) => {
    const ordered = /\d/.test(lines[i].match(LIST)[2]);
    const box = h(ordered ? "ol" : "ul", ordered ? { start: parseInt(lines[i].match(LIST)[2], 10) } : {});
    while (i < lines.length) {
      const m = lines[i].match(LIST);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent && box.lastChild) { box.lastChild.append(list(m[1].length)); continue; }
      if (/\d/.test(m[2]) !== ordered) break;
      const task = m[3].match(TASK);
      const at = i++;
      box.append(task
        ? h("li", { class: "task" }, h("label", {}, h("input", { type: "checkbox", checked: task[1] !== " ", disabled: !ontoggle, onchange: () => ontoggle(at) }), h("span", {}, inline(task[2]))))
        : h("li", {}, inline(m[3])));
    }
    return box;
  };
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) i++;
    else if ((m = line.match(/^\s*```/))) {
      const code = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      const text = code.join("\n");
      out.push(h("div", { class: "code" }, h("pre", {}, text),
        h("button", { class: "quiet", type: "button", onclick: attempt(() => copy(text, "Code copied")) }, "Copy")));
    } else if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { out.push(h("h" + Math.min(6, m[1].length + 1), {}, inline(m[2]))); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(h("hr")); i++; }
    else if (LIST.test(line)) out.push(list(line.match(LIST)[1].length));
    else if (/^>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^>/.test(lines[i]); i++) quote.push(lines[i].replace(/^>\s?/, ""));
      out.push(h("blockquote", {}, markdown(quote.join("\n"))));
    } else if (line.includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1] || "") && lines[i + 1].includes("|")) {
      const head = cells(line);
      const body = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) body.push(cells(lines[i]));
      out.push(h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, head.map((c) => h("th", {}, inline(c))))),
        h("tbody", {}, body.map((r) => h("tr", {}, r.map((c) => h("td", {}, inline(c)))))))));
    } else {
      const para = [];
      do para.push(lines[i++]);
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*```|>)/.test(lines[i]) && !LIST.test(lines[i]));
      out.push(h("p", {}, para.flatMap((t, n) => (n ? [h("br"), ...inline(t)] : inline(t)))));
    }
  }
  return out;
}
