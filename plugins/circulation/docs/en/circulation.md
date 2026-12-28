---
title: Resolutions by circulation
order: 15
audience: user
---

# Resolutions by circulation

With the **Resolutions by circulation** plugin a group decides without a meeting: somebody writes a resolution, everybody who may vote gets a mail and votes until a deadline, and the next minutes record the result. It builds on the **People**, **Motions** and **Ballots** plugins, which have to be enabled, as well as **Attendance**, which Ballots needs.

**Whether you may decide this way is up to your statutes and the law**, as are the form, the deadline and the majority. Tingbok counts the votes and keeps the record; it does not check whether a resolution is valid.

## Starting a resolution

Everybody who may edit the protocols of a meeting type can start its resolutions. What a vote needs is set in the *kinds* of resolutions, see [below](#setting-up-the-kinds).

1. Open **Resolutions** in the navigation and choose **New resolution** for the meeting type.
2. Choose the kind, and enter the title, the text and the deadline. The text is plain text, as it will stand in the minutes.
3. Save the draft. It gets a number such as R-7. Only editors of the meeting type see it.
4. Add files if you like, up to 10 of at most 10 MB. The operator of the instance may allow less.
5. Check how many people can vote. The page names those who cannot vote or will not get a mail.
6. Choose **Start the vote**.

From then on nothing about the resolution can be changed, and later changes to the kind or the group do not affect it. If something is wrong, withdraw it and start a new one.

## Voting

Everybody who may vote gets a mail with a link, and sees the deadline in their calendar if the **Calendar** plugin is enabled. The mail names the title, but holds neither the text nor files.

- **With an account** you sign in and vote on the page of the resolution.
- **Without an account** you get a personal link, if the kind allows it. It works without signing in, so whoever has it can vote in your name. Do not pass the mail on.

You vote **for** or **against**, or you **abstain**. For a secret vote, use the browser in which you opened the page first: only that one can cast your vote. A vote is final, unless the page says that you can change it until the deadline.

While the vote runs, the page shows how many people have voted, but not how. Whoever has not voted some days before the deadline gets a reminder, unless they turned reminders off.

### Comments

You can add a comment to your vote. Once the vote is over, everybody who takes part and the readers of the internal minutes see it **with your name, also when the vote is secret**. Comments do not go into the minutes.

## When a vote ends

A vote ends at its deadline, or as soon as everybody has voted. Where votes can be changed it always runs until the deadline. Whoever started it, or whoever manages the meeting type, can do two things earlier:

- **Close the vote:** the votes given so far decide.
- **Withdraw:** the votes are deleted, and nothing is decided.

| Result | Meaning |
| --- | --- |
| **Accepted** | The majority of the kind was reached. |
| **Declined** | It was not reached. |
| **Not valid** | Too few people voted. |
| **Withdrawn** | Somebody withdrew it. |

Only votes that were given count. Whoever stays silent has neither agreed nor abstained.

## Motion and minutes

An accepted or declined resolution becomes a motion at once, with a number such as M-12, its votes and its majority. You find it among the motions and in the search like every other decision.

The resolution is also written into the next planned protocol, under an agenda item of its own: title, text, date, result, votes, how many votes came through personal links, and the number of the motion. If no protocol is planned, this happens as soon as there is one. If the protocol is deleted, the next one gets the record. Resolutions that were withdrawn or are not valid are recorded too, but do not become a motion.

**Who sees the result?** Everybody who may vote, and the readers of the internal minutes of the meeting type. Everybody else sees it, and the motion, only once the protocol with the record is published. If the record is taken out of the minutes or put into an internal part, the motion stays internal.

### Approving minutes

With the **Meetings** plugin a resolution can approve the minutes of a published protocol. Choose them in the draft under **Approves the minutes of**. If the resolution is accepted, the minutes count as approved by circulation.

## Setting up the kinds

Whoever manages a meeting type adds its kinds of resolutions there, under **Resolutions by circulation**. You need a people group, and a vote category of the **Motions** plugin, which administrators create.

| Setting | Meaning |
| --- | --- |
| **Who votes** | The members of a people group when the vote starts. |
| **Majority** | A vote category. “All members” in it means everybody who can vote, “members present” everybody who did. |
| **Every vote has to be a yes** | One vote against or one abstention declines the resolution. |
| **Minimum participation** | If fewer vote, the resolution is not valid. 100 percent means everybody. |
| **How people vote** | By name or in secret. A category that counts vote weights needs votes by name. |
| **Change votes** | Votes by name can be changed until the deadline. |
| **Names in the minutes** | The minutes name who voted how. Without this they hold the numbers only. |
| **People without an account** | They get a personal link and vote without signing in. |
| **Length and reminder** | The suggested deadline, and how many days before it the reminder is sent. |
| **Recorded in** | The meeting type whose next protocol records the result, and the title of the agenda item. |

A kind can be removed at any time. Votes that run and earlier results stay.

### By name or in secret

In a vote **by name**, the readers of the internal minutes see who voted how once it is over, and whose vote came through a personal link. Everybody else sees numbers, unless the kind puts the names into the minutes.

In a **secret** vote Tingbok does not store who voted how, only who has voted, so that nobody votes twice. When very few people vote, or all of them vote the same, the numbers alone can give votes away. The guide of the **Ballots** plugin explains what else limits the secrecy. It is not a certified voting system: do not use it where a law or your statutes demand one.

## Mails

Mails need the **Mail** plugin. Everybody who takes part gets one when the vote starts and one when it is over or withdrawn. Without mail, tell the people yourself: they find open votes under **Resolutions**. Personal links are sent by mail only.

## Deleting old resolutions

With the **Retention** plugin, resolutions that are over can be deleted with their files and comments after some time. The motion and the record in the minutes stay.
