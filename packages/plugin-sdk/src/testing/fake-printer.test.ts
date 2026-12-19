import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FakePrinter, startFakePrinter } from "./fake-printer.ts";
import {
	decodeMessage,
	encodeRequest,
	type IppGroupInput,
	type IppValue,
	ipp,
	JOB_STATE,
	OPERATION,
} from "./ipp.ts";

describe("the fake printer", () => {
	let printer: FakePrinter;

	beforeEach(async () => {
		printer = await startFakePrinter();
	});

	afterEach(async () => {
		await printer.stop();
	});

	/** Sends a request, as the printer plugin does, and decodes the answer. */
	async function send(
		operation: number,
		groups: Parameters<typeof encodeRequest>[2],
		data?: Uint8Array,
	) {
		const response = await fetch(printer.uri.replace(/^ipp:/, "http:"), {
			method: "POST",
			headers: { "content-type": "application/ipp" },
			body: encodeRequest(operation, 7, groups, data).slice(),
		});
		return {
			status: response.status,
			message: decodeMessage(new Uint8Array(await response.arrayBuffer())),
		};
	}

	const operation = (attributes: Record<string, IppValue>): IppGroupInput => ({
		group: "operation",
		attributes,
	});

	it("answers Get-Printer-Attributes with the printer's state and formats", async () => {
		const { status, message } = await send(OPERATION.getPrinterAttributes, [
			operation({ "attributes-charset": ipp.charset("utf-8") }),
		]);
		expect(status).toBe(200);
		expect(message.code).toBe(0);
		expect(
			message.groups.find((group) => group.group === 0x04)?.attributes[
				"printer-state"
			]?.values,
		).toEqual([3]);
		expect(printer.requests()).toBe(1);
	});

	it("keeps each Print-Job with its document and its job attributes, and reports the job id", async () => {
		const document = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
		const { message } = await send(
			OPERATION.printJob,
			[
				operation({
					"requesting-user-name": ipp.name("Pia"),
					"job-name": ipp.name("Agenda"),
					"document-format": ipp.mime("application/pdf"),
				}),
				{ group: "job", attributes: { copies: ipp.integer(2) } },
			],
			document,
		);
		expect(message.code).toBe(0);
		expect(
			message.groups.find((group) => group.group === 0x02)?.attributes["job-id"]
				?.values,
		).toEqual([1]);
		const [job] = printer.jobs();
		expect(job).toMatchObject({
			id: 1,
			name: "Agenda",
			user: "Pia",
			format: "application/pdf",
			attributes: { copies: 2 },
		});
		expect(job?.document).toEqual(document);
	});

	it("reports a job's state: processing when it is printed, completed by default, and as set", async () => {
		await send(
			OPERATION.printJob,
			[operation({ "job-name": ipp.name("one") })],
			new Uint8Array(),
		);
		const jobAttributes = (id: number) =>
			send(OPERATION.getJobAttributes, [
				operation({ "job-id": ipp.integer(id) }),
			]).then(
				({ message }) => message.groups[0]?.attributes["job-state"]?.values,
			);
		expect(await jobAttributes(1)).toEqual([JOB_STATE.processing]);
		printer.setJobState(1, JOB_STATE.aborted);
		expect(await jobAttributes(1)).toEqual([JOB_STATE.aborted]);
		expect(await jobAttributes(99)).toEqual([JOB_STATE.completed]);
	});

	it("answers an operation it does not know with a client error", async () => {
		const { message } = await send(0x0999, []);
		expect(message.code).toBe(0x0400);
	});

	it("answers a rejected request with a client error, and offline with HTTP 503", async () => {
		printer.setMode("reject");
		expect((await send(OPERATION.getPrinterAttributes, [])).message.code).toBe(
			0x0400,
		);
		printer.setMode("offline");
		expect(
			(
				await fetch(printer.uri.replace(/^ipp:/, "http:"), {
					method: "POST",
					body: new Uint8Array(),
				})
			).status,
		).toBe(503);
		printer.setMode("ok");
		expect((await send(OPERATION.getPrinterAttributes, [])).status).toBe(200);
	});

	it("drops a request without an answer in the drop mode, and still records it", async () => {
		printer.setMode("drop");
		await expect(
			send(
				OPERATION.printJob,
				[operation({ "job-name": ipp.name("lost") })],
				new Uint8Array(),
			),
		).rejects.toThrow();
		expect(printer.requests()).toBe(1);
	});

	it("names a job with no job-name as an empty name", async () => {
		await send(
			OPERATION.printJob,
			[operation({ "requesting-user-name": ipp.name("Pia") })],
			new Uint8Array(),
		);
		expect(printer.jobs()[0]?.name).toBe("");
	});

	it("returns copies of the jobs it has received", () => {
		expect(printer.jobs()).toEqual([]);
		expect(printer.jobs()).not.toBe(printer.jobs());
	});
});
