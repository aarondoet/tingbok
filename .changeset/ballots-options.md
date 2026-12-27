---
"@tingbok/plugin-ballots": minor
---

Added votes with free options for other plugins, such as polls, by name or in secret. An export of a person names the option they chose.

For plugin authors: `open` takes `options`, `find` lists your votes on a subject, and `forVoter` with the shared `VoteBox` lets people vote on your own pages. The guide "Votes for plugin authors" describes them. The `result` of a vote now has `counts` and `weights` by option instead of the text `weightedVotes`, and the events name the plugin that opened the vote.
