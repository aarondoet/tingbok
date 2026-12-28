/*
 * The public types of `builtin:meetings`: what other plugins read through `ctx.plugins.get("builtin:meetings")`.
 */

import type { HookSpec, I18nKey } from "@tingbok/plugin-sdk";

/** The approval of a protocol's minutes, as a reader may know it. */
export interface MinutesApproval {
	state: "unapproved" | "approved" | "circulation";
	/** `YYYY-MM-DD`, of an approval at a meeting. */
	date?: string;
	/** The protocol of that meeting, when it is known and the reader may read it. */
	approvingProtocolId?: string;
	/** The public text was changed after the approval. */
	stale?: boolean;
	/** Only for whoever may edit the protocol: the approval motion, and the reference of an approval by circulation. */
	motionId?: string;
	reference?: string;
}

/** A meeting still to come: a planned protocol. */
export interface UpcomingMeeting {
	protocolId: string;
	slug: string;
	typeId: string;
	/** Wall-clock text, `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
	date: string;
	/** The title of the meeting block that planned it. */
	title?: string;
	location?: string;
	/** Only for whoever may read the internal parts of the planned protocol. */
	url?: string;
}

/** The meeting of a planned protocol, as its events name it. */
export interface MeetingPlanned {
	protocolId: string;
	typeId: string;
	/** Wall-clock text, `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
	date: string;
	location?: string;
}

/** A meeting with another date or place, and those it had. */
export interface MeetingMoved extends MeetingPlanned {
	from: { date: string; location?: string };
}

/** Somebody who is invited to a planned meeting, and what they answered. */
export interface MeetingReply {
	personId: string;
	/** Absent until there is an answer. */
	reply?: "accepted" | "declined" | "tentative";
}

/** The approval of a protocol's minutes that is about to be stored. */
export interface ApprovalRequest {
	protocolId: string;
	/** Who approves: an editor in the panel, another plugin, or an approval motion that was accepted. */
	by: "user" | "plugin" | "motion";
	kind: "meeting" | "circulation";
	/** `YYYY-MM-DD`, of an approval at a meeting. */
	date?: string;
	approvingProtocolId?: string;
	motionId?: string;
}

/** What a handler of `protocol.before-approve` returns to refuse. */
export interface ApprovalDenial {
	reason: I18nKey;
}

/** The server-side exports of `builtin:meetings`. */
export interface MeetingsExports {
	/**
	 * The approval of a protocol's minutes. Undefined when the protocol is not published, and for whoever may not
	 * read it.
	 */
	approvalOf(protocolId: string): Promise<MinutesApproval | undefined>;
	/**
	 * The planned protocols from today on that the reader may read, soonest first: those of meeting blocks and
	 * recurrences, and those somebody planned by hand. `limit` is 1 to 200, 50 by default.
	 */
	upcoming(options?: {
		typeId?: string;
		limit?: number;
	}): Promise<UpcomingMeeting[]>;
	/**
	 * Who is invited to the meeting of a protocol and what they answered. Empty when nobody is, and for whoever may not
	 * read the internal parts of the protocol.
	 */
	repliesOf(protocolId: string): Promise<MeetingReply[]>;
	/**
	 * The online meeting URL of a protocol: the one of the meeting block that planned it, else the one another
	 * plugin supplies (`builtin:meetings/meeting.url`), else the default of its type. Undefined when there is
	 * none, and for whoever may not read the internal parts of the protocol.
	 */
	meetingUrlOf(protocolId: string): Promise<string | undefined>;
	/**
	 * Records that a resolution by circulation approved the minutes of a published protocol, with an optional
	 * reference (trimmed, at most 200 characters, else it throws; shown to editors, never on the badge). It replaces
	 * any other approval and its motion link. Refused to whoever may not edit the protocol, and when another plugin
	 * objects (`protocol.before-approve`, an `ActionAbort` with its reason). `approved` is false when the protocol is
	 * not published (or unknown).
	 */
	approveByCirculation(
		protocolId: string,
		reference?: string,
	): Promise<{ approved: boolean }>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:meetings": MeetingsExports;
	}
	interface PluginHookPoints {
		/**
		 * Supplies the online meeting URL of a protocol whose meeting block names none; it goes before the default of
		 * the meeting type. Asked each time the URL is shown or sent, so a handler answers from its own data and never
		 * waits for another server. The URL is an `https` one without credentials, or one of this site, of at most
		 * 2000 characters; any other is ignored. The same URL goes to every reader of the internal parts, to the
		 * calendar events and to the invitations, so it must not be personal.
		 */
		"builtin:meetings/meeting.url": HookSpec<
			{ protocolId: string; typeId: string },
			"resolve",
			string
		>;
		/**
		 * Before the minutes of a protocol count as approved. A reason refuses it. An editor sees the reason; when an
		 * approval motion was accepted, the minutes stay unapproved and the panel shows the reason until an editor
		 * sets the approval again.
		 */
		"builtin:meetings/protocol.before-approve": HookSpec<
			ApprovalRequest,
			"collect",
			ApprovalDenial
		>;
	}
	interface PluginSlots {
		/** On each meeting of the "Next meeting" card and of the dashboard's list. */
		"builtin:meetings/meeting.card": {
			meetingId: string;
			/** Wall-clock text, `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
			date: string;
			/** The planned protocol, for readers of its internal parts. */
			protocolId?: string | undefined;
		};
		/** At the end of the panel that approves the minutes, for editors of a published protocol. */
		"builtin:meetings/approval.panel": {
			protocolId: string;
			state: MinutesApproval["state"];
		};
	}
	interface PluginEvents {
		/** A protocol was planned: by a meeting block, a recurrence, a person or another plugin. */
		"builtin:meetings/meeting.planned": MeetingPlanned;
		/** A planned protocol has another date, time or place. */
		"builtin:meetings/meeting.moved": MeetingMoved;
		/** A planned protocol was deleted before its meeting started. */
		"builtin:meetings/meeting.cancelled": MeetingPlanned;
		/**
		 * The approval of a protocol's minutes changed: `approved` (with `date`, `YYYY-MM-DD`, and the approving
		 * protocol when known), `circulation`, `stale` (republished with another text since) or `unapproved`.
		 */
		"builtin:meetings/protocol.approval-changed": {
			protocolId: string;
			state: "approved" | "circulation" | "stale" | "unapproved";
			date?: string;
			approvingProtocolId?: string;
		};
	}
}
