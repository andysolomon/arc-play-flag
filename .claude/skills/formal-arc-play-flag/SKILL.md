---
name: formal-arc-play-flag
description: Checks arc-play-flag's formal claims against the real code. With TLA+, that an organization always has exactly one owner, whatever hand-ons, removals, leaves and re-scopes run at once in Postgres (lib/org/store.ts). Use after a change to transferOwner, removeMember, leaveOrg, setMember, membership, transact or the organizations migration, when a claim is stale, or before promising that an organization can't lose its owner or gain a second.
---

# Formal claims of arc-play-flag

Run from the repository root.

```bash
bun install
docker compose up --detach --wait postgres   # the bridge's database, on 127.0.0.1:55432
F=.claude/skills/formal-arc-play-flag/scripts/formal.mjs
node $F setup tla        # TLC and Java, pinned, in ~/.cache/arc-formal. Once per machine
node $F verify           # everything, about 7 minutes
```

| Claim | Promise | Checked with |
|---|---|---|
| `one-owner` | An organization always has exactly one owner, a member it names as its owner, whatever hand-ons, removals, leaves and re-scopes happen at once. | TLA+: every order of the SQL statements of any three of six requests among four coaches, at read committed, compared step by step with the real `transferOwner`, `removeMember`, `leaveOrg` and `setMember` on Postgres |

Today the code breaks this promise. `verify` exits 0 and its verdict says `the code breaks the promise: 3 known finding(s)`: two owners after two hand-ons at once, and no owner when the coach being handed the organization leaves or is removed in the same moment. Each check reads the role with a plain `select` and acts on it later. Only `setMember`, which reads with `for update`, keeps its promise (`RescopeSparesOwner`). Once the code is fixed, `verify` fails with `listed as a finding and now holds`: remove the finding from `claims/one-owner/claim.json` and add a break that undoes the fix.

`node $F show` prints what each claim assumes and leaves out. Read that before you repeat a promise to anyone. `node $F chart one-owner` draws who owns the organization, step by step, with each bug's shortest path.

## The bridge

`claims/one-owner/bridge.mjs` runs under Bun. It swaps the `postgres` package for the real one wrapped so that each statement the code sends waits until the walk reaches its step, then compares what is committed, which rows are locked (`FOR UPDATE SKIP LOCKED` from a connection of its own) and where each request is with the model. It uses the database in `FORMAL_DATABASE_URL`, else the compose one, and never `DATABASE_URL`: it makes and drops the schemas `owners_w0` to `owners_w7`. Point it only at a database you can throw away.

## After a change

```bash
node $F check                 # needs no tools: which claims the change made stale
node $F verify one-owner
```

- The bridge fails: the code no longer does what was checked. The output has the step, what the code did and what the model says, and the statement each request waits to send.
- `STALE`: read the diff it names. Update the model, the map and the bridge if they no longer describe the code, run `verify`, then `node $F sync one-owner`. Sync only what you confirmed.
- A property fails in the model: a counterexample, as steps with the code they stand for. Replay it on the code. Don't weaken the property.
- A new writer of `memberships.role` or `orgs.owner`, or a new request that removes a member, is not in the model: add it to `Req` in `Owners.tla` and to the bridge's `call`.

A break's `find` text must be in the code once. When the code around it changes, write the break again so that it makes the same mistake.

## Limits

Four coaches and three requests at a time. The owner leaving alone (which deletes the organization), joining, deleting the organization, grants and team writes are not modelled. Postgres runs in Docker on this machine, not Neon or the Oracle VM, at the same isolation level.
