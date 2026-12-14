import { defineClient } from "@tingbok/plugin-sdk";
import MailAdmin from "./MailAdmin.svelte";

// The administration of mail sits in the admin settings: the delivery log, retries and a test mail.
export default defineClient(({ ui }) => {
	ui.settingsPanel("admin", MailAdmin);
});
