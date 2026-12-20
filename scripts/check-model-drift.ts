/**
 * A formal model only protects the code it still describes. `verification/models.ts` names
 * each model directory and the protocol files it mirrors; a PR that changes a watched file
 * without touching its model directory (or `verification/models.ts`, or its optional skill
 * directory when present) fails here.
 *
 *   BASE=<sha> HEAD=<sha> bun run scripts/check-model-drift.ts
 */
import { existsSync } from "node:fs";
import { MODEL_WATCHES } from "../verification/models";

const { BASE, HEAD } = process.env;
if (!BASE || !HEAD) throw new Error("BASE and HEAD are required");

const diff = Bun.spawnSync(["git", "diff", "--name-only", `${BASE}...${HEAD}`]);
if (diff.exitCode !== 0) throw new Error(diff.stderr.toString());
const changed = diff.stdout.toString().split("\n").filter(Boolean);

let failed = false;
for (const entry of MODEL_WATCHES) {
  if (!existsSync(entry.model)) {
    console.error(`::error::model directory ${entry.model} listed in verification/models.ts does not exist`);
    failed = true;
    continue;
  }
  const touched = changed.filter((f) => entry.watches.includes(f));
  const kept = changed.some(
    (f) =>
      f.startsWith(`${entry.model}/`) ||
      f === "verification/models.ts" ||
      (entry.skill !== undefined && existsSync(entry.skill) && f.startsWith(`${entry.skill}/`)),
  );
  if (touched.length > 0 && !kept) {
    console.error(
      `::error::${touched.join(", ")} changed but ${entry.model} did not: update the TLA+ model and run \`bun run verify:models ${entry.model}\`, or update verification/models.ts to record it still matches`,
    );
    failed = true;
  }
}
if (!failed) console.log("Every changed protocol file kept its model in step.");
process.exit(failed ? 1 : 0);
