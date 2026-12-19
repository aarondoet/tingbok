# ADR 0063: One Save for a meeting type's plugin sections

- Status: accepted
- Date: 2026-12-19

## Context

A plugin adds its part of the meeting type form through the `type.form.section` slot. The motions plugin's section (default category, majority placeholder, proposer group) sat inside the core form but saved itself with its own button, so a manager had two Save buttons on one form, and a change in the core fields could be saved without the motion settings or the other way round. The core form is a remote form that posts without JavaScript; the section needs JavaScript and shows nothing without it.

## Decision

1. **The slot receives `TypeFormSectionProps`** (exported from the SDK): the meeting type's `typeId` and `registerSave(save)`. A section that keeps settings calls `registerSave` from an effect and returns its unregister function from that effect; the save reports whether its part was saved.
2. **The form saves the type first.** Its `enhance` callback calls `saveType`, which submits the type and, only when that succeeded, runs every registered save in registration order. A section whose save fails reports the failure itself; the others still run. The sequencing is `#lib/meeting-types/section-saves.ts`, unit-tested.
3. **A section registers only once its settings are loaded.** A save before that would overwrite the stored settings with blanks.
4. **Without JavaScript** the form posts as before, and the section is not rendered, as before.

The motions section's own button and its message key are removed; its status messages stay next to the section.

## Consequences

- Plugins that add sections to `type.form.section` may use the same mechanism; the props object is additive.
- A type that saves but whose section fails leaves the type saved and the section's failure visible. Saving is not one transaction across the type and the section: the form saves the type first, and each section saves its own data in its own action.
- Plugin contract change: `TypeFormSectionProps` is a new exported type; no existing prop is removed or changed.
