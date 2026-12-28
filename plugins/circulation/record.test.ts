import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import { protocolDraft } from "../../tests/helpers/protocol-draft.ts";
import { insertRecord, quoted, type Recorded } from "./record.ts";
import { recordHead } from "./sheet.ts";

const HEADING = "Resolutions by circulation";
const LAPTOP: Recorded = {
	number: "R-7",
	title: "New laptop",
	body: "We buy a laptop.\nAt most 900 euros.",
	date: "2027-02-01",
	state: "accepted",
	result: { counts: { for: 6, against: 1, abstain: 0 } },
	byLink: 0,
	motionId: "M-31",
};

function written(source: string, ...records: Recorded[]) {
	const draft = protocolDraft(source, ["circulation", "motion"]);
	for (const record of records) insertRecord(draft, record, HEADING);
	return draft;
}

describe("the record of a resolution", () => {
	it("goes under an agenda item of its own at the end", () => {
		const draft = written("## Opening\n\nHello.\n", LAPTOP);
		expect(draft.agenda.map(({ title }) => title)).toEqual([
			"Opening",
			HEADING,
		]);
		expect(draft.blocks("circulation")).toEqual([
			expect.objectContaining({
				data: {
					resolution: "R-7",
					title: "New laptop",
					date: "2027-02-01",
					result: "accepted",
					votes: "6/1/0",
					motion: "M-31",
				},
				body: "We buy a laptop.\\\nAt most 900 euros.\n",
			}),
		]);
	});

	it("joins the others under the same item, once", () => {
		const withdrawn: Recorded = {
			number: "R-8",
			title: "Old idea",
			body: "",
			date: "2027-02-02",
			state: "withdrawn",
			byLink: 0,
		};
		const source = `## ${HEADING}\n\nSee below.\n\n## Closing\n`;
		const draft = written(source, LAPTOP, withdrawn, LAPTOP);
		expect(draft.agenda.map(({ title }) => title)).toEqual([
			HEADING,
			"Closing",
		]);
		expect(
			draft.blocks("circulation").map(({ data }) => data["resolution"]),
		).toEqual(["R-7", "R-8"]);
		expect(draft.blocks("circulation")[1]!.data).toEqual({
			resolution: "R-8",
			title: "Old idea",
			date: "2027-02-02",
			result: "withdrawn",
		});
		expect(draft.text).toContain("See below.");
	});

	it("keeps names, weights and votes by link", () => {
		const names = { for: ["Ada Adler"], against: [], abstain: ["Ben Brandt"] };
		const [block] = written("", {
			...LAPTOP,
			result: {
				counts: { for: 1, against: 0, abstain: 1 },
				weights: { for: 2.5, against: 0, abstain: 1 },
			},
			byLink: 1,
			names,
		}).blocks("circulation");
		expect(block!.data).toMatchObject({
			weightedVotes: "2.5/0/1",
			byLink: 1,
			voters: names,
		});
	});

	it("quotes a text, so that it stays text", () => {
		const text =
			"# Not a heading\n- no list\n1. no number\n\n\n```motion\nstatus: accepted\n```\n[[M-1]] {#T-1} @ada :::internal";
		const draft = written("", { ...LAPTOP, body: text });
		expect(draft.agenda).toHaveLength(1);
		expect(draft.blocks()).toHaveLength(1);
		expect(draft.ids).toEqual([]);
		expect(quoted("a *b*\n+ c\n2) d")).toBe("a \\*b\\*\\\n\\+ c\\\n2\\) d");
	});
});

describe("the head of a record in a PDF", () => {
	beforeEach(() =>
		setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
	);
	afterEach(() => setContextProvider(() => undefined));

	it("says everything the block does, escaped", () => {
		const html = recordHead({
			resolution: "R-7",
			title: "<b>Laptop</b>",
			date: "2027-02-01",
			result: "accepted",
			votes: "2/0/1",
			weightedVotes: "3/0/1",
			byLink: 1,
			motion: "M-31",
			voters: { for: ["Ada", "Ben"], abstain: ["Cleo"] },
		});
		expect(html).toContain("<strong>R-7 &lt;b&gt;Laptop&lt;/b&gt;</strong>");
		expect(html.match(/<p>[^<]*<\/p>/g)).toEqual([
			"<p>Accepted on February 1, 2027</p>",
			"<p>2 for, 0 against, 1 abstained</p>",
			"<p>By weight: 3 for, 0 against, 1 abstained</p>",
			"<p>1 vote came through a personal link.</p>",
			"<p>For: Ada, Ben</p>",
			"<p>Abstained: Cleo</p>",
			"<p>Motion M-31</p>",
		]);
	});

	it("leaves out what the block does not say", () => {
		expect(recordHead({ resolution: "R-7" })).toBe(
			"<p><strong>R-7</strong></p>",
		);
		expect(recordHead({ resolution: "R-7", result: "invalid" })).toContain(
			"<p>Not valid</p>",
		);
	});
});
