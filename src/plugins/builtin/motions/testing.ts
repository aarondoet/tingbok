/* What the component tests of this plugin share: motions, places and a card as the server answers them. */
import type { CardDto, MotionDto, PlaceDto } from "./actions.ts";

export const motionDto = (over: Partial<MotionDto> = {}): MotionDto => ({
	id: "M-1",
	typeId: "board",
	typeName: "Board",
	proposers: [],
	tags: [],
	body: "Buy a shed",
	draft: false,
	outside: false,
	createdOn: "2026-03-02",
	appearances: 1,
	...over,
});

export const placeDto = (over: Partial<PlaceDto> = {}): PlaceDto => ({
	protocolId: "p-1",
	slug: "board-1",
	title: "Board meeting",
	typeName: "Board",
	date: "2026-03-02",
	draft: false,
	kind: "occurrence",
	internal: false,
	sheet: false,
	...over,
});

export const cardDto = (over: Partial<CardDto> = {}): CardDto => ({
	people: true,
	printable: false,
	locked: false,
	proposers: [],
	majorityPlaceholder: false,
	...over,
});

export const anna = {
	written: "anna",
	person: {
		personId: "P-1",
		name: "Anna",
		kind: "member" as const,
		archived: false,
		forgotten: false,
	},
};
