/**
 * Marker fixtures of the confidentiality suite. Every kind of internal scope carries a
 * unique marker string, and the public text carries one too. A reader without internal read must
 * never see an internal marker on any read path; the suite asserts it per path.
 */

/** One marker per surface form of an internal scope. */
export const INTERNAL_MARKERS = {
	/** A heading with `internal` (the whole agenda item). */
	heading: "MARKER-internal-heading-7f3a",
	/** A list item with `internal` (the item and its children). */
	listItem: "MARKER-internal-item-9c21",
	/** A task line with `internal` (the task). */
	taskLine: "MARKER-internal-task-4d70",
	/** An `internal` fence (any range). */
	fence: "MARKER-internal-fence-b8e5",
	/** A nested child of a list item inside an internal scope. */
	child: "MARKER-internal-child-e2c0",
} as const;

/** Text every reader sees: it must appear in the public version and in the internal one. */
export const PUBLIC_MARKER = "MARKER-public-visible-1a2b";

/** A protocol whose text uses every form of an internal scope, and public text too. */
export const SOURCE_FIXTURE = `## Welcome

${PUBLIC_MARKER} is said openly.

## Salary review {internal title="Personnel matter"}

${INTERNAL_MARKERS.heading} the whole item.

## Complaints

- Budget approved
- Call Max about the complaint {internal title="Complaint"}
  - ${INTERNAL_MARKERS.child} a sub-bullet
- Ask for the report {internal} ${INTERNAL_MARKERS.listItem}
- [ ] Prepare the letter {internal #T-31} ${INTERNAL_MARKERS.taskLine}

\`\`\`internal
---
title: Contract negotiation
---
${INTERNAL_MARKERS.fence} the contract.
\`\`\`
`;

/** Every marker that must stay out of the public reads. */
export const ALL_INTERNAL_MARKERS: readonly string[] =
	Object.values(INTERNAL_MARKERS);
