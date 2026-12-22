/*
 * The outbound allow-list (ADR 0067) is implemented in the plugin SDK, so that a plugin can declare its own
 * allow-list with the same schema (`outboundAllowList`). The host re-exports it here.
 */
export {
	grantFor,
	isOutboundAllowList,
	type Grant,
	type HostEntry,
	NO_OUTBOUND_POLICY,
	type OutboundPolicy,
	OutboundPolicyError,
	parseOutboundPolicy,
	readOutboundPolicy,
} from "@tingbok/plugin-sdk";
