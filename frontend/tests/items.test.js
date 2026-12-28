// Run: node --test frontend/tests/*.js
import assert from "node:assert/strict";
import test from "node:test";
import { remotePage, shortUrl } from "../core.js";
import { destination, mergeEnvs, reorder, whereabouts } from "../items.js";

const item = (props) => ({ id: 1, title: "x", type: "service", env: "", path: "", tags: [], ...props });

test("the web page of a Git remote", () => {
  assert.equal(remotePage("git@github.com:a/b.git"), "https://github.com/a/b");
  assert.equal(remotePage("ssh://git@git.corp.com:2222/a/b.git"), "https://git.corp.com/a/b");
  assert.equal(remotePage("git@git.gitlab.corp.com:team/api.git"), "https://gitlab.corp.com/team/api"); // cloned from git.gitlab, shown on gitlab
  assert.equal(remotePage("https://git.gitlab.corp.com/team/api.git"), "https://gitlab.corp.com/team/api");
  assert.equal(remotePage("db.host:5432"), null);
});
test("where a click leads", () => {
  assert.deepEqual(destination(item({ url: "https://a.com" })), { href: "https://a.com", newTab: true });
  assert.deepEqual(destination(item({ type: "api", url: "https://a.com/api" })), { href: "#/r/1" });
  assert.deepEqual(destination(item({ type: "repo", url: "git@h.com:a/b.git", path: "/My Code/b" })), { href: "pycharm://open?file=%2FMy%20Code%2Fb" });
  assert.deepEqual(destination(item({ type: "repo", url: "git@h.com:a/b.git" })), { href: "https://h.com/a/b", newTab: true });
  assert.equal(destination(item({ type: "database", url: "db.host:5432" })), null);
  assert.equal(destination(item({ url: "javascript:alert(1)" })), null);
});
test("readable addresses", () => {
  assert.deepEqual(whereabouts(item({ type: "repo", url: "/Users/me/code/b", path: "/Users/me/code/b" })), ["~/code/b"]);
  assert.deepEqual(whereabouts(item({ type: "repo", url: "git@h.com:a/b.git", path: "/Users/me/b" })), ["~/b", "h.com/a/b"]);
  assert.deepEqual(whereabouts(item({ title: "Team chat", url: "Team chat" })), []);
  assert.equal(shortUrl("https://a.com/%D0%9B%D0%9A"), "a.com/ЛК");
  assert.equal(shortUrl("https://a.com/100%"), "https://a.com/100%");
});
test("the same link in several environments shares a row", () => {
  const rows = mergeEnvs([item({ id: 1, env: "staging" }), item({ id: 2, env: "prod" }), item({ id: 3, env: "prod" }), item({ id: 4, title: "y" })]);
  assert.deepEqual(rows.map((r) => r.map((i) => i.id)), [[2, 1], [3], [4]]);
});
test("moving links inside a list", () => {
  const all = [1, 2, 3, 4];
  assert.deepEqual(reorder(all, [4], { ids: [2], side: "before" }), [1, 4, 2, 3]);
  assert.deepEqual(reorder(all, [1], { ids: [4], side: "after" }), [2, 3, 4, 1]);
  assert.deepEqual(reorder(all, [9], { ids: [3, 2], side: "before" }), [1, 9, 2, 3, 4]); // a row that holds two environments
  assert.deepEqual(reorder(all, [2, 3], { ids: [2, 3], side: "before" }), all);
  assert.deepEqual(reorder(all, [9]), [1, 2, 3, 4, 9]);
});
