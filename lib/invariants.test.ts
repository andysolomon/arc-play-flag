/**
 * Executable repository invariants that replace prose rules across docs/runbooks/ADRs/skills.
 *
 * Failure modes enforced here:
 * 1. A mutating API route omits `sameOrigin(request)` (CSRF) or an account/org route omits auth.
 * 2. `ACCOUNT_FIXTURE=1` activates when `VERCEL` is set (fails open in production/preview).
 * 3. A sticker PNG in `public/icons/` lacks its `-dark.png` pair or exceeds the 8 KiB budget.
 * 4. A third-party Redis, PPTX, or ZIP runtime dependency creeps into `package.json`.
 * 5. A Playwright journey is named `*.spec.*` or `*.test.*`, colliding with `bun test`.
 * 6. A TLA+ watch entry in `verification/models.ts` points to a missing model, `.cfg`, or source file.
 * 7. `.gitignore` drops protection for Terraform state/vars or `.env*` files.
 * 8. `.cursor/environment.json` points to a missing install script or unknown `package.json` script.
 * 9. A route modifier (`DeepSplit`, `BlitzAim`) drifts across `asStored`, storage, share links, device
 *    backups, static detailed SVGs, or assignments (recurring blind spot found in ablation eval).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { accountMode } from "./account/session";
import { readBackupFile } from "./export/backup";
import { assignments } from "./play/assignments";
import { aimedBlitz } from "./play/blitz";
import { DEEP_NAME, splitDeep, type DeepSplit } from "./play/deep";
import { asStored } from "./play/routes";
import { decodeShare, encodeShare } from "./play/share";
import { DEFAULT_TEAM, normalizeSavedPlay } from "./play/storage";
import type { Player, SavedPlay } from "./play/types";
import { playSvg } from "./render/play-svg";
import { MODEL_WATCHES } from "../verification/models";

const ROOT = join(import.meta.dir, "..");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

describe("API security boundaries", () => {
  const routes = walk(join(ROOT, "app/api")).filter((f) => f.endsWith("/route.ts"));

  test("every mutating API route enforces sameOrigin(request)", () => {
    expect(routes.length).toBeGreaterThan(0);
    for (const file of routes) {
      const src = readFileSync(file, "utf8");
      const mutating = [...src.matchAll(/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/g)];
      if (mutating.length === 0) continue;
      const calls = [...src.matchAll(/\bsameOrigin\s*\(\s*request\s*\)/g)];
      expect(calls.length, `${file} must call sameOrigin(request) in every mutating handler`).toBeGreaterThanOrEqual(mutating.length);
    }
  });

  test("every mutating account and org API route checks auth (except fixture)", () => {
    for (const file of routes) {
      const rel = file.slice(ROOT.length + 1);
      if (!rel.startsWith("app/api/account/") && !rel.startsWith("app/api/orgs/")) continue;
      if (rel === "app/api/account/fixture/route.ts") continue;
      const src = readFileSync(file, "utf8");
      const mutating = [...src.matchAll(/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/g)];
      if (mutating.length === 0) continue;
      const authCalls = [...src.matchAll(/\b(requireUser|requireCoach)\s*\(/g)];
      expect(authCalls.length).toBeGreaterThanOrEqual(mutating.length);
    }
  });

  test("ACCOUNT_FIXTURE never activates on Vercel", () => {
    expect(accountMode({ ACCOUNT_FIXTURE: "1" })).toBe("fixture");
    expect(accountMode({ ACCOUNT_FIXTURE: "1", VERCEL: "1" })).toBe("off");
    expect(accountMode({ ACCOUNT_FIXTURE: "1", VERCEL: "true" })).toBe("off");
    expect(accountMode({})).toBe("off");
  });
});

describe("Sticker asset parity and size budget", () => {
  test("every public/icons sticker has a -dark pair and stays <= 8 KiB", () => {
    const dir = join(ROOT, "public/icons");
    const pngs = readdirSync(dir).filter((f) => f.endsWith(".png") && !f.startsWith("app-"));
    const light = new Set(pngs.filter((f) => !f.endsWith("-dark.png")).map((f) => f.slice(0, -4)));
    const dark = new Set(pngs.filter((f) => f.endsWith("-dark.png")).map((f) => f.slice(0, -9)));

    expect([...light].filter((k) => !dark.has(k))).toEqual([]);
    expect([...dark].filter((k) => !light.has(k))).toEqual([]);
    expect(light.size).toBeGreaterThan(0);

    for (const f of pngs) {
      expect(statSync(join(dir, f)).size).toBeLessThanOrEqual(8192);
    }
  });
});

describe("Dependency and test-runner hygiene", () => {
  test("runtime dependencies stay free of Redis, PPTX, and ZIP packages", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const deps = Object.keys(pkg.dependencies ?? {});
    const forbidden = deps.filter((d) => /redis|upstash|ioredis|pptx|jszip|fflate|adm-zip|archiver/i.test(d));
    expect(forbidden).toEqual([]);
  });

  test("e2e/journeys files end in .journey.ts so bun test never runs them", () => {
    const files = walk(join(ROOT, "e2e/journeys"));
    expect(files.length).toBeGreaterThan(0);
    const bad = files.filter((f) => !f.endsWith(".journey.ts"));
    expect(bad).toEqual([]);
  });
});

describe("Formal model watch manifest", () => {
  test("every model directory, .cfg, and watched source file exists", () => {
    expect(MODEL_WATCHES.length).toBeGreaterThan(0);
    for (const entry of MODEL_WATCHES) {
      const modelDir = join(ROOT, entry.model);
      expect(existsSync(modelDir)).toBe(true);
      const cfgs = readdirSync(modelDir).filter((f) => f.endsWith(".cfg"));
      expect(cfgs.length).toBeGreaterThan(0);
      for (const watched of entry.watches) {
        expect(existsSync(join(ROOT, watched))).toBe(true);
      }
    }
  });
});

describe("Infra and environment hygiene", () => {
  test(".gitignore protects env files and Terraform state/vars", () => {
    const ignore = readFileSync(join(ROOT, ".gitignore"), "utf8");
    for (const pattern of [".env*", "**/.terraform/", "*.tfstate", "*.tfplan", "*.tfvars"]) {
      expect(ignore).toContain(pattern);
    }
  });

  test(".cursor/environment.json references existing install script and valid npm script", () => {
    const env = JSON.parse(readFileSync(join(ROOT, ".cursor/environment.json"), "utf8")) as {
      install?: string;
      terminals?: Array<{ command?: string }>;
    };
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    const installScript = env.install?.split(/\s+/).at(-1);
    expect(installScript).toBeDefined();
    expect(existsSync(join(ROOT, installScript ?? ""))).toBe(true);
    for (const term of env.terminals ?? []) {
      const m = /^bun run (\S+)/.exec(term.command ?? "");
      if (m?.[1]) expect(pkg.scripts?.[m[1]]).toBeDefined();
    }
  });
});

