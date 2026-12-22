---
"tingbok": minor
---

Changed: motions and todos are no longer created from a number typed into a protocol. Numbers are given automatically when a protocol is compiled, so a typed `M-n` or `T-n` refers to a motion or todo that already has that number. A typed number that was never given is an error (`core/unknown-id`), which blocks publishing until it is removed or ignored with a reason. Motions and todos that the compile gave numbers to are unchanged.

Upgrade: before you upgrade, check for protocols that type a motion or todo number by hand (`id: M-…` or `{#T-…}` for a number no motion or todo has yet). After the upgrade they do not publish until the number is removed, or ignored with `lint-ignore core/unknown-id reason="…"`.
