import * as Y from "@y/y";
import { describe, expect, it, vi } from "vitest";
import { SaveTracker } from "./saves.ts";

function setup() {
	const doc = new Y.Doc();
	const onChange = vi.fn();
	const tracker = new SaveTracker(doc, onChange);
	return { doc, tracker, onChange };
}

describe("SaveTracker", () => {
	it("counts the client's own clock and is saved when nothing was changed", () => {
		const { doc, tracker } = setup();
		expect(tracker.clock).toBe(0);
		expect(tracker.unsaved).toBe(false);
		doc.get("source").insert(0, "abc");
		expect(tracker.clock).toBe(3);
		expect(tracker.unsaved).toBe(true);
	});

	it("ignores the changes of other clients", () => {
		const remote = new Y.Doc();
		remote.get("source").insert(0, "remote");
		const doc = new Y.Doc();
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote));
		const tracker = new SaveTracker(doc);
		expect(tracker.clock).toBe(0);
		expect(tracker.unsaved).toBe(false);
	});

	it("is saved once a handshake answer that covers the changes is acknowledged", () => {
		const { doc, tracker, onChange } = setup();
		doc.get("source").insert(0, "offline");
		tracker.reset();
		tracker.sent("handshake");
		expect(tracker.unsaved).toBe(true);
		tracker.acked();
		expect(tracker.unsaved).toBe(false);
		expect(onChange).toHaveBeenCalled();
	});

	it("is saved at once when the server has everything (nothing to send)", () => {
		const { doc, tracker } = setup();
		doc.get("source").insert(0, "known");
		tracker.reset();
		tracker.upToDate();
		expect(tracker.unsaved).toBe(false);
	});

	it("confirms an update only after the handshake answer of its connection", () => {
		const { doc, tracker } = setup();
		tracker.reset();
		doc.get("source").insert(0, "a");
		tracker.sent("update");
		// The update went before any handshake answer: acknowledging it proves nothing about earlier changes.
		tracker.acked();
		expect(tracker.unsaved).toBe(true);
	});

	it("confirms later updates once the handshake answer is acknowledged", () => {
		const { doc, tracker } = setup();
		tracker.reset();
		doc.get("source").insert(0, "a");
		tracker.sent("handshake");
		doc.get("source").insert(1, "b");
		tracker.sent("update");
		tracker.acked(); // the handshake answer
		expect(tracker.unsaved).toBe(true); // the update is still in flight
		tracker.acked(); // the update
		expect(tracker.unsaved).toBe(false);
	});

	it("keeps the changes unsaved after a refusal, until a later handshake answer closes the gap", () => {
		const { doc, tracker } = setup();
		tracker.reset();
		doc.get("source").insert(0, "a");
		tracker.sent("update");
		tracker.refused();
		doc.get("source").insert(1, "b");
		tracker.sent("update");
		tracker.acked();
		// The second update was sent after the refusal, so it does not prove the first one was stored.
		expect(tracker.unsaved).toBe(true);
		tracker.reset();
		tracker.sent("handshake");
		tracker.acked();
		expect(tracker.unsaved).toBe(false);
	});

	it("keeps the changes unsaved when the handshake answer itself is refused", () => {
		const { doc, tracker } = setup();
		doc.get("source").insert(0, "offline");
		tracker.reset();
		tracker.sent("handshake");
		tracker.refused();
		expect(tracker.unsaved).toBe(true);
	});

	it("ignores an acknowledgement or refusal that nothing waits for", () => {
		const { doc, tracker, onChange } = setup();
		doc.get("source").insert(0, "x");
		tracker.acked();
		tracker.refused();
		expect(tracker.unsaved).toBe(true);
		expect(onChange).not.toHaveBeenCalled();
	});

	it("works without a change listener", () => {
		const doc = new Y.Doc();
		const tracker = new SaveTracker(doc);
		doc.get("source").insert(0, "x");
		tracker.sent("update");
		tracker.acked();
		tracker.refused();
		expect(tracker.unsaved).toBe(true);
	});
});
