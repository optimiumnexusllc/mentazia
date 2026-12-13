/**
 * Before and after, readable: one-line values side by side in two labelled
 * rows, longer texts as a line diff where removed and added lines carry a sign
 * and a hidden word, not only a color.
 */

import { tl } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";

export interface DiffLine {
	readonly label: string;
	readonly before: string | null;
	readonly after: string | null;
}

type Op = { readonly kind: "same" | "removed" | "added"; readonly text: string };

const MAX_DIFF_LINES = 400;

const MAX_SHORT_CHARS = 200;

type Table = readonly (readonly number[])[];

function lcsTable(a: readonly string[], b: readonly string[]): Table {
	const empty = new Array<number>(b.length + 1).fill(0);
	return a.reduceRight<number[][]>(
		(rows, line) => {
			const below = rows[0] ?? empty;
			const row = b.reduceRight<number[]>(
				(cells, other, j) => {
					cells[j] = line === other ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, cells[j + 1] ?? 0);
					return cells;
				},
				new Array<number>(b.length + 1).fill(0),
			);
			rows.unshift(row);
			return rows;
		},
		[empty],
	);
}

function walk(a: readonly string[], b: readonly string[], table: Table, i: number, j: number): Op[] {
	if (i >= a.length) return b.slice(j).map((text) => ({ kind: "added", text }));
	if (j >= b.length) return a.slice(i).map((text) => ({ kind: "removed", text }));
	if (a[i] === b[j]) return [{ kind: "same", text: a[i] ?? "" }, ...walk(a, b, table, i + 1, j + 1)];
	const skipOld = table[i + 1]?.[j] ?? 0;
	const skipNew = table[i]?.[j + 1] ?? 0;
	return skipOld >= skipNew
		? [{ kind: "removed", text: a[i] ?? "" }, ...walk(a, b, table, i + 1, j)]
		: [{ kind: "added", text: b[j] ?? "" }, ...walk(a, b, table, i, j + 1)];
}

/** Longest common subsequence over lines; past the cap, everything old is removed and everything new added. */
export function lineDiff(before: string, after: string): Op[] {
	const a = before.split("\n");
	const b = after.split("\n");
	if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
		return [
			...a.map((text) => ({ kind: "removed" as const, text })),
			...b.map((text) => ({ kind: "added" as const, text })),
		];
	}
	return walk(a, b, lcsTable(a, b), 0, 0);
}

const SIGNS = { same: " ", removed: "−", added: "+" } as const;

function UnifiedDiff({ before, after }: { before: string; after: string }) {
	const ops = lineDiff(before, after);
	return (
		<pre className="max-h-80 overflow-auto rounded-md border text-xs leading-relaxed">
			{ops.map((op, index) => (
				<div
					// Lines repeat, so the position is the only stable key.
					key={`${index}-${op.kind}`}
					className={cn(
						"whitespace-pre-wrap break-words px-3",
						op.kind === "removed" && "bg-red-50 text-red-900",
						op.kind === "added" && "bg-emerald-50 text-emerald-900",
					)}
				>
					<span aria-hidden className="mr-2 select-none">
						{SIGNS[op.kind]}
					</span>
					{op.kind !== "same" && (
						<span className="sr-only">
							{op.kind === "removed" ? tl("Supprimé : ", "Removed: ") : tl("Ajouté : ", "Added: ")}
						</span>
					)}
					{op.text || " "}
				</div>
			))}
		</pre>
	);
}

function Value({ title, text, tone }: { title: string; text: string | null; tone: "before" | "after" }) {
	return (
		<div className="grid gap-1 sm:grid-cols-[5rem_1fr] sm:items-baseline">
			<span className="text-xs font-medium text-muted-foreground">{title}</span>
			{text === null ? (
				<span className="text-sm italic text-muted-foreground">{tl("rien", "nothing")}</span>
			) : (
				<span
					className={cn("break-words text-sm", tone === "before" && "text-muted-foreground line-through decoration-1")}
				>
					{text}
				</span>
			)}
		</div>
	);
}

function isShort(text: string | null): boolean {
	return text === null || (!text.includes("\n") && text.length <= MAX_SHORT_CHARS);
}

export function ChangeDiff({ changes }: { changes: readonly DiffLine[] }) {
	if (!changes.length) {
		return <p className="text-sm text-muted-foreground">{tl("Aucun changement à montrer.", "No change to show.")}</p>;
	}
	return (
		<ul className="space-y-4">
			{changes.map((change, index) => (
				<li key={`${change.label}-${index}`} className="space-y-2">
					<p className="text-sm font-medium">{change.label}</p>
					{isShort(change.before) && isShort(change.after) ? (
						<div className="space-y-1">
							<Value title={tl("Avant", "Before")} text={change.before} tone="before" />
							<Value title={tl("Après", "After")} text={change.after} tone="after" />
						</div>
					) : (
						<UnifiedDiff before={change.before ?? ""} after={change.after ?? ""} />
					)}
				</li>
			))}
		</ul>
	);
}
