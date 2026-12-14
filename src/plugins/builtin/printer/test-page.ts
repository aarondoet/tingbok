/**
 * A one-page PDF with the given lines of Helvetica text, for an administrator's test page. The text is
 * limited to printable ASCII (anything else becomes `?`), so no font embedding is needed.
 */
export function testPagePdf(lines: readonly string[]): Uint8Array {
	const text = lines.map((line) => escapeText(line));
	const content = [
		"BT",
		"/F1 18 Tf",
		"72 760 Td",
		...text.flatMap((line, index) =>
			index === 0 ? [`(${line}) Tj`] : ["0 -28 Td", `(${line}) Tj`],
		),
		"ET",
	].join("\n");
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [];
	objects.forEach((body, index) => {
		offsets.push(pdf.length);
		pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) {
		pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return new TextEncoder().encode(pdf);
}

/** Escapes PDF string delimiters and replaces characters outside printable ASCII. */
function escapeText(line: string): string {
	let out = "";
	for (const character of line) {
		const code = character.charCodeAt(0);
		if (character === "(" || character === ")" || character === "\\") {
			out += `\\${character}`;
		} else if (code >= 0x20 && code <= 0x7e) {
			out += character;
		} else {
			out += "?";
		}
	}
	return out;
}
