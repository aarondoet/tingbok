---
"tingbok": minor
---

Added a choice of how each printer is connected, once a plugin offers a way besides IPP, such as a print service. A printer whose plugin is off is not offered, and its jobs never go to another printer.

Fixed the print dialog and the list of print jobs, which showed technical text or a wrong message when a job could not be queued.

For plugin authors: `builtin:printer` prints any PDF, tells where a job stands, prints as the system, takes ways to reach printers from other plugins, and lets them change or refuse a job before it is queued.
