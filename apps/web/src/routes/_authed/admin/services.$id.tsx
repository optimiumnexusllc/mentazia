/**
 * /admin/services/$id — one mission for the team: qualify and quote it, plan
 * deliverables (from the brand's data or by hand), write them, send them for
 * approval, publish, and talk with the customer.
 */

import { IconArrowLeft, IconBulb, IconMail, IconPhone, IconPlus, IconWorld } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CURRENCIES, CURRENCY_LABELS } from "@workspace/config/currency";
import { DELIVERABLE_KINDS, SERVICE_OFFERS } from "@workspace/config/geo-services";
import { tl } from "@workspace/i18n";
import { canMoveRequest, deliverableProgress, REQUEST_STATUSES } from "@workspace/lib/geo-services/workflow";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Textarea } from "@workspace/ui/components/textarea";
import { useEffect, useState } from "react";
import { ProgressBar, StatusPill, Timeline } from "@/components/geo-services/parts";
import { TeamDeliverableDialog } from "@/components/geo-services/team-deliverable-dialog";
import { fromLocalInput } from "@/lib/datetime-local";
import { formatDate, kindLabel, lang, offerName, requestStatusLabel } from "@/lib/geo-services-labels";
import { pageHead } from "@/lib/route-head";
import type { MissionView } from "@/server/geo-services";
import {
	addServiceDeliverablesFn,
	commentServicesFn,
	getServiceMissionFn,
	getServiceMissionSuggestionsFn,
	updateServiceMissionFn,
} from "@/server/geo-services-fn";

export const Route = createFileRoute("/_authed/admin/services/$id")({
	staticData: { crumb: "Mission" },
	head: pageHead({ title: "Mission d’accompagnement", description: "Suivi d’une mission d’accompagnement GEO." }),
	component: AdminMission,
});

function AdminMission() {
	const { id } = Route.useParams();
	const queryClient = useQueryClient();
	const queryKey = ["admin", "services", "mission", id];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getServiceMissionFn({ data: { id } }) });
	const refresh = async () => {
		await queryClient.invalidateQueries({ queryKey });
		await queryClient.invalidateQueries({ queryKey: ["admin", "services"] });
	};

	return (
		<div className="space-y-6">
			<Link
				to="/admin/services"
				className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
			>
				<IconArrowLeft className="size-4" />
				{tl("Toutes les missions", "All missions")}
			</Link>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<MissionDetail mission={data} onChanged={refresh} />
			)}
		</div>
	);
}

function MissionDetail({ mission, onChanged }: { mission: MissionView; onChanged: () => Promise<void> }) {
	const [openId, setOpenId] = useState<string | null>(null);
	const progress = deliverableProgress(mission.deliverables.map((item) => item.status));
	const titles = new Map(mission.deliverables.map((item) => [item.id, item.title]));
	const open = mission.deliverables.find((item) => item.id === openId) ?? null;

	return (
		<>
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div className="space-y-1">
					<h1 className="text-3xl font-bold tracking-tight">{mission.company || mission.contactEmail}</h1>
					<p className="text-muted-foreground">
						{offerName(mission.offer)} · {tl("demandé le", "requested on")} {formatDate(mission.createdAt, true)} ·{" "}
						{mission.source === "site" ? tl("site vitrine", "public site") : tl("application", "app")}
						{mission.brandName ? ` · ${tl("marque", "brand")} ${mission.brandName}` : ""}
					</p>
				</div>
				<StatusPill status={mission.status} kind="request" />
			</div>

			<div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
				<div className="space-y-6">
					<RequestCard mission={mission} />
					<DeliverablesCard mission={mission} progress={progress} onOpen={setOpenId} onChanged={onChanged} />
					<Card>
						<CardHeader>
							<CardTitle>{tl("Historique et échanges", "History and messages")}</CardTitle>
						</CardHeader>
						<CardContent className="space-y-4">
							<Timeline events={mission.events} titles={titles} />
							<TeamMessage mission={mission} onChanged={onChanged} />
						</CardContent>
					</Card>
				</div>
				<div className="space-y-6">
					<ManageCard mission={mission} onChanged={onChanged} />
				</div>
			</div>

			<TeamDeliverableDialog
				deliverable={open}
				events={mission.events}
				onClose={() => setOpenId(null)}
				onChanged={onChanged}
			/>
		</>
	);
}

