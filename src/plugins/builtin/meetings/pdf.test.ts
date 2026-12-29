import { describe, expect, it, vi } from "vitest";
import { meetingHtml } from "./pdf.ts";

vi.mock("./i18n.gen.js", () => ({
	m: {
		block_label: () => "Meeting",
		block_date: () => "Date",
		block_location: () => "Location",
		block_url: () => "Online meeting",
		block_agenda: () => "Agenda",
	},
}));

describe("a meeting block in an export", () => {
	it("says everything the block says", () => {
		expect(
			meetingHtml({
				id: "N-4",
				date: "2027-02-01 19:00",
				title: "Board meeting",
				location: "Room 2",
				url: "https://meet.example.org/board",
				agenda: ["Opening", "Budget"],
			}),
		).toBe(
			"<p><strong>Meeting: Board meeting</strong></p>" +
				"<p>Date: 2027-02-01 19:00<br>Location: Room 2<br>" +
				'Online meeting: <a href="https://meet.example.org/board">https://meet.example.org/board</a></p>' +
				"<p>Agenda:</p><ul><li>Opening</li><li>Budget</li></ul>",
		);
	});

	it("leaves out what is not there", () => {
		expect(meetingHtml({ date: "2027-02-01" })).toBe(
			"<p><strong>Meeting</strong></p><p>Date: 2027-02-01</p>",
		);
		expect(meetingHtml({ title: "Party" })).toBe(
			"<p><strong>Meeting: Party</strong></p>",
		);
		expect(meetingHtml({ agenda: ["Budget"] })).toBe(
			"<p><strong>Meeting</strong></p><p>Agenda:</p><ul><li>Budget</li></ul>",
		);
		expect(meetingHtml({})).toBeUndefined();
	});

	it("never lets the text become markup, and links only what a block may name", () => {
		const html = meetingHtml({
			date: "<i>soon</i>",
			title: "A & B",
			location: "<script>1</script>",
			url: "javascript:alert(1)",
			agenda: ["<b>x</b>"],
		})!;
		expect(html).not.toMatch(/<(?:i|b|script|a)\b/);
		expect(html).toContain("A &#38; B");
		expect(html).not.toContain("javascript");
		expect(meetingHtml({ url: 'https://meet.example.org/?a="b"&c' })).toContain(
			'href="https://meet.example.org/?a=&#34;b&#34;&#38;c"',
		);
	});
});
