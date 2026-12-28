---
title: Attendance
order: 10
audience: user
---

# Attendance

The **Attendance** plugin records who attended a meeting: members and guests from the people registry, their arrival and departure times, and the statistics of a meeting type. It is enabled on the first start, like the other built-in plugins. It needs the **People** plugin, which must stay enabled.

## Recording attendance

Every protocol has an **Attendance** panel in its sidebar, beside the text. It is shown to everyone who may read the protocol's internal parts; only editors can change it.

- **Expected members** is a checklist. The people of the meeting type's expected group (set in the **Attendance** section of the meeting type's page) are listed; tick a person to mark them present, untick them to mark them absent. When the **Meetings** plugin invited them to the meeting, their answer stands beside the name: *Accepted*, *Declined*, *Maybe* or *No answer yet*. An answer changes nothing in the attendance.
- **Attendees** lists everybody recorded for the protocol, with a "Guest" label on guests. Each attendee has an arrival and a departure time: set them and choose "Save times". A person who was present only for part of the meeting keeps those times, so the head count at a given time stays right. "Remove" takes the person off the list.
- **Add a person from the registry** adds any member, guest or contact from the people registry.
- **Guests** adds a guest by name, with an optional note. A guest who is not in the registry is created there and recorded with the protocol.

Changes are written into the protocol's text as an `attendees` list in the front matter, the same way the editors write it, so the text stays the single source of truth.

## Vote weights and proxies

For weighted votes (shares, several votes per member), a member's **vote weight** comes from the meeting type's expected-members group (People, *Groups*: the weight of each member). An attendee entry can give another weight for one meeting. Without either the weight is 1.

A member who is absent can be **represented by proxy**: the attendee who holds the proxy lists them under `proxyFor`.

```yaml
attendees:
  - person: anna
    weight: 125
    proxyFor: [ben, P-4]
  - guest: Max Muster
    id: P-9
    proxyFor: [carla]
```

While the holder is present, each person they represent counts as present, with their weight, for the quorum and for vote categories that count the members present. In named votes the holder's name counts for the holder and for everyone they represent. A guest may hold proxies: the guest does not count, the people they represent do. Only members count; a represented person counts once, even when two attendees name them or they are present themselves (both give a warning). A meeting type can limit the proxies one attendee may hold (*Proxies per attendee*); more is an error.

## Who may vote

Members may vote, guests and contacts may not. Another plugin can decide otherwise, for example when a fee is not paid or a guest has a vote. The panel then says so under the person, with the plugin's reason. Such a decision changes every count of the meeting: whoever may vote counts as a member present and among all members, whoever may not counts as a guest, also for the quorum.

A plugin can also exclude somebody from a single motion, for example because of a conflict of interest. That affects only the outcome of that motion and a ballot on it, so the panel does not show it.

## Quorum

A meeting type can set a **quorum** in the **Attendance** section of its page: a least number of members present, and a share of all members (for example more than 1/2), counted by heads or by vote weight. "All members" are the members of the expected-members group, so a share needs one. Everyone who manages the type can change these settings.

The panel's **Present** section shows the members present (with proxies), their vote weight, the guests, and whether the meeting is quorate. On the day of the meeting it counts at the current time, so members who arrived or left are taken into account; choose another time to check it then, or **Whole meeting** for everyone who attended at any time. Arrivals and departures count only where their times are recorded.

## Guests with the same name

A new guest whose name matches a person in the registry gets the hint "A person named … exists: same person?". The two are never merged automatically: if it is the same person, add that person from the registry instead. Archived people do not count.

## Archived people

An entry that names an archived person by handle gets the hint "… is archived". The entry stays in the list and keeps counting in the history: a person who left the registry still attended the meetings before.

## A guest left in the registry

A guest is created in the people registry when it is added to a protocol. If saving the protocol then fails, the guest can remain in the registry without any protocol that names it. This does no harm: it shows as a guest in the People list, and an administrator can archive it there.

## Statistics

The **Attendance statistics** page (under the plugin's pages) shows, for one meeting type and an optional period:

- how many protocols have attendance recorded, and
- per person: the number of protocols they attended, their **rate** (attended protocols divided by the counted protocols), and the date of their first attendance.

Only protocols with attendance recorded are counted. A protocol without any recorded attendance is not part of the rate, so a planned meeting does not lower it.

The page lists the meeting types you may read internally. Each type's figures need the same internal-read permission as its protocols; the page itself needs the permission "View attendance statistics", which every signed-in user has.

## What to know

- The statistics are rebuilt from the protocol text shortly after the protocol is saved, not in the same moment. A figure can lag by a few seconds.
- Deleting a protocol removes its attendance from the statistics.
- The panel needs JavaScript.
