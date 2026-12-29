/* The address that takes the pieces of a recording. */
const ROUTES = "/api/v1/plugins/tingbok/ai-assist";
export const PIECE_ROUTE =
	"/protocols/:protocolId/recordings/:recordingId/parts/:part/pieces/:piece";

export const piecePath = ({
	protocolId,
	recordingId,
	part,
	piece,
}: {
	protocolId: string;
	recordingId: string;
	part: number;
	piece: number;
}): string =>
	`${ROUTES}/protocols/${protocolId}/recordings/${recordingId}/parts/${part}/pieces/${piece}`;