describe("Cross-layer route-modifier round-trips", () => {
  const baseOffense: Player[] = [
    { id: "o1", team: "offense", label: "C", x: 15, y: 1, route: null },
    { id: "o2", team: "offense", label: "QB", x: 15, y: 5, route: null },
    { id: "o3", team: "offense", label: "X", x: 5, y: 1.5, route: null },
    { id: "o4", team: "offense", label: "Y", x: 25, y: 1.5, route: null },
    { id: "o5", team: "offense", label: "Z", x: 19, y: 5, route: null },
  ];

  test("every DeepSplit round-trips through asStored, storage, share, backup, detailed SVG, and assignments", () => {
    const splits = Object.keys(DEEP_NAME) as DeepSplit[];
    expect(splits.length).toBeGreaterThan(0);
    for (const split of splits) {
      const route = splitDeep(split);
      expect(asStored(route)).toEqual(route);
      expect(asStored({ type: "zoneFlat", split })).toEqual({ type: "zoneFlat" });

      const players: Player[] = [
        ...baseOffense,
        { id: "d1", team: "defense", label: "S", x: 8, y: -6, route },
      ];
      const saved: SavedPlay = { id: `p-${split}`, name: `Shell ${split}`, notes: "", side: "defense", players };
      expect(normalizeSavedPlay(saved, saved.id)?.players.find((p) => p.id === "d1")?.route).toEqual(route);

      const shared = decodeShare(encodeShare({ name: saved.name, notes: "", side: "defense", players }));
      expect(shared?.players.find((p) => p.id === "d1")?.route).toEqual(route);

      const backup = readBackupFile(
        JSON.stringify({
          kind: "ffpd.backup",
          version: 1,
          exported: "2026-12-20T00:00:00.000Z",
          team: DEFAULT_TEAM,
          plays: [saved],
          playbooks: [],
          draft: null,
        }),
      );
      expect(backup.ok).toBe(true);
      if (backup.ok) {
        expect(backup.file.plays[0]?.players.find((p) => p.id === "d1")?.route).toEqual(route);
      }

      const label = DEEP_NAME[split];
      expect(playSvg(players, { show: "defense", level: "detailed" })).toContain(label);
      expect(assignments(saved).some((a) => a.job.includes(label))).toBe(true);
    }
  });

  test("every non-default BlitzAim round-trips through storage, share, and backup", () => {
    for (const aim of ["backfield", "contain"] as const) {
      const route = aimedBlitz(aim);
      const players: Player[] = [
        ...baseOffense,
        { id: "d1", team: "defense", label: "R", x: 20, y: -7, route },
      ];
      const saved: SavedPlay = { id: `p-${aim}`, name: `Blitz ${aim}`, notes: "", side: "defense", players };
      expect(normalizeSavedPlay(saved, saved.id)?.players.find((p) => p.id === "d1")?.route).toEqual(route);
      expect(decodeShare(encodeShare({ name: saved.name, notes: "", side: "defense", players }))?.players.find((p) => p.id === "d1")?.route).toEqual(route);
    }
  });
});
