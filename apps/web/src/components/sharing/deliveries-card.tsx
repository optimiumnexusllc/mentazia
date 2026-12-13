import { tl } from "@workspace/i18n";
import type { DeliveryEntry } from "@workspace/lib/agency";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { formatDateTime } from "@/components/sharing/format";

const STATUS: Record<
	DeliveryEntry["status"],
	{ fr: string; en: string; variant: "secondary" | "destructive" | "outline" }
> = {
	sent: { fr: "Envoyé", en: "Sent", variant: "secondary" },
	failed: { fr: "Échec", en: "Failed", variant: "destructive" },
	skipped: { fr: "Désinscrit", en: "Unsubscribed", variant: "outline" },
};

export function DeliveriesCard({ deliveries }: { deliveries: DeliveryEntry[] }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Historique des envois", "Sending History")}</CardTitle>
				<CardDescription>
					{tl("Les 30 derniers e-mails, tests compris.", "The last 30 e-mails, tests included.")}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{deliveries.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Aucun envoi pour l’instant.", "Nothing sent yet.")}</p>
				) : (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Date", "Date")}</TableHead>
								<TableHead>{tl("Destinataire", "Recipient")}</TableHead>
								<TableHead>{tl("Type", "Type")}</TableHead>
								<TableHead>{tl("Résultat", "Result")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{deliveries.map((entry) => {
								const status = STATUS[entry.status];
								return (
									<TableRow key={entry.id}>
										<TableCell>{formatDateTime(entry.createdAt)}</TableCell>
										<TableCell>{entry.recipient}</TableCell>
										<TableCell>
											{entry.kind === "test"
												? tl("Test", "Test")
												: tl(`Rapport ${entry.periodDays} jours`, `${entry.periodDays}-day report`)}
										</TableCell>
										<TableCell>
											<Badge variant={status.variant}>{tl(status.fr, status.en)}</Badge>
											{entry.error && <span className="mt-1 block text-xs text-destructive">{entry.error}</span>}
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
				)}
			</CardContent>
		</Card>
	);
}
