---
title: Polls
order: 16
audience: user
---

# Polls

With the **Polls** plugin you find a date that suits everybody, or ask a question. People answer with their account, or through a link when they have none. A chosen date can become a meeting or a calendar event. The plugin builds on **People** and **Ballots**, which have to be enabled together with the plugins that Ballots needs.

**A poll decides nothing.** For decisions, use motions in a meeting, or resolutions by circulation.

## Starting a poll

You can start a poll if you may edit the protocols of at least one meeting type. The poll is yours: only you can end it, delete it or choose a date.

1. Open **Polls** in the navigation and choose **New poll**.
2. Choose **Find a date** or **Ask a question**, and enter a title. The text tells people what they should know.
3. Give at least two dates or answers to choose from, up to 50. A date needs a day and a beginning; the end is optional.
4. Choose who is asked, see [below](#who-is-asked).
5. Set a last day and time to answer, if you like.
6. Choose **Start the poll**.

The poll starts at once and the mails go out. Its text, dates and people cannot be changed afterwards. If something is wrong, delete the poll and start a new one. Deleting tells nobody.

### Who is asked

- **People and groups** of the directory. You are on the list yourself at first; take yourself off if you do not want to answer. Whoever joins a group later is not asked.
- **Mail addresses** of others, one per line.
- **Everybody with a link**, for example for a chat. You can also make, replace or switch off this link later.

Up to 300 people can take part in one poll.

Whoever has an account signs in to answer. Everybody else gets a **personal link** by mail. It works without signing in, so whoever has it can answer in that person's name.

The **link for everybody** checks nothing: people enter a name of their choice, and one person can answer several times. With the first answer they get a link of their own, with which they can change it. The page of the poll marks these answers, and you can remove them. People who came through this link get no mails.

## Answering

Polls that wait for your answer are marked in the list under **Polls**. For a date you answer **yes**, **maybe** or **no** to each one. For a question you choose one answer, or several if the poll allows it. You can change your answer as long as the poll is open, except in an anonymous poll.

### Who sees the answers

| Poll | While it is open | Once it is over |
| --- | --- | --- |
| **Date** | Everybody who is asked sees names and answers. | The same. |
| **Question** | Only the organiser sees names and answers. | Everybody who is asked sees the numbers, and who chose what. |
| **Anonymous question** | Everybody sees nothing, the organiser only how many have answered. | Everybody who is asked sees the numbers. |

The organiser can switch off that the others see names and answers. Then only the organiser sees the answers about dates, and the others see the numbers of a question. “Everybody who is asked” includes whoever has the link for everybody. Only the organiser sees mail addresses.

### Anonymous questions

In an anonymous poll everybody has one vote for one answer, and it is final. Tingbok does not store who chose what, only who has voted. Use the browser in which you opened the page first: only that one can cast your vote. When very few people vote, or all of them vote the same, the numbers alone can give votes away. The guide of the **Ballots** plugin explains what else limits the secrecy.

There is no link for everybody in an anonymous poll, because then nobody could tell who has voted already.

## When a poll ends

A poll ends at its deadline, or when the organiser ends it. Without a deadline it runs until then. The day before the deadline, whoever was invited and has not answered gets one reminder, unless they turned reminders off.

### Choosing a date

The page suggests the date that suits most people. Yes and maybe both count; if two dates are level, the one with more yes answers comes first. You can choose any date, also before the poll is over: choosing ends it. The choice cannot be changed in the poll. Then you decide what becomes of the date:

| Choice | What happens |
| --- | --- |
| **A meeting** | A protocol is planned for the beginning of the date. You need the right to create protocols of its meeting type. The meeting invites the people its meeting type expects, if it is set up to do so. Everybody else from the poll gets a mail with the date a few minutes later. |
| **A calendar event** | The event invites everybody of the poll, except those who came through the link for everybody. You need a calendar in which you may create events. |
| **Only tell everybody** | Everybody gets a mail with the date. |

The mail about a date has a calendar file, if the **Calendar** plugin is enabled. The meeting or event stays when the poll is deleted.

## Mails

Mails need the **Mail** plugin. They hold the title, the deadline or the chosen date, and a link, but neither the text of the poll nor any answers.

| Mail | Who gets it |
| --- | --- |
| Invitation | Everybody who is asked, when the poll starts |
| Reminder | Whoever has not answered, the day before the deadline |
| Date | Everybody who is asked, once a date is chosen, unless the meeting or event invites them |
| Result | Everybody who is asked, once a question is over |
| End | The organiser, when the deadline is over |

Without mail, people with an account find the poll in their list. For everybody else, make a link for everybody and pass it on.

## Deleting old polls

The organiser can delete a poll at any time. When their account is deleted, their polls go with it. With the **Retention** plugin, polls that are over can be deleted after some time, with all names, addresses and answers.
