import { describe, expect, it } from "vitest";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { previewRuleMail } from "./invitations.ts";
import type { ProtocolsLike } from "./service.ts";

/** Protocol readers for one protocol, `p-1`, whose type and agenda can be missing. */
function readers(
	options: { type?: boolean; agenda?: boolean; title?: boolean } = {},
): Pick<ProtocolsLike, "get" | "getType" | "readText"> {
	return {
		get: async (id) =>
			id === "p-1"
				? {
						id,
						typeId: "t-1",
						slug: "2027-01-05-board",
						...(options.title === false ? {} : { title: "Board" }),
						date: Temporal.PlainDate.from("2027-01-05"),
					}
				: undefined,
		getType: async () =>
			options.type === false ? undefined : { name: "Council" },
		readText: async () => (options.agenda === false ? undefined : "Budget"),
	};
}

const config = {
	recipients: [],
	templates: {
		en: {
			subject: "{{ type.name }}: {{ protocol.title }}",
			body: "Agenda:\n{{ agenda }}",
		},
	},
};

describe("previewRuleMail", () => {
	it("renders the protocol, its type and its public agenda for the language", async () => {
		expect(
			await previewRuleMail(
				{ protocols: readers() },
				{ protocolId: "p-1", locale: "en", config },
			),
		).toEqual({
			locale: "en",
			subject: "Council: Board",
			body: "Agenda:\nBudget",
		});
	});

	it("renders an empty type name and an empty agenda when the protocol has neither", async () => {
		expect(
			await previewRuleMail(
				{ protocols: readers({ type: false, agenda: false }) },
				{ protocolId: "p-1", locale: "en", config },
			),
		).toEqual({ locale: "en", subject: ": Board", body: "Agenda:\n" });
	});

	it("renders an empty title for a protocol that has none", async () => {
		expect(
			await previewRuleMail(
				{ protocols: readers({ title: false }) },
				{
					protocolId: "p-1",
					locale: "en",
					config: {
						recipients: [],
						templates: {
							en: { subject: "[{{ protocol.title }}]", body: "-" },
						},
					},
				},
			),
		).toMatchObject({ subject: "[]" });
	});

	it("says nothing for a protocol that is gone, or a language without a complete template", async () => {
		expect(
			await previewRuleMail(
				{ protocols: readers() },
				{ protocolId: "p-gone", locale: "en", config },
			),
		).toBeUndefined();
		expect(
			await previewRuleMail(
				{ protocols: readers() },
				{
					protocolId: "p-1",
					locale: "en",
					config: { recipients: [], templates: {} },
				},
			),
		).toBeUndefined();
	});
});
