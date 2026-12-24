---
"tingbok": patch
---

Fixed delays after new users signed in or groups changed: the calendar queued a separate update of every matching event each time, and other changes, such as new todos and planned meetings, could wait more than a minute behind them. Waiting updates of the same event are now combined.
