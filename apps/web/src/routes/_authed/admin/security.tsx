/** The instance's security log, and the settings an operator should fix before going live. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import type { SecurityAction } from "@workspace/lib/security/audit";
import type { PostureFinding } from "@workspace/lib/security/posture";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { pageHead } from "@/lib/route-head";
import { listSecurityEventsFn, type SecurityLogPage } from "@/server/security-fn";

export const Route = createFileRoute("/_authed/admin/security")({
	staticData: { crumb: "Journal de sécurité" },
	head: pageHead({
		title: "Journal de sécurité",
		description: "Connexions, emprunts d’identité, rôles, clés d’API et seconds facteurs de l’instance.",
	}),
	component: AdminSecurity,
});

type SecurityEvent = SecurityLogPage["events"][number];

const LEVEL_LABELS: Record<PostureFinding["level"], () => string> = {
	blocking: () => tl("Bloquant", "Blocking"),
	warning: () => tl("À corriger", "To Fix"),
	info: () => tl("Info", "Info"),
};

function PostureList({ findings }: { findings: PostureFinding[] }) {
	if (findings.length === 0) return null;
	const english = getLocale() === "en";
	return (
		<Alert>
			<AlertTitle>{tl("Réglages à vérifier", "Settings to Check")}</AlertTitle>
			<AlertDescription>
				<ul className="mt-2 space-y-2">
					{findings.map((finding) => (
						<li key={finding.id} className="flex flex-wrap items-baseline gap-2">
							<Badge variant={finding.level === "blocking" ? "destructive" : "outline"}>
								{LEVEL_LABELS[finding.level]()}
							</Badge>
							<span>{english ? finding.en : finding.fr}</span>
						</li>
					))}
				</ul>
			</AlertDescription>
		</Alert>
	);
}

function detailsText(details: SecurityEvent["details"]): string {
	if (!details) return "";
	return Object.entries(details)
		.map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
		.join(" · ");
}

function EventRow({ event, dateFormat }: { event: SecurityEvent; dateFormat: Intl.DateTimeFormat }) {
	const target = event.targetLabel ?? event.targetId;
	return (
		<TableRow>
			<TableCell className="whitespace-nowrap text-xs">{dateFormat.format(new Date(event.createdAt))}</TableCell>
			<TableCell>
				<div className="flex flex-wrap items-center gap-1">
					<code className="text-xs">{event.action}</code>
					{event.outcome === "failure" ? <Badge variant="destructive">{tl("Échec", "Failed")}</Badge> : null}
				</div>
			</TableCell>
			<TableCell className="max-w-48 truncate text-xs">
				{event.actorEmail ?? event.actorUserId ?? "—"}
				{event.impersonatorUserId ? (
					<span className="block text-muted-foreground">
						{tl(`via l’admin ${event.impersonatorUserId}`, `via admin ${event.impersonatorUserId}`)}
					</span>
				) : null}
			</TableCell>
			<TableCell className="max-w-48 truncate text-xs">
				{target ? `${event.targetType ?? ""} ${target}` : "—"}
			</TableCell>
			<TableCell className="text-xs">{event.ipAddress ?? "—"}</TableCell>
			<TableCell className="max-w-64 truncate text-xs text-muted-foreground">{detailsText(event.details)}</TableCell>
		</TableRow>
	);
}

function AdminSecurity() {
	const [search, setSearch] = useState("");
	const [action, setAction] = useState("");
	const [failuresOnly, setFailuresOnly] = useState(false);
	const [page, setPage] = useState(0);
	const debounced = useDebouncedValue(search);
	const dateFormat = new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", {
		dateStyle: "short",
		timeStyle: "medium",
	});

	const { data, error, isPending } = useQuery({
		queryKey: ["admin", "security-events", debounced, action, failuresOnly, page],
		queryFn: () =>
			listSecurityEventsFn({
				data: {
					search: debounced || undefined,
					action: (action || undefined) as SecurityAction | undefined,
					outcome: failuresOnly ? "failure" : undefined,
					page,
				},
			}),
		placeholderData: keepPreviousData,
	});

	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Journal de sécurité", "Security Log")}</h1>
				<p className="text-muted-foreground">
					{tl(
						"Connexions, emprunts d’identité, rôles, clés d’API, membres et seconds facteurs. Aucun mot de passe ni secret n’y est enregistré.",
						"Sign-ins, impersonations, roles, API keys, members and second factors. No password or secret is ever recorded.",
					)}
				</p>
			</div>

			{data ? <PostureList findings={data.posture} /> : null}

			<Card>
				<CardHeader>
					<CardTitle>{tl("Événements", "Events")}</CardTitle>
					<CardDescription>
						{data
							? tl(
									`Conservés ${data.retentionDays} jours (SECURITY_EVENTS_RETENTION_DAYS).`,
									`Kept for ${data.retentionDays} days (SECURITY_EVENTS_RETENTION_DAYS).`,
								)
							: null}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex flex-wrap items-end gap-4">
						<div className="space-y-1">
							<Label htmlFor="security-search">{tl("Rechercher", "Search")}</Label>
							<Input
								id="security-search"
								type="search"
								placeholder={tl("E-mail, identifiant ou adresse IP", "Email, id or IP address")}
								value={search}
								onChange={(event) => {
									setSearch(event.target.value);
									setPage(0);
								}}
								className="w-72"
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="security-action">{tl("Action", "Action")}</Label>
							<select
								id="security-action"
								className="h-9 rounded-md border bg-background px-2 text-sm"
								value={action}
								onChange={(event) => {
									setAction(event.target.value);
									setPage(0);
								}}
							>
								<option value="">{tl("Toutes", "All")}</option>
								{(data?.actions ?? []).map((name) => (
									<option key={name} value={name}>
										{name}
									</option>
								))}
							</select>
						</div>
						<label className="flex items-center gap-2 text-sm">
							<input
								type="checkbox"
								checked={failuresOnly}
								onChange={(event) => {
									setFailuresOnly(event.target.checked);
									setPage(0);
								}}
							/>
							{tl("Échecs seulement", "Failures Only")}
						</label>
					</div>

					{error ? <p className="text-sm text-destructive">{error.message}</p> : null}
					{isPending ? <Skeleton className="h-64 w-full" /> : null}
					{data && data.events.length === 0 ? (
						<p className="text-sm text-muted-foreground">{tl("Aucun événement.", "No events.")}</p>
					) : null}
					{data && data.events.length > 0 ? (
						<div className="overflow-x-auto">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{tl("Date", "Date")}</TableHead>
										<TableHead>{tl("Action", "Action")}</TableHead>
										<TableHead>{tl("Auteur", "Actor")}</TableHead>
										<TableHead>{tl("Cible", "Target")}</TableHead>
										<TableHead>{tl("Adresse IP", "IP Address")}</TableHead>
										<TableHead>{tl("Détails", "Details")}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.events.map((event) => (
										<EventRow key={event.id} event={event} dateFormat={dateFormat} />
									))}
								</TableBody>
							</Table>
						</div>
					) : null}
					<div className="flex justify-between">
						<Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
							{tl("Précédent", "Previous")}
						</Button>
						<Button variant="outline" size="sm" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>
							{tl("Suivant", "Next")}
						</Button>
					</div>
				</CardContent>
			</Card>
		</div>
	);
}
