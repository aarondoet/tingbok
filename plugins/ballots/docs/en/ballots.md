---
title: Ballots
order: 10
audience: user
---

# Ballots

The **Ballots** plugin holds the votes on the motions of a meeting: counted in the room, by roll call, or on people's own devices, by name or in secret. When a vote closes, its result is written into the motion in the protocol. It builds on the **People**, **Attendance** and **Motions** plugins, which have to be enabled.

## Opening a vote

Everyone who may edit the protocol can run its votes. Open **Votes** beside the protocol, or **Vote on M-…** under the motion in the editor's preview. A motion gets its number when the protocol is saved, and only a motion with a number and without a status can be voted on.

1. Choose the motion.
2. Choose how to vote.
3. Check under **Voters** who may vote.
4. Select **Open the vote**.

The voters are the members who are present according to the attendance when the vote opens. Another plugin can give or take the right to vote, also for a single motion; **Voters** shows who may vote on the chosen motion. They are fixed from then on. When somebody arrives later, discard the vote and open it again. On the day of the meeting, the time at which the vote opened is written into the motion as its `time`. On another day, everyone who attended the meeting may vote, and no time is written.

Somebody who holds a proxy votes for the people they represent as well.

## Ways to vote

| Way | How it works | What the protocol gets |
| --- | --- | --- |
| **Count in the room** | You count raised hands or ballot papers and enter the numbers. | The numbers |
| **Roll call** | You call the voters one by one and enter what they say. | The names |
| **On devices, by name** | Everyone votes on their own device. | The names |
| **On devices, in secret** | Everyone votes on their own device, and nobody's vote is stored with their name. | The numbers |

- **Counting:** each large button adds one vote. While one of them has the focus, the keys **1**, **2** and **3** add a vote for, against or an abstention, and **Backspace** takes the last one back. You can also type the numbers. If the category of the motion counts vote weights, enter their sums too.
- **Roll call:** on the buttons of a voter, the keys **1**, **2** and **3** choose an option and go on to the next voter. Choosing the same option again with the mouse takes it back.

## Voting on your own device

To vote you need an account that belongs to one of the voters. While a vote is open, **Vote now** appears beside the protocol. Choose an option and confirm it. Your vote is final.

In a vote by name, your vote also counts for the people you represent. In a secret vote you cast one vote for yourself and one for each of them, one after the other.

For a secret vote, your browser gets a ballot paper as soon as you open the page. Only that browser can cast your vote. Do not switch to another device or browser, do not use a private window that you close in between, and do not clear the browser's data until you have voted. A lost paper cannot be replaced.

### People without a device

- **By name:** the person who runs the vote enters what they say, beside their name. Such an entry can be corrected until the vote closes. A vote that somebody cast on their own device cannot be changed by anyone.
- **In secret:** collect votes on paper and enter the numbers before you close the vote. At most as many can be entered as there are voters who did not get a ballot paper on a device.

## Closing a vote

While a vote is open, everybody sees only how many votes were cast. Whoever runs it also sees who has not voted yet. Nobody sees how the vote stands.

**Close the vote** adds the votes up and writes them into the motion, in place of any votes that stand there. Whether the motion is accepted then follows from its vote category, as described in the guide of the **Motions** plugin. If the result could not be written, for example because the motion was deleted, the vote says so. Put that right and select **Write it now**.

**Discard the vote** ends it without a result and deletes its votes.

## When a vote cannot be opened

- **By name or roll call:** at most 200 people can vote, and no two of them may be written with the same name. Give one of them a handle.
- **In secret:** not for a motion whose category counts vote weights, because a weight could give away who voted how. Vote by name or count in the room.
- A published protocol takes no more votes.

## How secret a secret vote is

Your browser makes the ballot paper, and Tingbok signs it without seeing it. The vote is then sent without your account. Tingbok stores that you got a paper, and how many votes each option has, but nothing that connects the two. Neither an administrator nor a backup of the database can tell afterwards how you voted. When the vote closes, the list of the voters and the used papers are deleted too.

This has limits:

- The result itself can give votes away: when everybody votes the same, or when very few people vote.
- Somebody who runs the server and watches the network during the vote sees which address sends which vote. The same is true for the log of a reverse proxy, if it records addresses and the content or the exact time of requests.
- You have to trust that the server runs this software unchanged. A changed one could make a vote recognisable.
- Nobody can check afterwards whether their own vote was counted, and nothing stops people from showing others how they vote.

It is **not a certified voting system**. Do not use it for elections or votes for which a law or your statutes demand one.

## For administrators

- **Secret votes need HTTPS.** Browsers offer the encryption they use only on secure addresses.
- A reverse proxy should not log the bodies of requests. To protect secret votes further, exclude the path `/api/v1/plugins/tingbok/ballots/cast` from its access log.
- **What is kept:** of a vote by name, who voted how, also for whom. This is the data set **Named votes** in the retention rules and in the export of a person's data. Of a secret or counted vote, only the numbers. Deleting old votes does not change the protocol. When a protocol is deleted, its votes go with it.
