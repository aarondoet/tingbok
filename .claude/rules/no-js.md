---
paths:
  - "src/routes/**"
  - "src/lib/components/**"
  - "packages/plugin-sdk/src/ui/**"
---

# Working without JavaScript

These journeys MUST work with JavaScript disabled. The Playwright `no-js` project runs them (tag the test `@no-js`), and the same tests also run with JavaScript:

- **Signing in and out:** the login page starts the sign-in with a plain link or `<form method="post">`; logout is a form post. The groups-refresh and no-access pages need no JavaScript.
- **Reading:** the dashboard, the protocol list with its filters (a `GET` form with query parameters and real pagination links), and the read-only protocol view rendered on the server (public version for readers; the internal version for readers allowed to see it), including published protocols, the agenda, attachment and history lists.
- **Downloading:** attachments, PDF exports and exported sheets are plain `<a href>` links to routes that send the file. Never a JavaScript-generated blob.
- **Searching:** search pages are `GET` forms with real pagination links.
- **Preferences:** the language switcher is a form post that redirects back. The theme follows `prefers-color-scheme` through CSS alone; the theme toggle is hidden without JavaScript.
- Skip links, landmarks, error pages and navigation are real links.

Pages that need JavaScript (editors, collaboration, shorthand expansion, previews, drag and drop, publishing, admin consoles, pickers) show a visible `<noscript>` notice that explains this and links to the read-only view where one exists. They never render a broken or silently empty state.

No navigation or download may depend on a click handler. Mutations on these pages use remote `form`s, which also work as plain POSTs.
