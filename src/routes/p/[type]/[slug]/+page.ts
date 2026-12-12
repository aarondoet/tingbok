import { m } from "#lib/i18n/generated/messages.js";
import type { PageLoad } from "./$types";

export const load: PageLoad = ({ data }) => ({
	...data,
	title: () =>
		data.frontTitle ??
		m.protocol_view_title({ type: data.typeName, date: data.date }),
});
