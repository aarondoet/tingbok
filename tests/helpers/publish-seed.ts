/*
 * What `POST /test/confidential` publishes for the tests of official plugins: a protocol with every form of an
 * internal scope, through the app's own publish flow. The route needs a motion, so `builtin:motions` must be on.
 */
import { SOURCE_FIXTURE } from "../confidentiality/fixtures.ts";

export type Published = {
	protocolId: string;
	slug: string;
	publicPath: string;
};

export const SEED_TITLE = "Annual meeting & elections";

export const SEED_BODY = {
	source: `---
title: ${SEED_TITLE}
date: 2026-12-21
---

## Motions

\`\`\`motion
---
title: Budget approved
---
The motion text.
\`\`\`

${SOURCE_FIXTURE}`,
	editorial: "editor",
	internal: "board",
	attachments: [],
};
