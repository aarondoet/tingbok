---
"tingbok": minor
---

Added that todos can be changed outside of a protocol. The people a todo is assigned to can change its status in the todo lists and on its page. Those who may edit the protocols of its meeting type can also change its assignees, dates and tags. The protocols stay as they are, the todo's page shows who changed what and when, and the newest entry counts.

For plugin authors: `builtin:todos` can now read, create and change todos, other plugins can refuse a change or a reminder, and its lists and pages have slots, shared components and replaceable parts.
