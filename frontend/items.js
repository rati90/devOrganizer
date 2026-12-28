// What a link is and how it opens. Used by the rows, the forms and the search.
import { ENVS, ICONS, TYPE_ONE, isWeb, pycharmLink, remotePage, shortUrl, state } from "./core.js";

export function icon(type) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "icon");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", TYPE_ONE[type] || type);
  path.setAttribute("d", ICONS[type]);
  svg.append(path);
  return svg;
}

export const isRequest = (item) => item.type === "api" && isWeb(item.url);
// Code: a folder on this Mac, a Git remote, or both. With only a folder, url repeats it.
export const isCode = (item) => item.type === "repo" && (item.path || (!isWeb(item.url) && remotePage(item.url)));
export const remoteOf = (item) => (item.url === item.path ? "" : item.url);
const canOpen = (url) => isWeb(url) || /^tg:/i.test(url);

// Where a click leads, or null for something that can only be copied (db.host:5432).
export function destination(item) {
  if (isRequest(item)) return { href: `#/r/${item.id}` }; // there it can be changed and sent
  if (isCode(item)) return item.path ? { href: pycharmLink(item.path) } : { href: remotePage(item.url), newTab: true };
  return canOpen(item.url) ? { href: item.url, newTab: true } : null;
}
// Its address in a readable form, one or two lines; nothing that only repeats the title.
export function whereabouts(item) {
  const remote = remoteOf(item);
  return [item.path && item.path.replace(/^\/(Users|home)\/[^/]+/, "~"), remote && shortUrl((isCode(item) && remotePage(remote)) || remote)]
    .filter((line) => line && line !== item.title);
}
// Same title and type in different environments belong on one row.
export function mergeEnvs(items) {
  const rows = [];
  for (const item of items) {
    const twin = !isCode(item) && rows.find((r) => !isCode(r[0]) && r[0].title.toLowerCase() === item.title.toLowerCase() && r[0].type === item.type && r.every((i) => i.env !== item.env));
    if (twin) twin.push(item); else rows.push([item]);
  }
  const order = Object.keys(ENVS);
  return rows.map((r) => r.sort((a, b) => order.indexOf(a.env) - order.indexOf(b.env)));
}

// What is archived, a whole project or one link, is kept but stays out of the board, the panel and the lists.
export const activeProjects = () => state.projects.filter((p) => !p.archived);
export const archivedProjects = () => state.projects.filter((p) => p.archived);
export const activeItems = () => {
  const away = new Set(archivedProjects().map((p) => p.id));
  return state.items.filter((i) => !i.archived && !away.has(i.project_id));
};
// The links of a project (null: the inbox) that are in use, and the ones folded away.
export const itemsIn = (projectId) => state.items.filter((i) => i.project_id === projectId && !i.archived);
export const archivedIn = (projectId) => state.items.filter((i) => i.project_id === projectId && i.archived);

export const areas = () => {
  const map = new Map();
  for (const p of activeProjects()) {
    const area = p.area || "Other";
    if (!map.has(area)) map.set(area, []);
    map.get(area).push(p);
  }
  return map;
};
// Where the moved links land. all: ids in their present order; anchor: { ids, side } of the row they were dropped next to.
export function reorder(all, moved, anchor) {
  const rest = all.filter((id) => !moved.includes(id));
  const at = anchor ? Math.min(...anchor.ids.map((id) => rest.indexOf(id)).filter((n) => n >= 0)) : Infinity;
  if (anchor && at === Infinity) return all; // dropped on itself
  const place = at === Infinity ? rest.length : at + (anchor.side === "after" ? 1 : 0);
  return [...rest.slice(0, place), ...moved, ...rest.slice(place)];
}
export const inbox = () => itemsIn(null);

