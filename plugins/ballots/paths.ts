/** The page of a protocol's votes; with a motion, the form for a new vote starts with that one. */
export const votesPage = (protocolId: string, motionId?: string): string =>
	`/x/tingbok/ballots/votes?${new URLSearchParams({
		protocol: protocolId,
		...(motionId === undefined ? {} : { motion: motionId }),
	}).toString()}`;
