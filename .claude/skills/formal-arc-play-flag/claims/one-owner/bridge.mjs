#!/usr/bin/env bun
// Runs the real transferOwner, removeMember, leaveOrg and setMember (lib/org/store.ts) on Postgres beside the
// model Owners.tla, along every walk TLC found. Each SQL statement the code sends waits at a gate until the walk
// reaches its step, so the walk decides the order. After each step the bridge compares what is committed, which
// rows are locked, and where each request is (the statement it waits to send, or how it ended) with the model.
//
// The other direction: the model holds a statement back only while another request holds its row's lock. The
// bridge checks every lock with SELECT ... FOR UPDATE NOWAIT from a connection of its own, so a statement the
// model holds back would wait in Postgres too, and one it lets go would not.
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plugin } from 'bun';

const root = process.env.CODE_ROOT;
// Its own variable, never DATABASE_URL: the bridge makes and drops schemas, which no shared database should see.
const url = process.env.FORMAL_DATABASE_URL || 'postgres://postgres:local-only@127.0.0.1:55432/arc_play_flag';
process.env.DATABASE_URL = url; // for lib/db/sql.ts, in this process only
const ORG = 'org1';
const WORKERS = Number(process.env.BRIDGE_WORKERS || 8);
const WAIT_MS = 3000;

// The main process: share the walks among workers, each a process with its own connection pool and schema.
if (process.argv[2] !== '--worker') {
  const children = [];
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { for (const c of children) c.kill(); process.exit(2); });
  for (let i = 0; i < WORKERS; i++) children.push(Bun.spawn(['bun', import.meta.path, '--worker', String(i), String(WORKERS)], { cwd: process.cwd(), env: process.env, stdout: 'pipe', stderr: 'pipe' }));
  const outs = await Promise.all(children.map(async (c) => ({ out: await new Response(c.stdout).text(), err: await new Response(c.stderr).text(), code: await c.exited })));
  const crashed = outs.find((o) => o.code !== 0 && o.code !== 1);
  if (crashed) { console.error(crashed.out, crashed.err); process.exit(2); }
  const differ = outs.filter((o) => o.code === 1);
  const total = outs.reduce((n, o) => n + Number(/compared (\d+)/.exec(o.out)?.[1] ?? 0), 0);
  for (const o of differ) o.out = o.out.replace(/^compared \d+\n/, '');
  if (differ.length > 0) { console.log(`differ ${differ.length} (workers that stopped at a difference) of ${total} steps compared. The first:\n${differ[0].out.trim()}`); process.exit(1); }
  const walks = outs.reduce((n, o) => n + Number(/in (\d+) walks/.exec(o.out)?.[1] ?? 0), 0);
  console.log(`compared ${total} steps of transferOwner, removeMember, leaveOrg and setMember on Postgres, in ${walks} walks`);
  process.exit(0);
}

const [, , , me, of] = process.argv.map((a, i) => (i >= 3 ? Number(a) : a));
const schema = `owners_w${me}`;

// The real postgres.js, from the code's own folder; the code gets it through the gate below.
const real = (await import(join(root, 'node_modules/postgres/src/index.js'))).default;
const als = new AsyncLocalStorage();

/** A statement as the bridge names it: what it does, and to whose row. */
function label(text, values, rec) {
  const who = values.find((v) => typeof v === 'string' && rec.coaches.includes(v));
  if (/^\s*select id from orgs/.test(text)) return /for update/.test(text) ? 'lock org' : 'select org';
  if (/for update/.test(text)) return `lock membership ${who}`;
  if (/^\s*select \* from memberships/.test(text)) return `select membership ${who}`;
  if (/select count\(\*\)::int as n from memberships/.test(text)) return 'count members';
  if (/update memberships set role = 'admin'/.test(text)) return `make admin ${who}`;
  if (/update memberships set role = 'owner'/.test(text)) return `make owner ${who}`;
  if (/update memberships set teams/.test(text)) return `set role ${who} ${values.find((v) => ['owner', 'admin', 'member'].includes(v))}`;
  if (/update orgs set owner/.test(text)) return `orgs.owner = ${who}`;
  if (/delete from memberships/.test(text)) return `delete membership ${who}`;
  if (/delete from orgs/.test(text)) return 'delete org';
  return `another statement: ${text.replace(/\s+/g, ' ').slice(0, 80)}`;
}

