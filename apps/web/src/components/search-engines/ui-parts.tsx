/** Small pieces shared by the Référencement tabs. */

import { tl } from "@workspace/i18n";
import type { ReactNode } from "react";
import { useState } from "react";

export type Notice = { ok: boolean; text: string } | null;

export function useAction(onChanged: () => Promise<void>, explain: (code: string | null) => string) {
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const act = async (work: () => Promise<{ ok?: boolean; code?: string } | unknown>) => {
		setBusy(true);
		setNotice(null);
		try {
			const result = (await work()) as { ok?: boolean; code?: string } | undefined;
			if (result && result.ok === false) setNotice({ ok: false, text: explain(result.code ?? null) });
			else setNotice({ ok: true, text: tl("Données à jour.", "Data up to date.") });
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	return { busy, notice, act };
}

export function NoticeLine({ notice }: { notice: Notice }) {
	if (!notice) return null;
	return (
		<p role="status" className={notice.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
			{notice.text}
		</p>
	);
}

/** Shown in place of a setting a member can't change. */
export function AdminOnlyNote({ children }: { children?: ReactNode }) {
	return (
		<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
			{children}
			{children ? " " : ""}
			{tl(
				"Seul un administrateur de l’organisation peut modifier cette connexion.",
				"Only an organization admin can change this connection.",
			)}
		</p>
	);
}

export function Stat({ label, value }: { label: string; value: string }) {
	return (
		<div className="rounded-lg border p-3">
			<p className="text-xs text-muted-foreground">{label}</p>
			<p className="mt-1 text-xl font-semibold">{value}</p>
		</div>
	);
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="space-y-2">
			<h3 className="text-sm font-semibold">{title}</h3>
			{children}
		</section>
	);
}

export function shortUrl(url: string): string {
	try {
		const parsed = new URL(url);
		return `${parsed.pathname}${parsed.search}` || "/";
	} catch {
		return url;
	}
}
