// Fast sanity check (a second or two). Run before the slower suites.
// Usage: node tools/check.mjs
// Every js/*.js file and inline <script> in index.html parses (compiled, not run),
// and every script/style/image the page references exists.
// Exits 1 and lists the problems, or prints "check: OK".
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { Script } from "node:vm";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];
const parse = (code, filename) => {
  try { new Script(code, { filename }); }
  catch (e) { problems.push(`${filename} does not parse: ${e.message}\n${(e.stack || "").split("\n").slice(0, 3).join("\n")}`); }
};

for (const f of readdirSync(join(root, "js")).filter(f => f.endsWith(".js")))
  parse(readFileSync(join(root, "js", f), "utf8"), `js/${f}`);

const html = readFileSync(join(root, "index.html"), "utf8");
[...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
  .forEach(([, code], i) => parse(code, `index.html <script #${i + 1}>`));

for (const [, ref] of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
  const path = ref.split(/[?#]/)[0];
  if (path && !/^(https?:|mailto:|data:|\/\/|#)/.test(ref) && !existsSync(join(root, path)))
    problems.push(`index.html references a missing file: ${path}`);
}

try { JSON.parse(readFileSync(join(root, "data", "decks.json"), "utf8")); }
catch (e) { problems.push(`data/decks.json is not valid JSON: ${e.message}`); }

if (problems.length) {
  console.error(`check: ${problems.length} problem(s)\n- ` + problems.join("\n- "));
  process.exit(1);
}
console.log("check: OK");
