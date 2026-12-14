import { qrMatrix } from "@workspace/lib/badge/qr";
import { useMemo } from "react";

const QUIET_ZONE = 4;
const BOTH_SIDES = 2;

/** Drawn from the matrix rather than injected markup, so nothing of the URI reaches the DOM as HTML. */
export function TotpQr({ uri, label }: { uri: string; label: string }) {
	const { size, path } = useMemo(() => {
		const matrix = qrMatrix(uri);
		const cells = Array.from({ length: matrix.size * matrix.size }, (_, index) => {
			const row = Math.floor(index / matrix.size);
			const col = index % matrix.size;
			return matrix.isDark(row, col) ? `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z` : "";
		});
		return { size: matrix.size + QUIET_ZONE * BOTH_SIDES, path: cells.join("") };
	}, [uri]);

	return (
		<svg
			viewBox={`0 0 ${size} ${size}`}
			role="img"
			aria-label={label}
			className="size-48 rounded-md border bg-white"
			shapeRendering="crispEdges"
		>
			<path d={path} fill="#111827" />
		</svg>
	);
}