function RequestCard({ mission }: { mission: MissionView }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("La demande", "The request")}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<div className="grid gap-2 sm:grid-cols-2">
					<a href={`mailto:${mission.contactEmail}`} className="flex items-center gap-2 hover:underline">
						<IconMail className="size-4 text-muted-foreground" />
						{mission.contactName ? `${mission.contactName} · ` : ""}
						{mission.contactEmail}
					</a>
					{mission.contactPhone && (
						<a href={`tel:${mission.contactPhone}`} className="flex items-center gap-2 hover:underline">
							<IconPhone className="size-4 text-muted-foreground" />
							{mission.contactPhone}
						</a>
					)}
					{mission.website && (
						<span className="flex items-center gap-2">
							<IconWorld className="size-4 text-muted-foreground" />
							{mission.website}
							{mission.country ? ` · ${mission.country}` : ""}
						</span>
					)}
					<span className="text-muted-foreground">
						{tl("Langue", "Language")} : {mission.locale.toUpperCase()}
					</span>
				</div>
				{mission.interests.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{mission.interests.map((kind) => (
							<Badge key={kind} variant="outline">
								{kindLabel(kind)}
							</Badge>
						))}
					</div>
				)}
				{mission.message && <p className="rounded-md bg-muted/60 p-3 whitespace-pre-wrap">{mission.message}</p>}
			</CardContent>
		</Card>
	);
}

