------------------------------- MODULE Owners -------------------------------
\* Who owns an organization, while members hand it on, remove, leave and re-scope at once
\* (lib/org/store.ts). Each request is one transaction in Postgres at its default isolation,
\* read committed. Each SQL statement is one step, because the code awaits each one and another
\* request can run between them.
\*
\* What read committed means here, as Postgres does it:
\*  - a plain select sees what is committed when it runs, and the request's own writes;
\*  - update, delete and select ... for update take the row's lock, wait while another request
\*    holds it, and then act on the newest committed version of the row: a row deleted meanwhile
\*    is skipped, without an error;
\*  - locks are let go, and writes seen by others, only at commit or rollback.
EXTENDS Naturals, FiniteSets

CONSTANTS MaxRun   \* how many requests run in all, in any order and overlap

Coaches == {"O", "A", "B", "C"}
Rows == Coaches \cup {"org"}   \* a membership row for each coach, and the orgs row
Roles == {"owner", "admin", "member"}

\* The requests. by: the coach signed in; to: the coach the request is about.
Req == [t1 |-> [op |-> "transfer", by |-> "O", to |-> "B"],  \* O hands the organization to B
        t2 |-> [op |-> "transfer", by |-> "O", to |-> "C"],  \* O hands it to C (a second tab, a second click)
        tB |-> [op |-> "transfer", by |-> "B", to |-> "C"],  \* B, once owner, hands it on to C
        rm |-> [op |-> "remove",   by |-> "A", to |-> "B"],  \* admin A removes B
        lv |-> [op |-> "leave",    by |-> "B", to |-> "B"],  \* B leaves
        st |-> [op |-> "set",      by |-> "A", to |-> "B"]]  \* admin A makes B an admin
Reqs == DOMAIN Req

Done == {"ok", "refused403", "refused404", "refused409", "aborted"}

VARIABLES
  role,      \* memberships.role as committed, "none" for no row
  owner,     \* orgs.owner as committed
  pc,        \* the statement each request waits to run: "idle" before it starts, or how it ended
  wr,        \* each request's own uncommitted role writes, "keep" where it wrote nothing
  ownerW,    \* each request's own uncommitted orgs.owner, "keep" when it wrote none
  lock,      \* who holds each row's lock: a request, or "free"
  rescoped   \* ghost: coaches an admin's re-scope turned from owner into admin. No code keeps it

vars == <<role, owner, pc, wr, ownerW, lock, rescoped>>

Init ==
  /\ role = [c \in Coaches |-> CASE c = "O" -> "owner" [] c = "A" -> "admin" [] OTHER -> "member"]
  /\ owner = "O"
  /\ pc = [r \in Reqs |-> "idle"]
  /\ wr = [r \in Reqs |-> [c \in Coaches |-> "keep"]]
  /\ ownerW = [r \in Reqs |-> "keep"]
  /\ lock = [x \in Rows |-> "free"]
  /\ rescoped = {}

