/**
 * Typed registry pairing each TLA+ formal model with the source files it verifies.
 * `scripts/check-model-drift.ts` uses this manifest directly so model-drift CI does not
 * depend on markdown skill files.
 */
export interface ModelWatch {
  readonly name: string;
  readonly model: string;
  readonly watches: readonly string[];
  readonly skill?: string;
}

export const MODEL_WATCHES: readonly ModelWatch[] = [
  {
    name: "account-push",
    model: "verification/account-push",
    watches: ["lib/account/sync.ts", "lib/account/state.ts", "lib/account/store.ts"],
    skill: ".claude/skills/verify-account-push",
  },
  {
    name: "org-push",
    model: "verification/org-push",
    watches: ["lib/org/sync.ts", "lib/org/teams.ts", "lib/org/api.ts"],
    skill: ".claude/skills/verify-org-push",
  },
] as const;
