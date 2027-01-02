import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const AdminCalendars = lazy(() => import("./AdminCalendars.svelte"));
const BlockEvents = lazy(() => import("./BlockEvents.svelte"));
const BlockEventsView = lazy(() => import("./BlockEventsView.svelte"));
const CalendarBadge = lazy(() => import("./CalendarBadge.svelte"));
const CalendarPicker = lazy(() => import("./CalendarPicker.svelte"));
const CalendarTypeSettings = lazy(
	() => import("./CalendarTypeSettings.svelte"),
);
const EventForm = lazy(() => import("./EventForm.svelte"));
const EventList = lazy(() => import("./EventList.svelte"));
const EventRow = lazy(() => import("./EventRow.svelte"));
const EventsPage = lazy(() => import("./EventsPage.svelte"));
const ReplyPage = lazy(() => import("./ReplyPage.svelte"));
const SharedCalendarWidget = lazy(
	() => import("./SharedCalendarWidget.svelte"),
);
const UpcomingWidget = lazy(() => import("./UpcomingWidget.svelte"));
const UserCalendars = lazy(() => import("./UserCalendars.svelte"));

// The components other plugins mount (`CalendarPicker`, `EventForm`, `EventList` and its `EventRow`,
// `CalendarBadge`), and the two settings panels: the user's own calendars, and the instance's (admin).
export default defineClient(({ ui }) => {
	ui.settingsPanel("user", UserCalendars);
	ui.settingsPanel("admin", AdminCalendars);
	ui.settingWidget("calendar-shared", SharedCalendarWidget);
	// The meeting type form: the type's shared calendar, after the section of the meetings plugin.
	ui.slot("type.form.section", CalendarTypeSettings, { order: 30 });
	// The invitations of the user and the events they created, and the page the links in the mails open.
	ui.route("/events", EventsPage, { title: m.events_page_title });
	ui.route("/reply", ReplyPage, { title: m.reply_page_title, public: true });
	ui.navItem({
		label: m.nav_events,
		href: "/x/builtin/calendar/events",
		order: 32,
	});
	// "My upcoming" on the dashboard: the user's own events, from the calendars they chose to show.
	ui.dashboardWidget(UpcomingWidget);
	// The "Upcoming" block, under its name and its alias: a renderer is looked up by the name the fence writes.
	ui.render("calendar", BlockEvents, { view: BlockEventsView });
	ui.render("upcoming", BlockEvents, { view: BlockEventsView });
	return { CalendarPicker, CalendarBadge, EventForm, EventList, EventRow };
});
