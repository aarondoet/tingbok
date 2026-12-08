---
date: 2026-10-13 09:15
end: 2026-10-13 09:30
title: Tech team stand-up
location: Video call
chair: "@zoe"
attendees: [zoe, aaron, bruno]
---

## Yesterday and today

Bruno finished the import script. Aaron is reviewing the pull request for the new search index.

## Blockers

The test database image is too slow on the build agents. Zoe will check the cache setup.

## Decisions

```motion
---
id: M-21
status: accepted
votes: 3/0/0
tags: [process]
---
Pull requests need one approval before they are merged, from anyone on the team.
```

- [/] Speed up the test database image {#T-300 due=2026-10-20 assignees=zoe}
- [x] Merge the import script {#T-301}
- [ ] Write the release notes for the search index {#T-302 assignees=bruno}
