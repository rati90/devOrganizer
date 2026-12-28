// How far a project is: a status and a checklist.
import { api, attempt, h, refresh, state } from "./core.js";

export const STATUSES = { "": "No status", planned: "Planned", progress: "In progress", testing: "Testing", live: "Live", paused: "Paused" };
const doneOf = (list) => list.filter((s) => s.done).length;
const bar = (list) => h("span", { class: "bar", "aria-hidden": "true" }, h("span", { style: `width:${(doneOf(list) / list.length) * 100}%` }));

// The short form on a card: "Testing 4/7"
export function progressBadge(project) {
  const { status, checklist: list } = project;
  if (!status && !list.length) return null;
  const count = list.length ? `${doneOf(list)}/${list.length}` : "";
  return h("span", { class: `progress-badge ${status}`, title: [STATUSES[status], list.length && `${doneOf(list)} of ${list.length} steps done`].filter(Boolean).join(", ") },
    [status && STATUSES[status], count].filter(Boolean).join(" "), list.length > 0 && bar(list));
}

let queue = Promise.resolve(); // changes are saved in the order they were made
const save = (project, change) => {
  Object.assign(project, change);
  queue = queue.then(attempt(async () => {
    try { await api("PATCH", `/projects/${project.id}`, change); } catch (err) { await refresh(); throw err; }
  }));
  return queue;
};

const toLines = (text) => [...new Set(text.split("\n").map((l) => l.replace(/^\s*(?:[-*]\s+)?(?:\[[ xX]?\]\s*)?/, "").trim().slice(0, 200)).filter(Boolean))];

function editSteps(project, showForm) {
  const steps = h("textarea", { rows: 10, value: project.checklist.map((s) => s.title).join("\n") });
  const template = h("input", { type: "checkbox" });
  showForm("Edit checklist", [
    h("label", {}, "One step per line", steps),
    h("div", {}, h("button", { type: "button", onclick: () => { steps.value = state.template.join("\n"); } }, "Fill in from template")),
    h("label", { class: "check" }, template, "Also use this list as the template for new projects"),
  ], "Save checklist", async () => {
    const titles = toLines(steps.value);
    const done = new Set(project.checklist.filter((s) => s.done).map((s) => s.title));
    await queue;
    await api("PATCH", `/projects/${project.id}`, { checklist: titles.map((title) => ({ title, done: done.has(title) })) });
    if (template.checked) await api("PUT", "/template", { steps: titles });
  });
}

export function progressPanel(project, showForm) {
  const box = h("section", {});
  const draw = () => {
    const list = project.checklist;
    const status = h("select", { "aria-label": "Status", onchange: () => { save(project, { status: status.value }); } }, Object.entries(STATUSES).map(([v, name]) => h("option", { value: v }, name)));
    status.value = project.status;
    const add = h("input", { placeholder: "Add a step", "aria-label": "Add a step", maxlength: 200 });
    box.replaceChildren(h("div", { class: "side-head" }, h("h2", {}, "Progress"),
      list.length ? h("button", { class: "quiet", type: "button", onclick: () => editSteps(project, showForm) }, "Edit steps")
        : h("button", { class: "quiet", type: "button", onclick: () => { save(project, { checklist: state.template.map((title) => ({ title, done: false })), ...(project.status ? {} : { status: "planned" }) }); draw(); } }, "Add checklist")),
    h("div", { class: "panel progress" }, status,
      list.length > 0 && h("p", { class: "muted" }, bar(list), `${doneOf(list)} of ${list.length} done`),
      list.map((step, i) => h("label", { class: "step" + (step.done ? " done" : "") },
        h("input", { type: "checkbox", checked: step.done, onchange: () => {
          save(project, { checklist: project.checklist.map((s, n) => (n === i ? { ...s, done: !s.done } : s)) });
          draw();
          box.querySelectorAll(".step input")[i].focus();
        } }), h("span", {}, step.title))),
      list.length > 0 && h("form", { onsubmit: (e) => {
        e.preventDefault();
        const [title] = toLines(add.value);
        if (!title || project.checklist.some((s) => s.title === title)) return;
        save(project, { checklist: [...project.checklist, { title, done: false }] });
        draw();
        box.querySelector("form input").focus();
      } }, add)));
  };
  draw();
  return box;
}
