/* test-node.js — the entry point a checker looks for.
 *
 * The package is ESM (`"type": "module"`), so this file is ESM: a CommonJS runner here dies on
 * `require is not defined`.
 *
 * The suites are written against `node:test`, which prints TAP — `# pass 7`, `# fail 0` — and not
 * the `N/M assertions passed` shape the rest of the fleet uses. So this reads TAP, adds the counts
 * up and prints the fleet's shape, which is what makes the number the README states checkable.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITES = ["codec.test.js", "fountain.test.js", "pipeline.test.js", "predict.test.js", "stream.test.js"];
let passed = 0, failed = 0, broke = 0;

for (const name of SUITES) {
  const run = spawnSync(process.execPath, [path.join(HERE, "tests", name)], { encoding: "utf8", timeout: 300000 });
  const out = String(run.stdout || "") + String(run.stderr || "");
  const p = /^# pass (\d+)$/m.exec(out);
  const f = /^# fail (\d+)$/m.exec(out);
  if (p) passed += Number(p[1]); else broke++;
  if (f) failed += Number(f[1]);
  if (run.status !== 0) {
    broke++;
    console.error(name + " exited " + run.status);
    console.error(out.trim().split("\n").slice(-3).join("\n"));
  }
}
console.log("\n" + passed + " passed, " + (failed + broke) + " failed");
process.exit(failed === 0 && broke === 0 ? 0 : 1);
