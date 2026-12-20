// The claim's states and steps as an admin of the organization sees them. Words only: what breaks comes from TLC.
const owners = (v) => Object.keys(v.role).filter((c) => v.role[c] === 'owner');

const state = (v) => {
  const o = owners(v);
  if (o.length === 0) return 'Nobody owns it';
  if (o.length > 1) return `${o.join(' and ')} both own it; it names ${v.owner}`;
  if (v.role[v.owner] !== 'owner') return `${o[0]} owns it, but it names ${v.owner}`;
  return `${o[0]} owns it`;
};

// The requests of Owners.tla, in words.
const req = {
  t1: ['O hands it to B', 'O', 'B'], t2: ['O hands it to C', 'O', 'C'], tB: ['B hands it to C', 'B', 'C'],
  rm: ['A removes B', 'A', 'B'], lv: ['B leaves', 'B', 'B'], st: ['A makes B an admin', 'A', 'B'],
};
const request = (from, to) => Object.keys(from.pc).find((r) => from.pc[r] !== to.pc[r]);

const step = (action, from, to) => {
  const r = request(from, to);
  const [what, by, them] = req[r];
  const gone = r.startsWith('t') && to.role[them] !== 'owner';
  return {
    LockOrg: `${what}: the server locks the organization, so others wait`,
    ReadCaller: `${what}: the server checks who asks`,
    ReadTarget: `${what}: the server reads ${them}'s role`,
    LockTarget: `${what}: the server locks ${them}'s row and reads it`,
    DemoteCaller: `${what}: ${by} is made an admin, not yet saved`,
    Promote: `${what}: ${them} is made the owner, not yet saved`,
    SetOrgOwner: `${what}: the organization is set to name ${them}, not yet saved`,
    DeleteTarget: `${what}: ${them}'s row is deleted, not yet saved`,
    DeleteSelf: `${what}: ${by}'s row is deleted, not yet saved`,
    CountMembers: `${what}: the server counts the members`,
    SetRole: `${what}: ${them} is made an admin, not yet saved`,
    Commit: gone ? `${what}, who has left by then, and it still goes through` : `${what}, and it goes through`,
    Abort: `${what}: the request dies, and nothing is saved`,
  }[action];
};

const group = (v) => (owners(v).length === 1 && v.role[v.owner] === 'owner' ? 'one owner' : null);

export const charts = [
  { title: 'Who owns the organization', state, step, group, colors: { 'one owner': 'teal' } },
];
