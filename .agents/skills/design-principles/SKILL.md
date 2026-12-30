---
name: design-principles
description: Durable tradeoffs, defaults, and hard invariants for arc-play-flag.
---

# Design principles

Settle tradeoffs in arc-play-flag without asking the user.

## Hard invariants

- **Never write unit tests after code.** Write down failure modes before coding; prefer E2E journeys (`e2e/journeys/*.journey.ts`) for user-visible features.
- **Sync models stay in lockstep.** Any protocol change must update its TLA+ model and pass `scripts/check-model-drift.ts` and `bun run verify:models`.
- **Fail-closed checks.** Lint, typecheck, ADR checks, attribution checks, and `merge_group` CI must pass with zero warnings ignored.
- **No self-review on protocol or sync changes.** Independent model review required before landing core sync edits.

## Ranked tradeoffs

1. **Sync correctness and conflict safety** over feature speed.
2. **End-to-end user journeys** over mocked unit tests.
3. **Simple Next.js + Bun modules** over premature abstractions.

## Defaults

- Use Bun for installs, scripts, and tests (`bun run lint`, `bun run typecheck`, `bun test`, `bun run test:e2e`, `bun run verify:models`).
