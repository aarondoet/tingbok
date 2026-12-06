---
name: write-adr
description: Record an architectural decision as a self-contained ADR in docs/adr and in docs/decisions.md after the project owner has decided.
---

# Write an ADR

Only after the decision is made (`.claude/rules/ask-first.md`). The decision goes into `docs/decisions.md` as one line; architectural ones also get a full ADR.

1. Copy `docs/adr/0000-template.md` to `docs/adr/<next number, 4 digits>-<short-slug>.md`.
2. Fill in, **self-contained** (a reader needs no other document):
   - **Status** (`accepted`, or `superseded by ADR nnnn`) and **date**;
   - **Context**: the problem, the forces, what was verified;
   - **Decision**: what was chosen, concretely (names, versions, flags);
   - **Consequences**: what follows, good and bad, and what later work must do.
3. Never refer to working documents or planning files; state the content itself.
4. Add or update the matching line in `docs/decisions.md` (date, decision, the facts others must know) and link the ADR. Keep it to one line; the ADR carries the detail.
5. If it supersedes an ADR, set the old one's status to `superseded by ADR nnnn`. Never delete an ADR.
