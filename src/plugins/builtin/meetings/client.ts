import { defineClient } from "@tingbok/plugin-sdk";
import ApprovalPanel from "./ApprovalPanel.svelte";
import MeetingBlock from "./MeetingBlock.svelte";
import NextMeetingCard from "./NextMeetingCard.svelte";
import TypeSettings from "./TypeSettings.svelte";
import UpcomingMeetingsWidget from "./UpcomingMeetingsWidget.svelte";

// The `meeting` block is drawn in the text and in its previews; the "Next meeting" card sits in the sidebar of
// every protocol, after the attendance panel; the approval panel sits below the read-only view of a published one.
// The type's settings are a section of the meeting type form, before the calendar's shared calendar.
export default defineClient(({ ui }) => {
	// The block shows what was written, so the same component serves where the protocol is read.
	ui.render("meeting", MeetingBlock, { view: MeetingBlock });
	ui.slot("protocol.sidebar", NextMeetingCard, { order: 20 });
	ui.dashboardWidget(UpcomingMeetingsWidget);
	ui.slot("protocol.view.footer", ApprovalPanel, { order: 10 });
	ui.slot("type.form.section", TypeSettings, { order: 20 });
});