/** The transaction handle the code gets: each statement waits at its request's gate, then runs. */
function gated(tx, rec) {
  return new Proxy(tx, {
    apply(target, self, args) {
      const [strings, ...values] = args;
      if (!Array.isArray(strings) || !strings.raw) return Reflect.apply(target, self, args);
      return rec.gate(label(strings.join('?'), values, rec)).then(() => Reflect.apply(target, self, args));
    },
  });
}

/**
 * postgres() as sql.ts calls it: the real client, on this worker's schema. Its statements wait at the request's gate,
 * in a transaction or not, and begin() gates the commit too.
 */
function postgres(u, options) {
  const client = real(u, { ...options, connection: { ...options?.connection, search_path: schema } });
  const mine = () => { const rec = als.getStore(); if (!rec) throw new Error('a statement outside any request of the walk'); return rec; };
  return new Proxy(client, {
    apply(target, self, args) { return Reflect.apply(gated(target, mine()), self, args); },
    get(target, key) {
      if (key !== 'begin') return Reflect.get(target, key);
      return (run) => target.begin(async (tx) => {
        const rec = mine();
        const out = await run(gated(tx, rec));
        await rec.gate('commit');
        return out;
      });
    },
  });
}
plugin({ name: 'gate postgres', setup(b) { b.module('postgres', () => ({ exports: { default: postgres }, loader: 'object' })); } });

const { transferOwner, removeMember, leaveOrg, setMember } = await import(join(root, 'lib/org/store.ts'));
const { OrgError } = await import(join(root, 'lib/org/http.ts'));
const probe = real(url, { max: 1, prepare: false, onnotice: () => undefined });

// The requests, read from the spec so the two can't drift apart.
const spec = readFileSync(process.env.SPEC, 'utf8');
const Req = Object.fromEntries([...spec.matchAll(/(\w+) \|-> \[op \|-> "(\w+)",\s+by \|-> "(\w)", to \|-> "(\w)"\]/g)].map(([, id, op, by, to]) => [id, { op, by, to }]));
const user = (id) => ({ id, name: `Coach ${id}`, email: null, imageUrl: null });
const call = { transfer: (q) => transferOwner(user(q.by), ORG, q.to), remove: (q) => removeMember(user(q.by), ORG, q.to), leave: (q) => leaveOrg(user(q.by), ORG), set: (q) => setMember(user(q.by), ORG, q.to, { teams: null, heads: [], assists: [] }, 'admin') };

