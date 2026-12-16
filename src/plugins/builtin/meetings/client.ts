import { defineClient } from "@tingbok/plugin-sdk";
import MeetingBlock from "./MeetingBlock.svelte";
import NextMeetingCard from "./NextMeetingCard.svelte";
import UpcomingMeetingsWidget from "./UpcomingMeetingsWidget.svelte";

// The `meeting` block is drawn in the text and in its previews; the "Next meeting" card sits in the sidebar of
// every protocol, after the attendance panel.
export default defineClient(({ ui }) => {
	ui.render("meeting", MeetingBlock);
	ui.slot("protocol.sidebar", NextMeetingCard, { order: 20 });
	ui.dashboardWidget(UpcomingMeetingsWidget);
});
