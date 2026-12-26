---
"tingbok": patch
---

Fixed a security problem in mail templates: a template could include files from the folder the app runs in, and so mail their content. Templates can no longer read any file.
