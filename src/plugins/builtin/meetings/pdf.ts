/*
 * The `meeting` block in a PDF and the other exports: what the block says, as on the page. The host puts the HTML
 * into the document as it is, so every value is escaped here.
 */
import { shownMeeting } from "./block.ts";
import { m } from "./i18n.gen.js";

const escape = (text: string): string =>
	text.replace(/[&<>"']/g, (found) => `&#${found.charCodeAt(0)};`);

/** The HTML of a block, or `undefined` when its fields say nothing. */
export function meetingHtml(
	attributes: Record<string, unknown>,
): string | undefined {
	const { date, title, location, url, agenda } = shownMeeting(attributes);
	const facts = [
		{ label: m.block_date(), value: escape(date) },
		{ label: m.block_location(), value: escape(location) },
		{
			label: m.block_url(),
			value: url && `<a href="${escape(url)}">${escape(url)}</a>`,
		},
	]
		.filter(({ value }) => value !== "")
		.map(({ label, value }) => `${escape(label)}: ${value}`);
	if (facts.length === 0 && title === "" && agenda.length === 0) {
		return undefined;
	}
	const heading = [m.block_label(), title].filter(Boolean).join(": ");
	return [
		`<p><strong>${escape(heading)}</strong></p>`,
		facts.length > 0 ? `<p>${facts.join("<br>")}</p>` : "",
		agenda.length > 0
			? `<p>${escape(m.block_agenda())}:</p><ul>${agenda.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`
			: "",
	].join("");
}
