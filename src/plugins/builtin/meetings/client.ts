import { defineClient } from "@tingbok/plugin-sdk";
import ApprovalPanel from "./ApprovalPanel.svelte";
import MeetingBlock from "./MeetingBlock.svelte";
import NextMeetingCard from "./NextMeetingCard.svelte";
import UpcomingMeetingsWidget from "./UpcomingMeetingsWidget.svelte";

// The `meeting` block is drawn in the text and in its previews; the "Next meeting" card sits in the sidebar of
// every protocol, after the attendance panel; the approval panel sits below the read-only view of a published one.
export default defineClient(({ ui }) => {
	ui.render("meeting", MeetingBlock);
	ui.slot("protocol.sidebar", NextMeetingCard, { order: 20 });
	ui.dashboardWidget(UpcomingMeetingsWidget);
	ui.slot("protocol.view.footer", ApprovalPanel, { order: 10 });
});