const edges = readFileSync(process.env.EDGES, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const walks = readFileSync(process.env.WALKS, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((_, i) => i % of === me);
const coaches = Object.keys(edges[0].from.role);
const migration = readFileSync(join(root, 'db/migrations/001-organizations.sql'), 'utf8');
await probe.unsafe(`drop schema if exists ${schema} cascade; create schema ${schema}; set search_path to ${schema}; ${migration}`);

/** The statement the model says a request waits to send, as label() names the code's. */
function expected(pc, q) {
  return {
    lockOrg: 'lock org', readCaller: `select membership ${q.by}`, readTarget: `select membership ${q.to}`, lockTarget: `lock membership ${q.to}`,
    demoteCaller: `make admin ${q.by}`, promote: `make owner ${q.to}`, setOrgOwner: `orgs.owner = ${q.to}`,
    deleteTarget: `delete membership ${q.to}`, deleteSelf: `delete membership ${q.by}`, countMembers: 'count members',
    setRole: `set role ${q.to} admin`, deleteOrg: 'delete org', commit: 'commit',
  }[pc] ?? pc;
}

class Differ extends Error {}
const ABORT = 'the walk aborts this request';

/** One request of a walk: where its code waits, and how it ended. */
function request(id) {
  const rec = { id, q: Req[id], coaches, waiting: null, ended: null, wake: null };
  rec.gate = (name) => new Promise((release, fail) => { rec.waiting = { name, release, fail }; rec.wake?.(); });
  rec.next = () => new Promise((done) => { rec.wake = done; });
  rec.start = () => als.run(rec, () => call[rec.q.op](rec.q)).then(
    () => { rec.ended = 'ok'; },
    (e) => { rec.ended = e instanceof OrgError ? `refused${e.status}` : e?.message === ABORT ? 'aborted' : `threw ${e?.message}`; },
  ).finally(() => { rec.waiting = null; rec.wake?.(); });
  return rec;
}
async function settle(rec, what) {
  const ev = rec.next();
  what();
  const timer = new Promise((r) => setTimeout(() => r('late'), WAIT_MS));
  if ((await Promise.race([ev, timer])) === 'late') throw new Differ(`${rec.id}: the code did nothing for ${WAIT_MS} ms after ${rec.waiting?.name ?? 'its start'}, where the model takes the step: a lock the model does not have`);
  rec.wake = null;
}

async function seed(s) {
  const rows = coaches.filter((c) => s.role[c] !== 'none').map((c) => `('${ORG}', '${c}', 'Coach ${c}', '${s.role[c]}', null)`);
  await probe.unsafe(`delete from ${schema}.orgs; insert into ${schema}.orgs (id, name, owner) values ('${ORG}', 'Org', '${s.owner}');
    insert into ${schema}.memberships (org, coach, name, role, teams) values ${rows.join(', ')}`).simple();
}
/**
 * The code's state in the model's words: what is committed, which rows are locked, where each request is.
 * A row that SKIP LOCKED leaves out is one another transaction holds: an update, a delete or a select for update
 * of it would wait there. One round trip, rolled back, so the probe holds nothing after.
 */
async function observe(recs) {
  const [, rows, [org], free, orgFree] = await probe.unsafe(`begin;
    select coach, role from ${schema}.memberships where org = '${ORG}';
    select owner from ${schema}.orgs where id = '${ORG}';
    select coach from ${schema}.memberships where org = '${ORG}' for update skip locked;
    select id from ${schema}.orgs where id = '${ORG}' for update skip locked;
    rollback`).simple();
  const role = Object.fromEntries(coaches.map((c) => [c, rows.find((r) => r.coach === c)?.role ?? 'none']));
  const lock = { org: !!org && orgFree.length === 0 };
  for (const c of coaches) lock[c] = role[c] !== 'none' && !free.some((r) => r.coach === c);
  const at = Object.fromEntries(Object.keys(Req).map((r) => [r, !recs[r] ? 'idle' : recs[r].ended ?? recs[r].waiting?.name ?? 'running, at no gate']));
  return { role, owner: org?.owner ?? 'no organization', lock, at };
}
const modelView = (s) => ({
  role: s.role, owner: s.owner,
  lock: Object.fromEntries(Object.entries(s.lock).map(([x, h]) => [x, h !== 'free'])),
  at: Object.fromEntries(Object.entries(s.pc).map(([r, pc]) => [r, expected(pc, Req[r])])),
});

let compared = 0;
const canon = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
async function walk(path) {
  const recs = {};
  const first = edges[path[0]].from;
  await seed(first);
  const start = await observe(recs);
  compared++;
  if (!same(start, modelView(first))) throw new Differ(`at the start\n  code:  ${JSON.stringify(canon(start))}\n  model: ${JSON.stringify(canon(modelView(first)))}`);
  for (const n of path) {
    const { action, from, to } = edges[n];
    const r = Object.keys(Req).find((x) => from.pc[x] !== to.pc[x]);
    if (from.pc[r] === 'idle') { recs[r] = request(r); await settle(recs[r], () => recs[r].start()); }
    const rec = recs[r];
    const want = expected(from.pc[r] === 'idle' ? (Req[r].op === 'set' ? 'readCaller' : 'lockOrg') : from.pc[r], Req[r]);
    if (rec.waiting?.name !== want) throw new Differ(`${action} ${r}: the code waits to send "${rec.waiting?.name ?? rec.ended}", the model's next step is "${want}"`);
    const w = rec.waiting;
    await settle(rec, action === 'Abort' ? () => w.fail(new Error(ABORT)) : () => w.release());
    const got = await observe(recs);
    compared++;
    if (!same(got, modelView(to))) throw new Differ(`after ${action} ${r} (step ${path.indexOf(n) + 1} of the walk, edge ${n})\n  code:  ${JSON.stringify(canon(got))}\n  model: ${JSON.stringify(canon(modelView(to)))}`);
  }
  // A difference throws out of here and ends the worker, and with it every open transaction.
  // Whatever is still open ends here, so the next walk starts clean.
  for (const rec of Object.values(recs)) if (!rec.ended) await settle(rec, () => rec.waiting.fail(new Error(ABORT)));
}

let found = null;
try {
  for (const path of walks) await walk(path);
} catch (e) {
  if (!(e instanceof Differ)) throw e;
  found = e;
}
if (found) { console.log(`compared ${compared}\ndiffer 1\n${found.message}`); process.exit(1); }
await probe.unsafe(`drop schema if exists ${schema} cascade`);
console.log(`compared ${compared} in ${walks.length} walks`);
process.exit(0);
