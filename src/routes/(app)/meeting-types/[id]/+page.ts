import { m } from "#lib/i18n/generated/messages.js";
import type { PageLoad } from "./$types";

export const load: PageLoad = ({ data }) => ({
	...data,
	title: () => m.meeting_type_page_title({ name: data.name }),
});
