/**
 * Turns one of our own SVGs into a PNG in the browser, for people whose printer
 * or design tool doesn't take SVG. The SVG is self-contained, so the canvas stays clean.
 */
export async function downloadSvgAsPng(svgUrl: string, filename: string, width: number): Promise<void> {
	const response = await fetch(svgUrl);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const svg = await response.text();
	// A data: URL, not a blob: one: the app's Content-Security-Policy allows data: images only.
	const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	const image = new Image();
	image.decoding = "async";
	await new Promise<void>((resolve, reject) => {
		image.onload = () => resolve();
		image.onerror = () => reject(new Error("SVG could not be loaded"));
		image.src = source;
	});
	const ratio = image.naturalHeight / image.naturalWidth || 1;
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = Math.round(width * ratio);
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Canvas unavailable");
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const png = await new Promise<Blob>((resolve, reject) =>
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))), "image/png"),
	);
	const link = document.createElement("a");
	link.href = URL.createObjectURL(png);
	link.download = filename;
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 5_000);
}
