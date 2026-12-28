/* Sends a file of a draft to the server. */
import { uploadPath } from "./paths.ts";

export type UploadProblem = "gone" | "too-many" | "name" | "size" | "failed";

/** Uploads a file; answers why it was not taken, or nothing. */
export async function uploadFile(
	{ typeId, id }: { typeId: string; id: string },
	file: File,
): Promise<UploadProblem | undefined> {
	const form = new FormData();
	form.set("file", file);
	const response = await fetch(uploadPath(typeId, id), {
		method: "POST",
		body: form,
	});
	// Above the limit of the server, which may be lower than the plugin's.
	if (response.status === 413) return "size";
	if (!response.ok) return "failed";
	return ((await response.json()) as { problem?: UploadProblem }).problem;
}
