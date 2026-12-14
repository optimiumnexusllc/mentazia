import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import type { getBillingAuditFn } from "@/server/billing-config-fn";
import { dateTime, modeLabel } from "./billing-format";

type Entry = Awaited<ReturnType<typeof getBillingAuditFn>>[number];

const ACTION_LABEL: Record<string, () => string> = {
	"webhook.repair": () => tl("Créer / réparer le webhook", "Create / repair webhook"),
	"webhook.rotate": () => tl("Renouveler le secret", "Rotate secret"),
	"prices.sync": () => tl("Synchroniser les prix", "Synchronize prices"),
};

const OUTCOME: Record<Entry["outcome"], { label: () => string; variant: "secondary" | "destructive" | "outline" }> = {
	ok: { label: () => tl("Fait", "Done"), variant: "secondary" },
	error: { label: () => tl("Échec", "Failed"), variant: "destructive" },
	denied: { label: () => tl("Refusé", "Refused"), variant: "outline" },
};

export function AuditCard({ entries }: { entries: Entry[] }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Journal des Actions", "Action Log")}</CardTitle>
				<CardDescription>
					{tl(
						"Chaque action tentée sur cette page, refus compris : qui, quoi, quand, avant et après. Aucun secret n’y figure.",
						"Every action tried on this page, refusals included: who, what, when, before and after. No secret appears in it.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{entries.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Aucune action pour l’instant.", "No action yet.")}</p>
				) : (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Date", "Date")}</TableHead>
								<TableHead>{tl("Par", "By")}</TableHead>
								<TableHead>{tl("Action", "Action")}</TableHead>
								<TableHead>{tl("Mode", "Mode")}</TableHead>
								<TableHead>{tl("Résultat", "Result")}</TableHead>
								<TableHead>{tl("Détail", "Detail")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{entries.map((entry) => (
								<TableRow key={entry.id}>
									<TableCell className="align-top whitespace-nowrap">{dateTime(entry.at)}</TableCell>
									<TableCell className="align-top">{entry.actorEmail}</TableCell>
									<TableCell className="align-top">{ACTION_LABEL[entry.action]?.() ?? entry.action}</TableCell>
									<TableCell className="align-top">{modeLabel(entry.mode)}</TableCell>
									<TableCell className="align-top">
										<Badge variant={OUTCOME[entry.outcome].variant}>{OUTCOME[entry.outcome].label()}</Badge>
									</TableCell>
									<TableCell className="max-w-md align-top text-sm">
										<p className="break-words">{entry.summary}</p>
										{entry.before || entry.after ? (
											<details className="text-xs text-muted-foreground">
												<summary className="cursor-pointer">{tl("Avant / après", "Before / After")}</summary>
												<pre className="mt-1 max-h-64 overflow-auto rounded bg-muted p-2">
													{`${entry.before ?? "—"}\n→\n${entry.after ?? "—"}`}
												</pre>
											</details>
										) : null}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
			</CardContent>
		</Card>
	);
}
