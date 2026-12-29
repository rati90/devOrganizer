// Import and backup, shown on the Tools tab.
import { api, h, toast } from "./core.js";
import { importForm } from "./forms.js";

function dataPage() {
  const saved = h("p", { class: "muted" });
  api("GET", "/backups").then((b) => {
    saved.textContent = b.newest ? `Automatic backup: every day, newest ${b.newest}, ${b.count} kept (up to ${b.keep}) in db/data/backups.` : "The first automatic backup is made the next time the app starts, or within an hour.";
  }).catch(() => {});
  const target = `javascript:void(window.open('${location.origin}/#/add?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&window=1','_blank','width=660,height=720'))`;
  return [
    h("section", {}, h("h2", {}, "Save a page from the browser"), h("div", { class: "panel tool" },
      h("p", {}, "Drag this button to your bookmarks bar. Click it on any page: a small window opens to save that page, and closes when you are done."),
      h("a", { class: "bookmarklet", href: target, onclick: (e) => { e.preventDefault(); toast("Drag it to the bookmarks bar"); } }, "Save to devorganizer"))),
    h("section", {}, h("h2", {}, "Import and backup"), h("div", { class: "panel tool" },
      h("p", {}, "Import a browser bookmark export or a pasted list. A backup holds every project, link and note."), saved,
      h("div", { class: "actions" }, h("button", { type: "button", onclick: () => importForm() }, "Import bookmarks"),
        h("button", { type: "button", onclick: () => { location.href = "/api/export"; } }, "Download backup")))),
  ];
}
export const APP_TOOLS = [{ id: "data", title: "Import and backup", words: "import backup export bookmarks bookmarklet save", build: dataPage }];

