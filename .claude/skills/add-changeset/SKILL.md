---
name: add-changeset
description: Add a changeset that describes a user- or admin-visible change for the changelog, or mark a pull request as not needing one.
---

# Add a changeset

Read `.claude/rules/changesets.md` first.

1. Does a user or admin notice the change (UI, behaviour, configuration, deployment, API)? If not, add the `no-changeset` label to the pull request (`gh pr edit <n> --add-label no-changeset`) and stop.
2. Run `npm run changeset` and choose the bump: **major** (breaking, or an admin must act), **minor** (a feature), **patch** (a fix). Or write the file directly:

   ```md
   ---
   "tingbok": minor
   ---

   Added a filter by meeting type to the protocol list.
   ```

   For a breaking or operator-relevant change:

   ```md
   ---
   "tingbok": major
   ---

   Changed the default session lifetime to 8 hours.

   Upgrade: set `SESSION_MAX_AGE_SECONDS` to keep the previous lifetime of 24 hours.
   ```

   A change to an official plugin (`plugins/<name>/`) names its package instead, `"@tingbok/plugin-<name>": minor`. When a pull request changes both, write one file for each.

3. Write for users and admins: what changed and what it means for them, in plain English. No task IDs, file names or internal jargon.
4. Commit the file in the same pull request as the change.
