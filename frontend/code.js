// Code with colors and line numbers, to read or to type in.
import { h } from "./core.js";

// tokens: [kind, text] pieces that join into the source → one element for each line
export function codeLines(tokens) {
  const lines = [h("div", {})];
  for (const [kind, text] of tokens) {
    text.split("\n").forEach((part, i) => {
      if (i) lines.push(h("div", {}));
      if (part) lines.at(-1).append(kind ? h("span", { class: kind }, part) : part);
    });
  }
  for (const line of lines) if (!line.firstChild) line.append(h("br", {}));
  return lines;
}

// The colored copy lies under the real text box, so typing, undo, search and paste work as usual.
export function codeEditor(input, tokenize) {
  const colors = h("div", { class: "code-colors", "aria-hidden": "true" });
  const box = h("div", { class: "code-edit" }, colors, input);
  const follow = () => { colors.scrollTop = input.scrollTop; };
  const fit = () => { colors.style.width = `${input.clientWidth}px`; colors.style.height = `${input.clientHeight}px`; follow(); };
  const repaint = () => {
    const plain = !input.value || input.value.length > 200_000; // too long to color while typing
    box.classList.toggle("plain", plain);
    colors.replaceChildren(...(plain ? [] : codeLines(tokenize(input.value))));
    if (!plain) fit();
  };
  input.addEventListener("input", repaint);
  input.addEventListener("scroll", follow);
  new ResizeObserver(fit).observe(input);
  repaint();
  return { box, repaint };
}
