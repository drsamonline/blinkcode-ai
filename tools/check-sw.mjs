#!/usr/bin/env node
/* check-sw.mjs — every local file the page loads is in the worker's cache list, and every entry in the
 * list exists beside the worker.
 *
 * Written after sw-kit's check was pointed at the fleet (P2-18): 12 workers cached fewer files than their
 * page loaded. The list is read the way a hand-written worker writes it — `var SHELL = [ … ]`, either
 * quote style — and the page's module graph is followed, because a <script src> is not the only file a
 * page loads.
 *
 * Exit 0 when every copy passes, 1 when one does not.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".git", "assets"]);
const LIST = /^\s*(?:var|let|const)\s+([A-Z_]{3,})\s*=\s*\[([\s\S]*?)\];/m;
/* A copy of the worker that no page loads — a build source or a stale duplicate — is not this check's
 * business. Name its directory here, relative to the repository root. */
const SW_SKIP = [];

function workers(dir, depth = 0) {
  const out = [];
  if (depth > 3) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name) && e.name !== "assets") continue;
    if (e.name === "node_modules" || e.name === ".git") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...workers(p, depth + 1));
    else if (e.name === "sw.js") out.push(dir);
  }
  return out;
}

const norm = (p) => String(p).replace(/^\.\//, "").replace(/^\//, "");

function entriesOf(source) {
  let m = LIST.exec(source);
  if (!m) {
    /* a worker that passes its list straight to addAll([ … ]) and names nothing */
    const inline = /addAll\(\s*\[([\s\S]*?)\]\s*\)/.exec(source);
    if (inline) m = [null, "addAll", inline[1]];
  }
  if (!m) return null;
  const out = [];
  const re = /"([^"]*)"|'([^']*)'/g;
  let hit;
  while ((hit = re.exec(m[2]))) out.push(hit[1] !== undefined ? hit[1] : hit[2]);
  return { name: m[1], list: out.map(norm) };
}

function refsOf(root) {
  const refs = new Set();
  const seen = new Set();
  const addRefs = (text) => {
    const re = /(?:src|href)\s*=\s*["']([^"'#?]+)["']/g;
    let hit;
    while ((hit = re.exec(text))) {
      const u = hit[1];
      if (/^(https?:|data:|mailto:|tel:|sms:|#|\/\/|javascript:)/.test(u)) continue;
      if (u.startsWith("..") || u.endsWith("/")) continue;   // outside the worker's scope, or a directory
      if (u.includes("${") || u.includes(" ")) continue;   // a template literal in a script, not a path
      refs.add(norm(u));
    }
  };
  const followImports = (file) => {
    if (seen.has(file) || !fs.existsSync(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, "utf8");
    const re = /(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g;
    let hit;
    while ((hit = re.exec(text))) {
      const spec = hit[1];
      if (!spec.startsWith(".")) continue;
      const target = path.resolve(path.dirname(file), spec);
      const rel = path.relative(root, target).split(path.sep).join("/");
      if (!rel.startsWith("..")) { refs.add(norm(rel)); followImports(target); }
    }
  };
  const index = path.join(root, "index.html");
  if (fs.existsSync(index)) {
    addRefs(fs.readFileSync(index, "utf8"));
    for (const r of [...refs]) if (/\.m?js$/.test(r)) followImports(path.join(root, r));
  }
  return refs;
}

let bad = 0;
const dirs = workers(ROOT);
if (dirs.length === 0) { console.log("no sw.js found"); process.exit(0); }
for (const dir of dirs) {
  const rel = path.relative(ROOT, dir) || ".";
  if (SW_SKIP.includes(rel)) { console.log(`skip  ${rel}/sw.js`); continue; }
  const page = path.join(dir, "index.html");
  if (!fs.existsSync(page)) {
    console.log(`note  ${rel}/sw.js — no page beside it, so nothing to check it against`);
    continue;
  }
  const source = fs.readFileSync(path.join(dir, "sw.js"), "utf8");
  const parsed = entriesOf(source);
  if (!parsed) {
    /* Nothing precached: the worker caches as the page uses things (Nived's sw-v2 does this on purpose).
     * A worker with no list is not a worker with a wrong list. */
    console.log(`note  ${rel}/sw.js — no precache list: it caches at run time`);
    continue;
  }
  const have = new Set(parsed.list);
  const refs = refsOf(dir);
  let uncached = [...refs].filter((r) => r && !have.has(r));
  /* A build with content-hashed names (index-B-QXmi97.js) cannot list them in a committed worker: the
   * name changes on every build. Such a worker caches them as the page fetches them — `cache.put` in its
   * fetch handler — so they are noted, not failed. */
  const HASHED = /[.-][A-Za-z0-9_-]{6,}\.[cm]?js$|[.-][A-Za-z0-9_-]{6,}\.css$/;
  if (uncached.length && /cache\.put\(|\.put\(/.test(source) && uncached.every((r) => HASHED.test(r))) {
    console.log(`note  ${rel}/sw.js — ${uncached.length} hashed asset(s) cached at run time`);
    uncached = [];
  }
  const gone = parsed.list.filter((e) => e && !fs.existsSync(path.join(dir, e)));
  if (uncached.length) { console.log(`FAIL  ${rel}/sw.js — the page loads what the worker does not cache: ${uncached.join(", ")}`); bad++; }
  if (gone.length) { console.log(`FAIL  ${rel}/sw.js — cached entries with no file: ${gone.join(", ")}`); bad++; }
  if (!uncached.length && !gone.length) console.log(`ok    ${rel}/sw.js — ${parsed.name}: ${refs.size} page files, all cached`);
}
process.exit(bad ? 1 : 0);
