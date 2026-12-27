import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { type TypeSettings, typeSettings } from "./manifest.ts";
import { checkForm as check, type TypeForm } from "./type-settings.ts";

const stored = (values: Partial<TypeSettings> = {}) =>
	v.parse(typeSettings, values);
const form = (values: Partial<TypeForm>): TypeForm => ({
	provider: "none",
	openMinutes: 15,
	jitsiUrl: "",
	jitsiAppId: "",
	jitsiSecret: "",
	bbbUrl: "",
	bbbSecret: "",
	...values,
});
/** The services other plugins offer. */
const TALK = "example:talk/rooms";
const checkForm = (sent: TypeForm, saved: TypeSettings) =>
	check(sent, saved, (provider) => provider === TALK);
const jitsi = (values: Partial<TypeForm> = {}) =>
	form({ provider: "jitsi", jitsiUrl: "https://j.example/", ...values });
const bbb = (values: Partial<TypeForm> = {}) =>
	form({
		provider: "bigbluebutton",
		bbbUrl: "https://b.example/bigbluebutton/",
		...values,
	});

describe("the form of a meeting type", () => {
	it("only turns the online meetings off when no server is chosen", () => {
		// The fields of the servers are not shown then, so what they hold is neither checked nor stored.
		expect(
			checkForm(form({ openMinutes: -1, jitsiUrl: "nonsense" }), stored()),
		).toEqual({ patch: { provider: "none" } });
	});

	it("refuses minutes that are no whole number from 0 to a day", () => {
		for (const openMinutes of [-1, 1.5, 1441]) {
			expect(checkForm(jitsi({ openMinutes }), stored())).toEqual({
				problem: "open-minutes",
			});
		}
		for (const openMinutes of [0, 1440]) {
			expect(checkForm(jitsi({ openMinutes }), stored())).toMatchObject({
				patch: { openMinutes },
			});
		}
	});

	it("stores a Jitsi server without tokens, and clears a secret nothing uses any more", () => {
		expect(checkForm(jitsi(), stored({ jitsiSecret: "old" }))).toEqual({
			patch: {
				provider: "jitsi",
				openMinutes: 15,
				jitsiUrl: "https://j.example",
				jitsiAppId: "",
				jitsiSecret: null,
			},
		});
		expect(checkForm(jitsi({ jitsiUrl: "j.example" }), stored())).toEqual({
			problem: "jitsi-url",
		});
	});

	it("asks for the app secret again when the address or the app ID changes", () => {
		const saved = stored({
			jitsiUrl: "https://j.example",
			jitsiAppId: "app",
			jitsiSecret: "s",
		});
		const kept = checkForm(jitsi({ jitsiAppId: "app" }), saved);
		expect(kept).toMatchObject({ patch: { jitsiSecret: "" } });
		for (const change of [
			{ jitsiAppId: "app", jitsiUrl: "https://evil.example" },
			{ jitsiAppId: "app2" },
		]) {
			expect(checkForm(jitsi(change), saved)).toEqual({
				problem: "jitsi-secret",
			});
			expect(
				checkForm(jitsi({ ...change, jitsiSecret: "new" }), saved),
			).toMatchObject({ patch: { jitsiSecret: "new" } });
		}
		expect(checkForm(jitsi({ jitsiAppId: "app" }), stored())).toEqual({
			problem: "jitsi-secret",
		});
	});

	it("asks for the BigBlueButton secret the first time and with each new address", () => {
		expect(checkForm(bbb({ bbbUrl: "" }), stored())).toEqual({
			problem: "bbb-url",
		});
		expect(checkForm(bbb(), stored())).toEqual({ problem: "bbb-secret" });
		expect(checkForm(bbb({ bbbSecret: "s" }), stored())).toEqual({
			patch: {
				provider: "bigbluebutton",
				openMinutes: 15,
				bbbUrl: "https://b.example/bigbluebutton",
				bbbSecret: "s",
			},
		});
		const saved = stored({
			bbbUrl: "https://b.example/bigbluebutton",
			bbbSecret: "s",
		});
		expect(checkForm(bbb(), saved)).toMatchObject({ patch: { bbbSecret: "" } });
		expect(checkForm(bbb({ bbbUrl: "https://evil.example" }), saved)).toEqual({
			problem: "bbb-secret",
		});
	});

	it("stores a service of another plugin while it is offered, and keeps the stored one", () => {
		// The addresses belong to the servers, so they stay as they are.
		const talk = form({ provider: TALK, openMinutes: 5, jitsiUrl: "x" });
		expect(checkForm(talk, stored())).toEqual({
			patch: { provider: TALK, openMinutes: 5 },
		});
		const gone = form({ provider: "example:gone/rooms" });
		expect(checkForm(gone, stored())).toEqual({ problem: "provider" });
		expect(
			checkForm(gone, stored({ provider: "example:gone/rooms" })),
		).toMatchObject({ patch: { provider: "example:gone/rooms" } });
	});
});
