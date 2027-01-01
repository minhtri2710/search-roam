import { deflateSync } from "node:zlib";

// A small PDF with one line of text a page; a Buffer is a page's whole content as it is, compressed. `locked`:
// encrypted so that opening it takes a password.
export function pdfOf(pages: (string | Buffer)[], locked?: "locked"): Buffer {
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, n) => `${4 + n * 2} 0 R`).join(" ")}] >>`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	for (const [n, text] of pages.entries()) {
		const packed = typeof text !== "string";
		const content = packed ? deflateSync(text).toString("latin1") : text && `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
		objects.push(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + n * 2} 0 R >>`,
			`<< /Length ${content.length}${packed ? " /Filter /FlateDecode" : ""} >>\nstream\n${content}\nendstream`,
		);
	}
	const mark = "00".repeat(32);
	if (locked) objects.push(`<< /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O <${mark}> /U <${mark}> >>`);
	let file = "%PDF-1.4\n";
	const starts = objects.map((object, n) => {
		const start = file.length;
		file += `${n + 1} 0 obj\n${object}\nendobj\n`;
		return start;
	});
	const table = file.length;
	file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const start of starts) file += `${String(start).padStart(10, "0")} 00000 n \n`;
	const encrypt = locked ? ` /Encrypt ${objects.length} 0 R /ID [<${mark}> <${mark}>]` : "";
	return Buffer.from(
		`${file}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n${table}\n%%EOF\n`,
		"latin1",
	);
}
