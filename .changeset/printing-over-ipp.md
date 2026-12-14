---
"tingbok": minor
---

Added printing of protocols over IPP. Users print a protocol from its toolbar: they choose the printer, the copies, one- or two-sided printing and colour, and the public or (where the protocol has one, and they may read it) the internal version. Each print job is listed with its status under "Print jobs", and a protocol's job can be printed again after a confirmation. The print controls appear only once a printer is configured for the user, so instances without printers show no printing controls.

Administrators add the printers in the admin settings with their `ipp://` or `ipps://` address, set their defaults and say which options users may change, test the connection and print a test page. Only the printers configured there are ever contacted. A printer can be limited to some SSO groups (an empty list means everyone may print; administrators always may), and an administrator can add raw IPP attributes to a printer's jobs. Users cannot change those attributes.

Added for plugins: `ctx.permissions.allows(actor, permission, { groups })` asks whether another actor, such as a user or a token, holds a permission, optionally only within the given groups. Plugins pass group names as data and never read a user's groups. The printer also offers `printDocument`, `listPrinters` and `canPrint` to other plugins, with the same checks.
