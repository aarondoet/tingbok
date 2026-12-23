/*
 * The badge of a published protocol's approval (the `protocol.badges` hook): the state and the date, never the
 * reference text an editor wrote. Core links the approving protocol only for readers who may read it.
 */
import type { ProtocolBadge } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { ApprovalState } from "./approval.ts";
import { m } from "./i18n.gen.js";

export function approvalBadge(state: ApprovalState): ProtocolBadge {
	switch (state.state) {
		case "unapproved":
			return { label: m.approval_badge_unapproved(), tone: "neutral" };
		case "circulation":
			return state.stale
				? { label: m.approval_badge_circulation_stale(), tone: "warning" }
				: { label: m.approval_badge_circulation(), tone: "success" };
		case "approved": {
			const date = Temporal.PlainDate.from(state.date);
			const link =
				state.approvingProtocolId === undefined
					? {}
					: { protocolId: state.approvingProtocolId };
			return state.stale
				? { label: m.approval_badge_stale({ date }), tone: "warning", ...link }
				: {
						label: m.approval_badge_approved({ date }),
						tone: "success",
						...link,
					};
		}
	}
}
