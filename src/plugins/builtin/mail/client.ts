import { defineClient } from "@tingbok/plugin-sdk";
import MailAdmin from "./MailAdmin.svelte";
import RecipientWidget from "./RecipientWidget.svelte";
import TypeSettings from "./TypeSettings.svelte";

// The administration of mail sits in the admin settings: the delivery log, retries and a test mail. The recipients
// and templates of a meeting type are a section of the type's form; a rule's are in the generated form of the rule, with
// this plugin's control for a recipient.
export default defineClient(({ ui }) => {
	ui.settingsPanel("admin", MailAdmin);
	ui.slot("type.form.section", TypeSettings, { order: 60 });
	ui.settingWidget("builtin:mail/recipient", RecipientWidget);
});
