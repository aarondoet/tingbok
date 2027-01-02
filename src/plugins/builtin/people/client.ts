import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const GroupPicker = lazy(() => import("./GroupPicker.svelte"));
const GroupSettingWidget = lazy(() => import("./GroupSettingWidget.svelte"));
const GroupsPage = lazy(() => import("./GroupsPage.svelte"));
const PeoplePage = lazy(() => import("./PeoplePage.svelte"));
const PersonChip = lazy(() => import("./PersonChip.svelte"));
const PersonPicker = lazy(() => import("./PersonPicker.svelte"));
const SearchHandleField = lazy(() => import("./SearchHandleField.svelte"));

// The pages are served under /x/builtin/people/…; both need `builtin:people.manage` on the server.
export default defineClient(({ ui }) => {
	ui.route("/", PeoplePage, { title: m.page_people_title });
	ui.route("/groups", GroupsPage, { title: m.page_groups_title });
	ui.settingWidget("people-group", GroupSettingWidget);
	ui.override("builtin:search/HandleField", SearchHandleField);
	ui.navItem({ label: m.nav_people, href: "/x/builtin/people", order: 40 });
	ui.navItem({
		label: m.nav_groups,
		href: "/x/builtin/people/groups",
		order: 41,
	});
	return { PersonPicker, GroupPicker, PersonChip };
});
