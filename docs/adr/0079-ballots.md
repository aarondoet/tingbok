# ADR 0079: Ballots and the secret vote

- Status: accepted, amended by ADR 0088 (options of other plugins, the shared voting box)
- Date: 2026-12-26

## Context

`builtin:motions` records the votes on a motion, and a category judges them. Taking the vote itself was left to the room: somebody counts and types. The official plugin `tingbok:ballots` holds the vote: counted in the room, by roll call, or on people's own devices, by name or in secret. Resolutions by circulation and polls will need the same machinery later.

The secret vote is the hard part. The server must know who has voted, so that nobody votes twice, and what was voted, but must not be able to connect the two. Three facts shaped the design:

- **Two tables without a common key are not enough.** PostgreSQL keeps the number of the writing transaction with each row (`xmin`), and rows lie on disk in the order they were written. If one request marks a person as having voted and stores a vote, both are linked, also in every backup.
- **Votes cannot wait in memory to be written in random order at the end.** Several instances serve one ballot, and a restart would lose votes.
- **Encrypting the votes until the end only moves the problem.** The server holds the key, so it can link the votes while the ballot is open, and a backup from that time keeps them linked.

Tingbok also has no chair (ADR 0078): the role of an attendee is free text.

## Decision

**One plugin is the engine.** `tingbok:ballots` has the in-meeting votes and exports the engine to other plugins: open, vote, hand out papers, cast, close, cancel, and the events `ballot.opened`, `ballot.closed` and `ballot.cancelled`. A ballot has a subject, which is a motion of a protocol or a reference of another plugin. It has a fixed list of voters, a mode, an optional closing time (a keyed job) and a result. Its states are open, closed and cancelled. A unique index allows one open ballot for each subject. Every change takes the lock of the ballot's row first.

**Whoever may edit the protocol runs its votes.** The voters are those of the attendance when the ballot opens, with weights and proxies, and they stay fixed. That time goes into the motion as `time`. Whoever arrives later votes only after the ballot was cancelled and opened again.

**A secret vote uses blind signatures** (RFC 9474, RSABSSA-SHA384-PSS-Deterministic, 2048 bits):

1. Each ballot gets a key pair of its own. The private key is sealed by the host and deleted at the end.
2. The voter's browser makes a random token for each vote and blinds it. The server signs the blinded value for a signed-in voter, once, and remembers only a digest of what it signed. The same request again gets the same answer.
3. The browser takes the blinding off. The token and the signature are a ballot paper that the server has never seen.
4. The browser sends the paper with the choice to a public route, without the session. The server checks the signature, stores the token as used, and adds one to the count.

The browser part uses `@cloudflare/blindrsa-ts`, the server part Node's own RSA. No single choice is stored, only the counts. No row about a voter, a paper or a used token has a time. Collecting and using papers writes no audit entry and no rate-limit counter, and the plugin logs nothing about it. The request log of the app has the route and the time of each request, but neither the person nor the address. The papers are collected when the ballot is shown and not when the vote is sent, so that the two requests do not follow each other. When the ballot ends, the voters, the used tokens and the keys are deleted.

**One vote for each head, without weights.** A weight that only one person has would name them. A category with weighted conditions therefore refuses a secret vote on devices. A proxy holder gets one paper for each person represented and one of their own.

**People without a device.** In a vote by name the editor enters the vote, marked as entered. In a secret one the editor adds the votes on paper, at most as many as there are heads without papers of their own.

**While a ballot is open, only the turnout is shown**, and votes are final. An editor can correct only what an editor entered.

**The result is written on closing**, by the system, through a new export of `builtin:motions` (`recordVote`, with `motionsIn` to list the motions). It replaces the votes, the weighted votes, the time and the casting vote of the motion and leaves the status to the category. The page asks for that as soon as the closing is stored, because the event of a plugin can take a minute to arrive; the event `ballot.closed` writes the result when no page did. A result that could not be written is marked, and can be written again.

**Records.** Named votes stay as the dataset `votes`, for retention rules and the export of a person. Of a secret or counted ballot only the numbers stay.

Alternatives that were rejected:

- *A base plugin for voting and a second one for the meeting*: two versions, two API snapshots and two releases, without a second user of the base today.
- *Encrypted votes until the end*, and *votes in random batches at the end*: see the facts above.
- *No secret votes on devices*: polls need the anonymous part anyway.

## Consequences

- **What is guaranteed:** nothing in the database, its backups, the logs of the app or the audit trail connects a voter with a vote in a secret ballot, during the vote and after it.
- **What is not:**
  - Somebody who watches the server or the network while people vote sees the address and the time of each request. The access log of a reverse proxy can hold the same.
  - Many snapshots of the database taken during the vote, or its write-ahead log, show when a voter got their papers and when each count grew. With few voters, that can be enough for a guess.
  - A manipulated server could give each voter a key of their own, or send a changed page. The software does not prove that it is unchanged.
  - A unanimous result, or a very small number of voters, gives votes away. The votes of a proxy holder arrive one after the other.
  - There is no receipt and no proof that a vote was counted, and no protection against pressure. It is no certified voting system and makes no claim for statutory elections.
- A browser that loses its papers loses the votes. The server cannot replace them, because it does not know which ones were used.
- Secret votes need a secure context (HTTPS), since browsers offer the cryptography only there.
- The public route has no limit per address, because counting would store the address of a voter with the time of the vote. A paper is checked before the ballot is locked, so nonsense does not hold up others.
- New columns on the tables of voters and used tokens need a second look: a test fixes their shape.
- `builtin:people` 0.6.0, `builtin:attendance` 0.7.0 and `builtin:motions` 0.8.0 are required.