\* What request r reads of coach c's role: its own write, else what is committed.
View(r, c) == IF wr[r][c] # "keep" THEN wr[r][c] ELSE role[c]
Started == {r \in Reqs : pc[r] # "idle"}
Free(r, x) == lock[x] \in {"free", r}
\* Taking a row's lock: only a row that is there is locked.
Take(r, x) == lock' = IF x = "org" \/ View(r, x) # "none" THEN [lock EXCEPT ![x] = r] ELSE lock
Release(r) == [x \in Rows |-> IF lock[x] = r THEN "free" ELSE lock[x]]
\* A request that throws: postgres.js rolls the transaction back.
Rollback(r, how) ==
  /\ pc' = [pc EXCEPT ![r] = how]
  /\ wr' = [wr EXCEPT ![r] = [c \in Coaches |-> "keep"]]
  /\ ownerW' = [ownerW EXCEPT ![r] = "keep"]
  /\ lock' = Release(r)
Goto(r, s) == pc' = [pc EXCEPT ![r] = s]

\* transferOwner, removeMember and leaveOrg: select the orgs row for update, their first statement.
\* It waits while another request holds the row, so these requests run one at a time.
LockOrg(r) ==
  /\ pc[r] = "idle" /\ Req[r].op # "set" /\ Cardinality(Started) < MaxRun
  /\ Free(r, "org")
  /\ Take(r, "org") /\ Goto(r, "readCaller")
  /\ UNCHANGED <<role, owner, wr, ownerW, rescoped>>

\* membership() and requireAdmin(): the caller's own row, a plain select. setMember's first statement;
\* the others' second, after LockOrg.
ReadCaller(r) ==
  LET q == Req[r] IN LET me == View(r, q.by) IN
  /\ IF q.op = "set" THEN pc[r] = "idle" /\ Cardinality(Started) < MaxRun ELSE pc[r] = "readCaller"
  /\ IF me = "none" THEN Rollback(r, "refused404")
     ELSE CASE q.op = "transfer" -> IF me # "owner" THEN Rollback(r, "refused403") ELSE (Goto(r, "readTarget") /\ UNCHANGED <<wr, ownerW, lock>>)
          []   q.op = "remove"   -> IF me \notin {"owner", "admin"} THEN Rollback(r, "refused403") ELSE (Goto(r, "readTarget") /\ UNCHANGED <<wr, ownerW, lock>>)
          []   q.op = "set"      -> IF me \notin {"owner", "admin"} THEN Rollback(r, "refused403") ELSE (Goto(r, "lockTarget") /\ UNCHANGED <<wr, ownerW, lock>>)
          []   q.op = "leave"    -> Goto(r, IF me = "owner" THEN "countMembers" ELSE "deleteSelf") /\ UNCHANGED <<wr, ownerW, lock>>
  /\ UNCHANGED <<role, owner, rescoped>>

\* transferOwner and removeMember: the target's row, a plain select.
ReadTarget(r) ==
  LET q == Req[r] IN LET t == View(r, q.to) IN
  /\ pc[r] = "readTarget"
  /\ IF t = "none" THEN Rollback(r, "refused404")
     ELSE IF q.op = "remove" /\ t = "owner" THEN Rollback(r, "refused403")
     ELSE Goto(r, IF q.op = "transfer" THEN "demoteCaller" ELSE "deleteTarget") /\ UNCHANGED <<wr, ownerW, lock>>
  /\ UNCHANGED <<role, owner, rescoped>>

\* transferOwner: update memberships set role = 'admin' where coach = the caller.
DemoteCaller(r) ==
  LET me == Req[r].by IN
  /\ pc[r] = "demoteCaller" /\ Free(r, me)
  /\ wr' = IF View(r, me) # "none" THEN [wr EXCEPT ![r][me] = "admin"] ELSE wr
  /\ Take(r, me) /\ Goto(r, "promote")
  /\ UNCHANGED <<role, owner, ownerW, rescoped>>

\* transferOwner: update memberships set role = 'owner' where coach = the target.
Promote(r) ==
  LET to == Req[r].to IN
  /\ pc[r] = "promote" /\ Free(r, to)
  /\ wr' = IF View(r, to) # "none" THEN [wr EXCEPT ![r][to] = "owner"] ELSE wr
  /\ Take(r, to) /\ Goto(r, "setOrgOwner")
  /\ UNCHANGED <<role, owner, ownerW, rescoped>>

\* transferOwner: update orgs set owner = the target.
SetOrgOwner(r) ==
  /\ pc[r] = "setOrgOwner" /\ Free(r, "org")
  /\ ownerW' = [ownerW EXCEPT ![r] = Req[r].to]
  /\ Take(r, "org") /\ Goto(r, "commit")
  /\ UNCHANGED <<role, owner, wr, rescoped>>

\* removeMember: delete from memberships where coach = the target.
DeleteTarget(r) ==
  LET to == Req[r].to IN
  /\ pc[r] = "deleteTarget" /\ Free(r, to)
  /\ wr' = IF View(r, to) # "none" THEN [wr EXCEPT ![r][to] = "none"] ELSE wr
  /\ Take(r, to) /\ Goto(r, "commit")
  /\ UNCHANGED <<role, owner, ownerW, rescoped>>

\* leaveOrg, as a member or admin: delete from memberships where coach = the caller.
DeleteSelf(r) ==
  LET me == Req[r].by IN
  /\ pc[r] = "deleteSelf" /\ Free(r, me)
  /\ wr' = IF View(r, me) # "none" THEN [wr EXCEPT ![r][me] = "none"] ELSE wr
  /\ Take(r, me) /\ Goto(r, "commit")
  /\ UNCHANGED <<role, owner, ownerW, rescoped>>

\* leaveOrg, as the owner: count the members, a plain select. With others in, refused. Alone, the
\* organization would be deleted: no request here leaves the owner alone, so that step is not modelled.
CountMembers(r) ==
  /\ pc[r] = "countMembers"
  /\ IF Cardinality({c \in Coaches : View(r, c) # "none"}) > 1 THEN Rollback(r, "refused409")
     ELSE Goto(r, "deleteOrg") /\ UNCHANGED <<wr, ownerW, lock>>
  /\ UNCHANGED <<role, owner, rescoped>>

\* setMember: select the target's row for update, then refuse a missing row or the owner.
LockTarget(r) ==
  LET to == Req[r].to IN LET t == View(r, to) IN
  /\ pc[r] = "lockTarget" /\ Free(r, to)
  /\ IF t = "none" THEN Rollback(r, "refused404")
     ELSE IF t = "owner" THEN Rollback(r, "refused403")
     ELSE Take(r, to) /\ Goto(r, "setRole") /\ UNCHANGED <<wr, ownerW>>
  /\ UNCHANGED <<role, owner, rescoped>>

\* setMember: update memberships set teams, heads, assists and role = 'admin', on the row it holds.
SetRole(r) ==
  LET to == Req[r].to IN
  /\ pc[r] = "setRole"
  /\ wr' = [wr EXCEPT ![r][to] = "admin"]
  /\ Goto(r, "commit")
  /\ UNCHANGED <<role, owner, ownerW, lock, rescoped>>

\* The callback returns, and postgres.js commits: the writes become everyone's and the locks go.
Commit(r) ==
  /\ pc[r] = "commit"
  /\ role' = [c \in Coaches |-> View(r, c)]
  /\ owner' = IF ownerW[r] # "keep" THEN ownerW[r] ELSE owner
  /\ rescoped' = rescoped \cup {c \in Coaches : Req[r].op = "set" /\ role[c] = "owner" /\ wr[r][c] = "admin"}
  /\ pc' = [pc EXCEPT ![r] = "ok"]
  /\ wr' = [wr EXCEPT ![r] = [c \in Coaches |-> "keep"]]
  /\ ownerW' = [ownerW EXCEPT ![r] = "keep"]
  /\ lock' = Release(r)

\* The request dies before its next statement: a timeout, a dropped connection, a deadlock the
\* server breaks. Postgres rolls it back.
Abort(r) ==
  /\ pc[r] \notin Done \cup {"idle"}
  /\ Rollback(r, "aborted")
  /\ UNCHANGED <<role, owner, rescoped>>

Next ==
  \/ \E r \in Reqs : LockOrg(r)
  \/ \E r \in Reqs : ReadCaller(r)
  \/ \E r \in Reqs : ReadTarget(r)
  \/ \E r \in Reqs : DemoteCaller(r)
  \/ \E r \in Reqs : Promote(r)
  \/ \E r \in Reqs : SetOrgOwner(r)
  \/ \E r \in Reqs : DeleteTarget(r)
  \/ \E r \in Reqs : DeleteSelf(r)
  \/ \E r \in Reqs : CountMembers(r)
  \/ \E r \in Reqs : LockTarget(r)
  \/ \E r \in Reqs : SetRole(r)
  \/ \E r \in Reqs : Commit(r)
  \/ \E r \in Reqs : Abort(r)

Spec == Init /\ [][Next]_vars

Owners == {c \in Coaches : role[c] = "owner"}

\* Promises ------------------------------------------------------------------------
\* The organization never has two owners.
NoTwoOwners == Cardinality(Owners) <= 1
\* The organization always has an owner.
NeverOwnerless == Owners # {}
\* The owner the organization names is a member, and its owner.
OwnerFieldTrue == role[owner] = "owner"
\* An admin who re-scopes a member never takes the organization from its owner.
RescopeSparesOwner == rescoped = {}
=============================================================================
