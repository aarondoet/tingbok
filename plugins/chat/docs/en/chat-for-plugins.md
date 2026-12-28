---
title: Chat messages for plugin authors
order: 61
audience: developer
---

# Chat messages for plugin authors

The hook point `tingbok:chat/message.before-queue` hands every message to the other plugins before it is stored. A plugin can change its text or keep it back. Declare `tingbok:chat` as an optional dependency.

```ts
ctx.hooks.before("tingbok:chat/message.before-queue", ({ occasion, typeId, text }) => {
	if (typeId !== undefined && isMuted(typeId)) {
		throw new HookAbort(m.muted());
	}
	return occasion === "published" ? { text: `${text}\n#minutes` } : undefined;
});
```

- `occasion` is `published`, `approved`, `motion-decided`, `todo-assigned`, `rule` or `test`.
- `channelId` and `locale` belong to the channel. The hook runs once for each channel.
- `protocolId` and `typeId` are absent for a test message.
- Only a changed `text` is used. Whoever is in the channel reads it, so add nothing internal and no names.
- A message that is kept back stands in the administrators' list as held back, and is not sent later.
- The hook can run more than once for the same message, so it must not count or store anything.
