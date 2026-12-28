import { defineClient } from "@tingbok/plugin-sdk";
import GroupPicker from "./GroupPicker.svelte";
import GroupSettingWidget from "./GroupSettingWidget.svelte";
import GroupsPage from "./GroupsPage.svelte";
import { m } from "./i18n.gen.js";
import PeoplePage from "./PeoplePage.svelte";
import PersonChip from "./PersonChip.svelte";
import PersonPicker from "./PersonPicker.svelte";
import SearchHandleField from "./SearchHandleField.svelte";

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
