# Voting rules: gap analysis

Which voting rules typical organisations use, and which of them the vote categories of `builtin:motions` can express. Written for the maintainers as the input for decision D3 (the extension of the rule model, roadmap task B3). It collects common patterns of statutes and rules of procedure; it is no legal advice, it makes no claim about what any law requires, and it describes no jurisdiction-specific rule pack.

## The model before B3

A category has one rule:

- a **basis**: the votes cast, the members present, or all members (the meeting type's expected-members group);
- a **threshold**: a fraction to reach (`at least`) or to exceed (`more than`);
- **abstentions**: ignored, or counted as no (then they belong to the votes cast);
- optionally **at most so many abstentions**, as a fraction of a basis;
- optionally a **quorum**: a least number of members present;
- the **majority placeholder** `M` (the required majority was reached, the yes count was not recorded).

Every person counts once. Guests do not vote. The head count is the whole meeting's: everyone who was present at any time.

## Rules in use

Legend: **yes**, the model expresses it; **partly**, only approximately or with a workaround; **no**, it does not.

| Organisation | Typical rule | Today | Gap |
| --- | --- | --- | --- |
| Clubs | Simple majority of the votes cast; abstentions do not count | yes | |
| Clubs | Change of the statutes: three quarters of the votes cast | yes | |
| Clubs | Change of the purpose: all members agree | yes | `members`, 1/1 |
| Clubs | Quorum: a fraction of the members present (for example a third, or more than half) | partly | only a fixed count, which goes stale when the membership changes |
| Clubs | A repeated meeting is quorate whatever the attendance | yes | a second category without quorum |
| Clubs, boards | The chair's vote decides a tie | no | casting vote |
| Housing associations | Majority of the votes cast, counted per owner or by shares | partly | no vote weight |
| Housing associations | Two conditions at once: two thirds of the votes cast **and** more than half of all shares | no | second condition, weights |
| Housing associations | Voting by proxy, often limited to a number of proxies per holder | no | proxies, proxy limit |
| Housing associations | Quorum by represented shares | no | weighted quorum |
| Cooperatives | One member, one vote; sometimes several votes for some members | partly | vote weight |
| Cooperatives | Change of the statutes: three quarters of the votes cast | yes | |
| Cooperatives | Proxies, at most so many per holder | no | proxies, proxy limit |
| Student bodies, parliaments | Quorum: more than half of the members present | partly | quorum as a fraction |
| Student bodies, parliaments | Quorum is checked when a vote takes place, not at the start | no | head count at the time of the vote |
| Student bodies, parliaments | Absolute majority: more than half of all members | yes | `members`, more than 1/2 |
| Student bodies, parliaments | Rules of procedure: two thirds of the members present | yes | `present`, 2/3 |
| Student bodies, parliaments | Quorum is presumed until someone challenges it | partly | procedural; a warning instead of no outcome would fit |
| Councils, committees | Majority of the votes cast; a tie means declined | yes | |
| Councils, committees | Two conditions: a majority of the votes cast **and** a least number of yes votes | no | second condition, absolute yes count |
| Councils, committees | Members leave and arrive during the meeting; the quorum counts who is there | no | head count at the time of the vote |
| Companies (shareholders) | Votes weighted by capital share | no | vote weight |
| Companies (shareholders) | Three quarters of the capital represented at the vote | no | weighted basis |
| Companies (shareholders) | Represented by a proxy | no | proxies |
| Companies (boards) | Simple majority; the chair's vote decides a tie | no | casting vote |
| All | Unanimity of those present, or of the votes cast | yes | `present` or `cast`, 1/1 |
| All | At most so many abstentions | yes | |

## Gaps, by kind

| Gap | Seen in | How common |
| --- | --- | --- |
| Head count at the time of the vote (arrivals and departures) | councils, parliaments, any long meeting | common |
| Quorum as a fraction of the members | clubs, parliaments, councils | common |
| A second condition that must also hold | housing associations, councils | common |
| Vote weight (shares, several votes) | housing associations, cooperatives, companies | common in those organisations |
| Proxies ("votes for P-4"), with a limit per holder | housing associations, cooperatives, companies, some clubs | common in those organisations |
| Weighted quorum and weighted bases | housing associations, companies | with weights |
| Chair's casting vote on a tie | boards, committees, some clubs | common |
| A least number of yes votes | councils, small boards | occasional |
| Quorum presumed until challenged (warn, still decide) | parliaments, clubs | occasional |

## Out of scope

- Elections with several candidates, ranked or proportional counting (STV and similar).
- Blocking minorities and vetoes of single members or classes of members.
- Rules that depend on the content of the motion rather than its category (the category is chosen per motion).
- Anything a scripting language would be needed for.