function ManageCard({ mission, onChanged }: { mission: MissionView; onChanged: () => Promise<void> }) {
	const [offer, setOffer] = useState(mission.offer);
	const [amount, setAmount] = useState(mission.quoteAmount?.toString() ?? "");
	const [currency, setCurrency] = useState(mission.quoteCurrency ?? "eur");
	const [notes, setNotes] = useState(mission.internalNotes);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
	useEffect(() => {
		setOffer(mission.offer);
		setAmount(mission.quoteAmount?.toString() ?? "");
		setCurrency(mission.quoteCurrency ?? "eur");
		setNotes(mission.internalNotes);
	}, [mission]);

	const update = async (patch: Parameters<typeof updateServiceMissionFn>[0]["data"], ok: string) => {
		setBusy(true);
		setNotice(null);
		try {
			await updateServiceMissionFn({ data: patch });
			setNotice({ ok: true, text: ok });
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};

	const moves = REQUEST_STATUSES.filter((to) => canMoveRequest(mission.status, to));
	const parsed = amount.trim() === "" ? null : Number.parseInt(amount.replace(/\s/g, ""), 10);

	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Pilotage", "Management")}</CardTitle>
				<CardDescription>
					{tl(
						"« Proposition envoyée » et « En cours » préviennent le client par e-mail.",
						"“Proposal sent” and “Active” notify the customer by email.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<div className="flex flex-wrap gap-2">
					{moves.map((to) => (
						<Button
							key={to}
							size="sm"
							variant={to === "declined" ? "ghost" : "outline"}
							disabled={busy}
							onClick={() => update({ id: mission.id, status: to }, tl("Statut mis à jour.", "Status updated."))}
						>
							→ {requestStatusLabel(to)}
						</Button>
					))}
				</div>
				<div className="space-y-2">
					<Label htmlFor="m-offer">{tl("Offre", "Offer")}</Label>
					<select
						id="m-offer"
						className="h-9 w-full rounded-md border bg-background px-3 text-sm"
						value={offer}
						onChange={(event) => setOffer(event.target.value)}
					>
						{SERVICE_OFFERS.map((item) => (
							<option key={item.id} value={item.id}>
								{item.name[lang()]}
							</option>
						))}
					</select>
				</div>
				<div className="grid grid-cols-[1fr_120px] gap-2">
					<div className="space-y-2">
						<Label htmlFor="m-amount">{tl("Prix mensuel convenu", "Agreed monthly price")}</Label>
						<Input
							id="m-amount"
							inputMode="numeric"
							value={amount}
							onChange={(event) => setAmount(event.target.value)}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="m-currency">{tl("Devise", "Currency")}</Label>
						<select
							id="m-currency"
							className="h-9 w-full rounded-md border bg-background px-2 text-sm"
							value={currency}
							onChange={(event) => setCurrency(event.target.value)}
						>
							{CURRENCIES.map((code) => (
								<option key={code} value={code}>
									{CURRENCY_LABELS[code]}
								</option>
							))}
						</select>
					</div>
				</div>
				<div className="space-y-2">
					<Label htmlFor="m-notes">
						{tl("Notes internes (jamais visibles par le client)", "Internal notes (never shown to the customer)")}
					</Label>
					<Textarea id="m-notes" rows={5} value={notes} onChange={(event) => setNotes(event.target.value)} />
				</div>
				{notice && (
					<p role="status" className={notice.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
						{notice.text}
					</p>
				)}
				<Button
					disabled={busy || (parsed !== null && Number.isNaN(parsed))}
					onClick={() =>
						update(
							{
								id: mission.id,
								offer,
								quoteAmount: parsed,
								quoteCurrency: parsed === null ? null : (currency as "eur"),
								internalNotes: notes,
							},
							tl("Enregistré.", "Saved."),
						)
					}
				>
					{tl("Enregistrer", "Save")}
				</Button>
			</CardContent>
		</Card>
	);
}

function DeliverablesCard({
	mission,
	progress,
	onOpen,
	onChanged,
}: {
	mission: MissionView;
	progress: ReturnType<typeof deliverableProgress>;
	onOpen: (id: string) => void;
	onChanged: () => Promise<void>;
}) {
	const [adding, setAdding] = useState(false);
	const [importing, setImporting] = useState(false);
	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
				<div className="space-y-1.5">
					<CardTitle>{tl("Livrables", "Deliverables")}</CardTitle>
					<CardDescription>
						{tl(
							"Planifiez, rédigez, envoyez au client pour validation, puis publiez avec l’adresse de la page.",
							"Plan, write, send to the customer for approval, then publish with the page address.",
						)}
					</CardDescription>
				</div>
				<div className="flex gap-2">
					{mission.brandId && (
						<Button size="sm" variant="outline" onClick={() => setImporting(!importing)}>
							<IconBulb />
							{tl("Plan proposé", "Proposed plan")}
						</Button>
					)}
					<Button size="sm" onClick={() => setAdding(!adding)}>
						<IconPlus />
						{tl("Ajouter", "Add")}
					</Button>
				</div>
			</CardHeader>
			<CardContent className="space-y-4">
				{progress.total > 0 && (
					<ProgressBar
						percent={progress.percent}
						label={tl(
							`${progress.published} publié(s) sur ${progress.total} · ${progress.awaitingClient} chez le client`,
							`${progress.published} of ${progress.total} published · ${progress.awaitingClient} with the customer`,
						)}
					/>
				)}
				{importing && mission.brandId && (
					<ImportSuggestions
						missionId={mission.id}
						onDone={async () => {
							setImporting(false);
							await onChanged();
						}}
					/>
				)}
				{adding && (
					<AddDeliverable
						missionId={mission.id}
						onDone={async () => {
							setAdding(false);
							await onChanged();
						}}
					/>
				)}
				{mission.deliverables.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Aucun livrable planifié.", "No deliverables planned.")}</p>
				) : (
					<ul className="divide-y">
						{mission.deliverables.map((item) => (
							<li key={item.id}>
								<button
									type="button"
									onClick={() => onOpen(item.id)}
									className="flex w-full flex-wrap items-center gap-3 py-3 text-left hover:bg-muted/40"
								>
									<span className="min-w-0 flex-1">
										<span className="block text-xs font-medium tracking-wide text-muted-foreground uppercase">
											{kindLabel(item.kind)}
										</span>
										<span className="block truncate font-medium">{item.title}</span>
										<span className="block truncate text-sm text-muted-foreground">
											{item.target}
											{item.dueAt ? ` · ${tl("échéance", "due")} ${formatDate(item.dueAt)}` : ""}
										</span>
									</span>
									<StatusPill status={item.status} kind="deliverable" />
								</button>
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}

function ImportSuggestions({ missionId, onDone }: { missionId: string; onDone: () => Promise<void> }) {
	const { data, isPending } = useQuery({
		queryKey: ["admin", "services", "suggestions", missionId],
		queryFn: () => getServiceMissionSuggestionsFn({ data: { id: missionId } }),
	});
	const [picked, setPicked] = useState<Set<number>>(new Set());
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		if (data) setPicked(new Set(data.map((_, index) => index)));
	}, [data]);
	if (isPending) return <Skeleton className="h-32 w-full" />;
	if (!data?.length) {
		return (
			<p className="rounded-md bg-muted/60 p-3 text-sm text-muted-foreground">
				{tl(
					"Pas encore assez de données sur cette marque pour proposer un plan.",
					"Not enough data on this brand yet to propose a plan.",
				)}
			</p>
		);
	}
	const add = async () => {
		setBusy(true);
		try {
			await addServiceDeliverablesFn({
				data: {
					requestId: missionId,
					items: data
						.filter((_, index) => picked.has(index))
						.map((item) => ({ ...item, dueAt: null, origin: "suggested" as const })),
				},
			});
			await onDone();
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/50 p-4">
			<p className="text-sm font-medium">
				{tl("Plan proposé à partir des données de la marque", "Plan proposed from the brand’s data")}
			</p>
			<ul className="space-y-2">
				{data.map((item, index) => (
					<li key={`${item.kind}-${item.target}-${item.title}`}>
						<label className="flex cursor-pointer gap-3 text-sm">
							<input
								type="checkbox"
								className="mt-1 accent-primary"
								checked={picked.has(index)}
								onChange={() => {
									const next = new Set(picked);
									if (next.has(index)) next.delete(index);
									else next.add(index);
									setPicked(next);
								}}
							/>
							<span>
								<span className="font-medium">{item.title}</span>{" "}
								<Badge variant="outline">{kindLabel(item.kind)}</Badge>
								<span className="block text-muted-foreground">{item.brief}</span>
							</span>
						</label>
					</li>
				))}
			</ul>
			<Button size="sm" disabled={busy || picked.size === 0} onClick={add}>
				{tl(`Planifier ${picked.size} livrable(s)`, `Plan ${picked.size} deliverable(s)`)}
			</Button>
		</div>
	);
}

function AddDeliverable({ missionId, onDone }: { missionId: string; onDone: () => Promise<void> }) {
	const [form, setForm] = useState({ kind: "page", title: "", target: "", brief: "", dueAt: "" });
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const submit = async () => {
		setBusy(true);
		setError(null);
		try {
			await addServiceDeliverablesFn({
				data: {
					requestId: missionId,
					items: [{ ...form, dueAt: fromLocalInput(form.dueAt), origin: "manual" }],
				},
			});
			await onDone();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
			<div className="space-y-1.5">
				<Label htmlFor="n-kind">{tl("Type", "Type")}</Label>
				<select
					id="n-kind"
					className="h-9 w-full rounded-md border bg-background px-3 text-sm"
					value={form.kind}
					onChange={(event) => setForm({ ...form, kind: event.target.value })}
				>
					{DELIVERABLE_KINDS.map((kind) => (
						<option key={kind.id} value={kind.id}>
							{kind.label[lang()]}
						</option>
					))}
				</select>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="n-due">{tl("Échéance", "Due date")}</Label>
				<Input
					id="n-due"
					type="datetime-local"
					value={form.dueAt}
					onChange={(event) => setForm({ ...form, dueAt: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5 sm:col-span-2">
				<Label htmlFor="n-title">{tl("Titre", "Title")}</Label>
				<Input
					id="n-title"
					maxLength={200}
					value={form.title}
					onChange={(event) => setForm({ ...form, title: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5 sm:col-span-2">
				<Label htmlFor="n-target">{tl("Cible (site, page ou question)", "Target (site, page or question)")}</Label>
				<Input
					id="n-target"
					value={form.target}
					onChange={(event) => setForm({ ...form, target: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5 sm:col-span-2">
				<Label htmlFor="n-brief">{tl("Brief", "Brief")}</Label>
				<Textarea
					id="n-brief"
					rows={2}
					value={form.brief}
					onChange={(event) => setForm({ ...form, brief: event.target.value })}
				/>
			</div>
			{error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
			<Button className="justify-self-start" disabled={busy || form.title.trim().length < 2} onClick={submit}>
				{tl("Ajouter le livrable", "Add the deliverable")}
			</Button>
		</div>
	);
}

function TeamMessage({ mission, onChanged }: { mission: MissionView; onChanged: () => Promise<void> }) {
	const [body, setBody] = useState("");
	const [busy, setBusy] = useState(false);
	const canWrite = mission.organizationId !== null;
	return (
		<div className="space-y-2">
			<Textarea
				aria-label={tl("Message au client", "Message to the customer")}
				rows={3}
				placeholder={
					canWrite
						? tl("Message au client (envoyé aussi par e-mail)", "Message to the customer (also emailed)")
						: tl(
								"Prospect du site : répondez-lui par e-mail ; vos messages ici sont envoyés à son adresse.",
								"Public-site prospect: your messages here are emailed to them.",
							)
				}
				value={body}
				onChange={(event) => setBody(event.target.value)}
			/>
			<Button
				variant="outline"
				disabled={busy || body.trim() === ""}
				onClick={async () => {
					setBusy(true);
					try {
						await commentServicesFn({ data: { requestId: mission.id, deliverableId: null, body, as: "team" } });
						setBody("");
						await onChanged();
					} finally {
						setBusy(false);
					}
				}}
			>
				{tl("Envoyer au client", "Send to the customer")}
			</Button>
		</div>
	);
}
