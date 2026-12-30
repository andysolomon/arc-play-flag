---
name: project-goals
description: Priority order and verification bars for arc-play-flag subsystems.
---

# Project goals

How success is measured in arc-play-flag and what outranks what.

## Priority order

1. **Zero sync data loss** across offline edits, tabs, and shared playbooks.
2. **Fast, intuitive 5v5 flag-football play design** verified by real E2E journeys.
3. **Clean CI and merge queue velocity** with zero model drift.

## Subsystem verification bars

| Subsystem | Verification bar |
|---|---|
| Core app & API | `bun run lint && bun run typecheck && bun test && bun run build` passes. |
| Sync protocols | `bun run scripts/check-model-drift.ts` and `bun run verify:models` pass (`.claude/skills/formal-arc-play-flag`). |
| User-visible flows | `e2e/journeys/*.journey.ts` passes against local services (`bun run test:e2e:local`). |
| Infra & ADRs | `docker compose config --quiet` and `bun run scripts/check-adr-ids.ts` pass. |

## Out of scope

- Post-hoc mocked unit test padding that duplicates E2E journey coverage.
