/**
 * /admin/barometer — the panels of the public AI-visibility barometer: a sector, a country, public questions and
 * the brands to look for. Read once a month within a call budget; never from customers' data.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { pageHead } from "@/lib/route-head";
import {
	type AdminBarometerView,
	deleteBarometerPanelFn,
	getBarometerAdminFn,
	runBarometerPanelFn,
	saveBarometerPanelFn,
} from "@/server/barometer-fn";

export const Route = createFileRoute("/_authed/admin/barometer")({
	staticData: { crumb: "Baromètre" },
	head: pageHead({ title: "Baromètre", description: "Panels du baromètre public de la visibilité IA." }),
	component: AdminBarometerPage,
});

const QUERY_KEY = ["admin", "barometer"];
type Panel = AdminBarometerView["panels"][number];

interface Draft {
	id?: string;
	slug: string;
	sectorFr: string;
	sectorEn: string;
	country: string;
	language: string;
	prompts: string;
	brands: string;
	enabled: boolean;
}

const EMPTY: Draft = {
	slug: "",
	sectorFr: "",
	sectorEn: "",
	country: "SN",
	language: "fr",
	prompts: "",
	brands: "",
	enabled: true,
};

function draftOf(panel: Panel): Draft {
	return {
		id: panel.id,
		slug: panel.slug,
		sectorFr: panel.sectorFr,
		sectorEn: panel.sectorEn,
		country: panel.country,
		language: panel.language,
		prompts: panel.prompts.join("\n"),
		brands: panel.brands.map((brand) => [brand.name, brand.aliases.join(", ")].filter(Boolean).join(" | ")).join("\n"),
		enabled: panel.enabled,
	};
}

/** "Orange Money | OM, Orange" → { name, aliases }. */
function parseBrands(text: string) {
	return text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [name = "", aliases = ""] = line.split("|");
			return {
				name: name.trim(),
				aliases: aliases
					.split(",")
					.map((alias) => alias.trim())
					.filter(Boolean),
			};
		});
}

function AdminBarometerPage() {
	const { data, isPending, error } = useQuery({ queryKey: QUERY_KEY, queryFn: () => getBarometerAdminFn() });
	const [draft, setDraft] = useState<Draft | null>(null);
	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">
					{tl("Baromètre de la Visibilité IA", "AI Visibility Barometer")}
				</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Chaque panel pose des questions publiques d’un secteur, dans un pays, à chaque moteur configuré, une fois par mois, et compte les marques citées. Aucune donnée de client n’y entre. Les résultats s’affichent sur la page publique /barometre dès qu’un mois réunit assez de réponses.",
						"Each panel asks a sector’s public questions, in one country, to each configured engine, once a month, and counts the brands named. No customer data goes in. Results show on the public /barometre page once a month has enough answers.",
					)}
				</p>
			</div>
			{isPending ? (
				<Skeleton className="h-80 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<>
					<Card>
						<CardHeader>
							<CardTitle>{tl("Réglages de l’Instance", "Instance Settings")}</CardTitle>
							<CardDescription>
								{data.enabled
									? tl(
											`Activé. Budget : ${data.budget} requêtes par mois. Moteurs : ${data.targets.join(", ") || "aucun configuré"}.`,
											`On. Budget: ${data.budget} calls a month. Engines: ${data.targets.join(", ") || "none configured"}.`,
										)
									: tl(
											"Désactivé : ajoutez BAROMETER_ENABLED=1 au .env (et, si besoin, BAROMETER_TARGETS et BAROMETER_MAX_CALLS_PER_MONTH), puis redémarrez.",
											"Off: add BAROMETER_ENABLED=1 to .env (and, if needed, BAROMETER_TARGETS and BAROMETER_MAX_CALLS_PER_MONTH), then restart.",
										)}
							</CardDescription>
						</CardHeader>
						<CardContent>
							<Button onClick={() => setDraft(EMPTY)}>{tl("Nouveau Panel", "New Panel")}</Button>
						</CardContent>
					</Card>
					{draft ? <PanelForm draft={draft} onClose={() => setDraft(null)} /> : null}
					{data.panels.map((panel) => (
						<PanelCard key={panel.id} panel={panel} enabled={data.enabled} onEdit={() => setDraft(draftOf(panel))} />
					))}
				</>
			)}
		</div>
	);
}

