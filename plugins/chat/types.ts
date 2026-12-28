/* The plain values that the browser and the server share. This file imports nothing. */

/** The services a channel can post to: an incoming webhook in Slack's format, or an Apprise API. */
export const KINDS = ["slack", "apprise"] as const;
export type Kind = (typeof KINDS)[number];

/** What a meeting type can announce by itself; reminders come from its rules. */
export const EVENTS = [
	"published",
	"approved",
	"motion-decided",
	"todo-assigned",
] as const;
export type ChatEvent = (typeof EVENTS)[number];

/** What a message in the log is about. */
export type Occasion = ChatEvent | "rule" | "test";

/** `failed` is final until somebody sends the message again, and `refused` for good: another plugin kept it back. */
export const STATES = ["queued", "sent", "failed", "refused"] as const;
export type State = (typeof STATES)[number];

/** The channels of a meeting type, each with what it announces there. */
export type Subscription = { channel: string; events: ChatEvent[] };

export const NAME_MAX = 100;
export const ADDRESS_MAX = 2000;
export const TAG_MAX = 200;
export const TEXT_MAX = 1000;
export const CHANNELS_MAX = 50;

/** The rule action and the control that chooses its channel. */
export const RULE_ACTION = "tingbok:chat/send-message";
export const CHANNEL_WIDGET = "tingbok:chat/channel";
