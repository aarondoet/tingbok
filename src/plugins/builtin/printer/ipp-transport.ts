/*
 * IPP as the built-in transport of a print job: it turns a job into the IPP requests and the printer's answers into
 * the outcomes every transport reports (`types.ts`).
 */
import { JOB_STATE, newRequestId } from "./ipp.ts";
import {
	getJobAttributesRequest,
	isSuccess,
	jobStateOf,
	printerJobIdOf,
	printJobRequest,
	responseOf,
} from "./requests.ts";
import { IppSendError } from "./transport.ts";
import type { PrintProgress, PrintTransport } from "./types.ts";

/** Posts an IPP message to a printer (`transport.ts`). */
export type SendIpp = (uri: string, body: Uint8Array) => Promise<Uint8Array>;

/** What the queue needs of a transport. */
export type JobTransport = Pick<PrintTransport, "send" | "status">;

/** The user name IPP asks for, when no user asked for the job. */
const SYSTEM_USER = "tingbok";

/** What a printer's `job-state` says: a final state, or a job still running. */
export function progressOf(jobState: number | undefined): PrintProgress {
	if (jobState === JOB_STATE.completed) return "completed";
	if (jobState === JOB_STATE.aborted) return "aborted";
	if (jobState === JOB_STATE.canceled) return "canceled";
	return "printing";
}

export function ippTransport(send: SendIpp): Required<JobTransport> {
	return {
		async send({ address, jobName, requestedBy, options, document }) {
			let bytes: Uint8Array;
			try {
				bytes = await send(
					address,
					printJobRequest({
						printerUri: address,
						requestingUser: requestedBy ?? SYSTEM_USER,
						jobName,
						options,
						document,
						requestId: newRequestId(),
					}),
				);
			} catch (error) {
				if (error instanceof IppSendError && error.beforeSend) {
					return { state: "unreachable", reason: error.message };
				}
				throw error;
			}
			const reply = responseOf(bytes);
			// The printer answered, so it may have printed the job: these two end as unknown.
			if (reply === undefined)
				throw new Error("The printer's reply is not IPP");
			if (!isSuccess(reply)) {
				return {
					state: "refused",
					reason: `The printer refused the job (status ${reply.code.toString(16)})`,
				};
			}
			const id = printerJobIdOf(reply);
			if (id === undefined) throw new Error("The printer named no job");
			return { state: progressOf(jobStateOf(reply)), handle: String(id) };
		},
		async status({ address, requestedBy, handle }) {
			const reply = responseOf(
				await send(
					address,
					getJobAttributesRequest({
						printerUri: address,
						requestingUser: requestedBy ?? SYSTEM_USER,
						printerJobId: Number(handle),
						requestId: newRequestId(),
					}),
				),
			);
			return progressOf(reply && jobStateOf(reply));
		},
	};
}
