import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import type { RoomState } from "./room.ts";
import { spokenKey, type StatusKey, statusKey, statusText } from "./status.ts";

useLocale("en");

const base: RoomState = {
	status: "live",
	readOnly: undefined,
	unsaved: false,
	refusal: undefined,
};

describe("statusKey", () => {
	it.each<[string, Partial<RoomState>, StatusKey]>([
		["a live, saved room", {}, "live-saved"],
		["a live room with unsaved changes", { unsaved: true }, "live-saving"],
		["a room that is connecting", { status: "connecting" }, "connecting"],
		[
			"a room that is waiting to reconnect",
			{ status: "reconnecting" },
			"reconnecting",
		],
		[
			"a room that is waiting with unsaved changes",
			{ status: "reconnecting", unsaved: true },
			"reconnecting-unsaved",
		],
		[
			"a closed room",
			{ status: "closed", readOnly: "access-ended" },
			"access-ended",
		],
		[
			"a closed room with unsaved changes",
			{ status: "closed", readOnly: "access-ended", unsaved: true },
			"access-ended-unsaved",
		],
		["a read-only page", { readOnly: "permission" }, "read-only-permission"],
		["a published protocol", { readOnly: "locked" }, "read-only-locked"],
		[
			"a refused user",
			{ readOnly: "refused", unsaved: true },
			"read-only-refused",
		],
		[
			"a change that is too large",
			{ refusal: "too-large", unsaved: true },
			"refused-too-large",
		],
		[
			"a full room",
			{ refusal: "room-full", unsaved: true },
			"refused-room-full",
		],
		[
			"a locked agenda",
			{ refusal: "agenda-locked", readOnly: "refused", unsaved: true },
			"refused-agenda-locked",
		],
	])("shows %s", (_name, change, key) => {
		expect(statusKey({ ...base, ...change })).toBe(key);
	});

	it("shows the read-only state before a refusal", () => {
		expect(
			statusKey({
				...base,
				readOnly: "permission",
				refusal: "too-large",
				unsaved: true,
			}),
		).toBe("read-only-permission");
	});
});

describe("spokenKey", () => {
	it("speaks the live states as one announcement", () => {
		expect(spokenKey("live-saved")).toBe("live");
		expect(spokenKey("live-saving")).toBe("live");
		expect(spokenKey("reconnecting")).toBe("reconnecting");
	});
});

describe("statusText", () => {
	it("has a text for every key", () => {
		const keys: (StatusKey | "live")[] = [
			"connecting",
			"live",
			"live-saved",
			"live-saving",
			"reconnecting",
			"reconnecting-unsaved",
			"access-ended",
			"access-ended-unsaved",
			"read-only-permission",
			"read-only-locked",
			"read-only-refused",
			"refused-too-large",
			"refused-room-full",
			"refused-agenda-locked",
		];
		for (const key of keys) expect(statusText(key)).not.toBe("");
		expect(statusText("live-saved")).toBe("Connected. All changes are saved.");
		expect(statusText("live")).toBe("Connected.");
	});
});
