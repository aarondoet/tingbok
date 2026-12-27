# ADR 0088: Ballots with options of other plugins

- Status: accepted
- Date: 2026-12-27
- Amends: ADR 0079

## Context

ADR 0079 made `tingbok:ballots` the engine for votes of other plugins, but its ballots knew only for, against and abstain. A poll needs options of its own. Each plugin would also have had to write the browser part of the secret vote again, although one mistake there breaks the secret.

A secret ballot must not gain anything that connects a person with a vote (ADR 0079). A table with a row for each option would be one more place that a cast vote writes to, and its rows would show in which order the options were chosen for the last time.

## Decision

**Another plugin gives a ballot 2 to 100 options**, each with an id and a label. Everybody chooses one option for each head. Several choices per head, ranked votes and free text are not part of it. Ballots on motions keep for, against and abstain, and only those have outcome rules: what a result over free options means is up to the plugin that asked.

**The options and their counts are in the one row of the ballot** (`options`, `option_counts`, `option_weights`). A cast vote writes the same two rows as before: the used token, without the choice, and the ballot. Nothing new refers to a voter, a paper or a time. The secrecy test of ADR 0079 is repeated for free options.

**A vote for an option that the ballot does not have is refused before the paper is used up**, so the voter can still vote.

**A subject belongs to the plugin that opened the ballot** (`subject_plugin`). Two plugins may use the same reference, `find` lists only the ballots of the caller, and the events name the plugin.

**The voting box is shared** (`VoteBox`, a client export), with everything that makes, blinds, keeps and uses the papers inside. The plugin that shows it passes on two calls: the vote of a named ballot, and the blinded papers. The votes of a secret ballot go from the box to the route of `tingbok:ballots`. `forVoter` gives the box what it needs and holds nothing about others.

Alternatives that were rejected:

- *A row for each option*: see above.
- *Letting other plugins show their own box*: each would hold the papers in clear and could connect them with the person, by mistake or not.

## Consequences

- The guarantees and the limits of ADR 0079 hold unchanged. More options make small groups easier to recognise: an option that only one person would choose gives that person away.
- Plugins are trusted code. One that wants to break the secret can still do so, for example by changing the page. The shared box prevents mistakes, not intent.
- The labels are stored as given and are not translated.
- The result of a ballot is an object by option id (`counts`, `weights`) for all ballots, where it was the text `for/against/abstain` before.
