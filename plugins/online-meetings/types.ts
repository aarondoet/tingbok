/*
 * The public types of `tingbok:online-meetings`: the services other plugins add to it
 * (`ctx.plugins.get("tingbok:online-meetings")`), and the event of a person who joins.
 */
import type { I18nKey } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type { RoomAnswer } from "./actions.ts";

/** A room at the video service. */
export interface Room {
	/** A code that stays the same for the meeting and cannot be guessed from its protocol. */
	id: string;
	/** What the service shows as the name of the room: the meeting type and the date, never the title. */
	name: string;
	/** Where the service sends people who leave the room. */
	leaveUrl: string;
	/** Where the service sends people it cannot let in. */
	failedUrl: string;
	/** The protocol and its meeting type, to look something up; they are not meant for the service. */
	protocolId: string;
	typeId: string;
}

/** A person who joins. */
export interface Person {
	/** An ID made for video services: not the account's, and the same in every room. */
	id: string;
	name: string;
	/** Whether the person may edit the protocol. */
	moderator: boolean;
	/** The account, to look something up; it is not meant for the service. */
	userId: string;
}

/** When a meeting can be joined. */
export interface JoinTimes {
	now: Temporal.Instant;
	opens: Temporal.Instant;
	/** When it can no longer be joined. */
	closes: Temporal.Instant;
}

/**
 * A video service of another plugin. An administrator chooses it for a meeting type. While its plugin is off, the
 * meetings of the type have no room: they never move to another service.
 */
export interface VideoProvider {
	/** Lower-case words, unique in the plugin. */
	id: string;
	/** Its name in the settings of a meeting type. */
	label: I18nKey;
	/**
	 * Whether it can be used for a meeting type; without it, always. What it needs to know about a type is in the
	 * settings of its own plugin. It is asked for every meeting in a list, so it must not wait for another server.
	 */
	isReady?(typeId: string): boolean | Promise<boolean>;
	/**
	 * Opens the room at the service, or finds it open. Called when somebody joins, once for everybody who joins
	 * within a few seconds, and with the rights of a visitor; `ctx.asSystem` gives more. When it throws, people are told
	 * to try again, and the log has the message, so it must hold no secrets.
	 */
	open?(room: Room): Promise<void>;
	/** The personal link into the room. It runs for the person who joins; throwing is like in `open`. */
	joinUrl(room: Room, person: Person, times: JoinTimes): Promise<string>;
}

/** The server-side exports of `tingbok:online-meetings`. */
export interface OnlineMeetingsExports {
	/** Adds a video service. Call it in the setup, and again when this plugin is enabled later. */
	registerProvider(provider: VideoProvider): void;
	/** The room of a protocol's meeting as whoever the calling code acts for may use it. */
	roomOf(protocolId: string): Promise<RoomAnswer>;
}

/** A person was sent into the room of a meeting. It is emitted each time, so also when they come back. */
export interface JoinedEvent {
	protocolId: string;
	typeId: string;
	userId: string;
	moderator: boolean;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"tingbok:online-meetings": OnlineMeetingsExports;
	}
	interface PluginEvents {
		"tingbok:online-meetings/meeting.joined": JoinedEvent;
	}
}
