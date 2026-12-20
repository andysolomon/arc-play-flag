/**
 * Typed registry pairing each TLA+ formal model with the source files it verifies.
 * `scripts/check-model-drift.ts` enforces that protocol changes stay in step with these models.
 */
export interface ModelWatch {
  readonly name: string;
  readonly model: string;
  readonly watches: readonly string[];
}

export const MODEL_WATCHES: readonly ModelWatch[] = [
  {
    name: "account-push",
    model: "verification/account-push",
    watches: ["lib/account/sync.ts", "lib/account/state.ts", "lib/account/store.ts"],
  },
  {
    name: "org-push",
    model: "verification/org-push",
    watches: ["lib/org/sync.ts", "lib/org/teams.ts", "lib/org/api.ts"],
  },
] as const;