function PanelCard({ panel, enabled, onEdit }: { panel: Panel; enabled: boolean; onEdit: () => void }) {
	const queryClient = useQueryClient();
	const [message, setMessage] = useState<string | null>(null);
	const run = async () => {
		const result = await runBarometerPanelFn({ data: { id: panel.id } });
		setMessage(
			result.ok
				? tl(
						"Relevé demandé : les réponses arrivent dans les minutes qui viennent.",
						"Reading requested: answers arrive in the next minutes.",
					)
				: tl("Le baromètre est désactivé sur cette instance.", "The barometer is off on this instance."),
		);
	};
	const remove = async () => {
		if (!window.confirm(tl("Supprimer ce panel et tous ses relevés ?", "Delete this panel and all its readings?")))
			return;
		await deleteBarometerPanelFn({ data: { id: panel.id } });
		await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
	};
	const latest = panel.latest?.data;
	return (
		<Card>
			<CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="space-y-1.5">
					<CardTitle>
						{panel.sectorFr} · {panel.country}
					</CardTitle>
					<CardDescription>
						{tl(
							`${panel.prompts.length} questions, ${panel.brands.length} marques`,
							`${panel.prompts.length} questions, ${panel.brands.length} brands`,
						)}
						{latest
							? tl(
									` · ${latest.month} : ${latest.answers} réponses${latest.sufficient ? "" : " (insuffisant, non publié)"}`,
									` · ${latest.month}: ${latest.answers} answers${latest.sufficient ? "" : " (not enough, not published)"}`,
								)
							: tl(" · jamais relevé", " · never read")}
					</CardDescription>
				</div>
				<Badge variant={panel.enabled ? "default" : "outline"}>
					{panel.enabled ? tl("Publié", "Published") : tl("Masqué", "Hidden")}
				</Badge>
			</CardHeader>
			<CardContent className="space-y-3">
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" onClick={onEdit}>
						{tl("Modifier", "Edit")}
					</Button>
					<Button variant="outline" onClick={run} disabled={!enabled}>
						{tl("Relever Maintenant", "Read Now")}
					</Button>
					<Button variant="ghost" onClick={remove}>
						{tl("Supprimer", "Delete")}
					</Button>
				</div>
				<p role="status" className="text-sm text-muted-foreground">
					{message ?? ""}
				</p>
			</CardContent>
		</Card>
	);
}

function PanelForm({ draft: initial, onClose }: { draft: Draft; onClose: () => void }) {
	const queryClient = useQueryClient();
	const [draft, setDraft] = useState(initial);
	const [error, setError] = useState<string | null>(null);
	const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
	const save = async () => {
		setError(null);
		try {
			await saveBarometerPanelFn({
				data: {
					id: draft.id,
					slug: draft.slug.trim(),
					sectorFr: draft.sectorFr,
					sectorEn: draft.sectorEn,
					country: draft.country.trim(),
					language: draft.language.trim(),
					prompts: draft.prompts
						.split("\n")
						.map((line) => line.trim())
						.filter(Boolean),
					brands: parseBrands(draft.brands),
					enabled: draft.enabled,
				},
			});
			await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
			onClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	};
	const field = (id: keyof Draft, label: string, hint?: string) => (
		<div className="space-y-1.5">
			<Label htmlFor={`panel-${id}`}>{label}</Label>
			<Input
				id={`panel-${id}`}
				value={String(draft[id] ?? "")}
				onChange={(event) => update({ [id]: event.target.value })}
			/>
			{hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
		</div>
	);
	return (
		<Card>
			<CardHeader>
				<CardTitle>{draft.id ? tl("Modifier le Panel", "Edit Panel") : tl("Nouveau Panel", "New Panel")}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="grid gap-4 sm:grid-cols-2">
					{field("sectorFr", tl("Secteur (Français)", "Sector (French)"))}
					{field("sectorEn", tl("Secteur (Anglais)", "Sector (English)"))}
					{field(
						"country",
						tl("Pays (Code ISO)", "Country (ISO Code)"),
						tl("SN, CI, CM, BJ, TG, ML, BF, GA, CD, FR…", "SN, CI, CM, BJ, TG, ML, BF, GA, CD, FR…"),
					)}
					{field("language", tl("Langue", "Language"), "fr, en…")}
					{field(
						"slug",
						tl("Adresse dans la Page", "Anchor on the Page"),
						tl("Lettres, chiffres et tirets : banques-senegal", "Letters, digits and dashes: banks-senegal"),
					)}
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="panel-prompts">
						{tl("Questions Publiques (Une par Ligne)", "Public Questions (One per Line)")}
					</Label>
					<Textarea
						id="panel-prompts"
						rows={6}
						value={draft.prompts}
						onChange={(event) => update({ prompts: event.target.value })}
					/>
					<p className="text-xs text-muted-foreground">
						{tl(
							"Des questions neutres, sans nom de marque, que tout le monde pourrait poser. 30 au plus.",
							"Neutral questions, without brand names, that anyone could ask. 30 at most.",
						)}
					</p>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="panel-brands">
						{tl("Marques Recherchées (Une par Ligne)", "Brands Looked For (One per Line)")}
					</Label>
					<Textarea
						id="panel-brands"
						rows={6}
						value={draft.brands}
						onChange={(event) => update({ brands: event.target.value })}
					/>
					<p className="text-xs text-muted-foreground">{tl("Nom | variante, variante", "Name | variant, variant")}</p>
				</div>
				<div className="flex items-center gap-2">
					<Switch id="panel-enabled" checked={draft.enabled} onCheckedChange={(enabled) => update({ enabled })} />
					<Label htmlFor="panel-enabled">{tl("Relevé Chaque Mois et Publié", "Read Monthly and Published")}</Label>
				</div>
				{error ? <p className="text-sm text-destructive">{error}</p> : null}
				<div className="flex gap-2">
					<Button onClick={save}>{tl("Enregistrer", "Save")}</Button>
					<Button variant="ghost" onClick={onClose}>
						{tl("Annuler", "Cancel")}
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}
