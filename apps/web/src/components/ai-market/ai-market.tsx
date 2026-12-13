/**
 * The country and language a brand's AI answers are read from: ChatGPT, Gemini,
 * AI Overviews and Copilot answer the same question differently from Abidjan and
 * from Paris. Chosen per brand, deduced from the website until then.
 */

import { IconAlertTriangle, IconMapPin } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { MARKETS, type MarketLanguage, marketFor } from "@workspace/lib/markets";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { WriteErrorMessage } from "@/components/write-error-message";
import { useWriteErrorMessage } from "@/lib/write-errors";
import { type AiMarketView, getAiMarketFn, setAiMarketFn } from "@/server/ai-market-fn";

export interface AiMarket {
	country: string;
	language: MarketLanguage;
}

const LANGUAGES: Record<MarketLanguage, string> = { fr: "Français", en: "English" };

export function marketName(code: string): string {
	const market = marketFor(code);
	if (!market) return code;
	return getLocale() === "en" ? market.en : market.fr;
}

export const aiMarketKeys = { brand: (brandId: string) => ["ai-market", brandId] as const };

/** Country and language pickers, controlled. */
export function AiMarketFields({
	value,
	onChange,
	disabled,
	idPrefix = "ai-market",
}: {
	value: AiMarket;
	onChange: (next: AiMarket) => void;
	disabled?: boolean;
	idPrefix?: string;
}) {
	const countries = Object.fromEntries(MARKETS.map((market) => [market.code, marketName(market.code)]));
	return (
		<div className="flex flex-wrap items-end gap-3">
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-country`}>{tl("Pays", "Country")}</Label>
				<Select
					items={countries}
					value={value.country}
					disabled={disabled}
					onValueChange={(code) => {
						const market = marketFor(String(code));
						if (market) onChange({ country: market.code, language: market.language as MarketLanguage });
					}}
				>
					<SelectTrigger id={`${idPrefix}-country`} className="w-52">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{MARKETS.map((market) => (
							<SelectItem key={market.code} value={market.code}>
								{countries[market.code]}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-language`}>{tl("Langue", "Language")}</Label>
				<Select
					items={LANGUAGES}
					value={value.language}
					disabled={disabled}
					onValueChange={(language) => onChange({ ...value, language: language as MarketLanguage })}
				>
					<SelectTrigger id={`${idPrefix}-language`} className="w-32">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="fr">{LANGUAGES.fr}</SelectItem>
						<SelectItem value="en">{LANGUAGES.en}</SelectItem>
					</SelectContent>
				</Select>
			</div>
		</div>
	);
}

const EXPECTED_LABELS = {
	native: () => tl("Localisé par le fournisseur", "Localized by the provider"),
	varies: () => tl("Localisé si le fournisseur couvre ce pays", "Localized if the provider covers this country"),
	instruction: () => tl("Pays indiqué au modèle", "Country stated to the model"),
	none: () => tl("Sans localisation (audience par défaut)", "Not localized (default audience)"),
} as const;

function TargetsTable({ targets }: { targets: AiMarketView["targets"] }) {
	if (targets.length === 0) return null;
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>{tl("Plateforme", "Platform")}</TableHead>
					<TableHead>{tl("Prise en compte du pays", "Country Handling")}</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{targets.map((target) => (
					<TableRow key={`${target.model}:${target.provider}`}>
						<TableCell className="font-medium">{target.label}</TableCell>
						<TableCell>
							<span className="inline-flex items-center gap-1.5">
								{target.expected === "none" && (
									<IconAlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
								)}
								{EXPECTED_LABELS[target.expected]()}
							</span>
						</TableCell>
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}

function UnlocalizedNotice({ recent }: { recent: AiMarketView["recent"] }) {
	if (recent.unlocalized.length === 0) return null;
	const list = recent.unlocalized.map((entry) => `${entry.label} (${entry.runs})`).join(", ");
	return (
		<div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
			<IconAlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
			<p>
				{tl(
					`Ces 14 derniers jours, certaines réponses n’ont pas pu être relevées dans ce pays et l’ont été sans localisation : ${list}. Elles restent comptées, mais reflètent l’audience par défaut du fournisseur.`,
					`Over the last 14 days, some answers couldn’t be read from this country and were read unlocalized: ${list}. They still count, but reflect the provider’s default audience.`,
				)}
			</p>
		</div>
	);
}

export function AiMarketCard({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const writeError = useWriteErrorMessage();
	const queryKey = aiMarketKeys.brand(brandId);
	const { data: view, isPending } = useQuery({ queryKey, queryFn: () => getAiMarketFn({ data: { brandId } }) });
	const [draft, setDraft] = useState<AiMarket | null>(null);
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

	if (isPending || !view) return <Skeleton className="h-48 w-full" />;
	const current: AiMarket = { country: view.country, language: view.language };
	const value = draft ?? current;
	const changed = value.country !== current.country || value.language !== current.language;

	const save = async (market: AiMarket | null) => {
		setSaving(true);
		setMessage(null);
		try {
			await setAiMarketFn({ data: { brandId, market } });
			await queryClient.invalidateQueries({ queryKey });
			setDraft(null);
			setMessage({
				ok: true,
				text: tl(
					"Enregistré. Les prochains relevés seront faits depuis ce pays.",
					"Saved. The next readings will be taken from this country.",
				),
			});
		} catch (error) {
			setMessage({ ok: false, text: writeError(error, tl("Échec de l’enregistrement.", "Couldn’t save.")) });
		} finally {
			setSaving(false);
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Pays et langue des relevés IA", "Country and Language of AI Readings")}</CardTitle>
				<CardDescription>
					{tl(
						"Les IA répondent différemment selon le pays de l’internaute. Nous interrogeons ChatGPT, Gemini, Google AI Overviews, AI Mode et Copilot comme un internaute de ce pays, dans cette langue. Le changement s’applique aux prochains relevés ; les réponses passées gardent le pays dans lequel elles ont été relevées.",
						"AI answers differ by the user’s country. We ask ChatGPT, Gemini, Google AI Overviews, AI Mode and Copilot as a user in this country, in this language. A change applies to the next readings; past answers keep the country they were read in.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<AiMarketFields value={value} onChange={setDraft} disabled={saving} />
				{view.deduced && !changed && (
					<p className="text-xs text-muted-foreground">
						{tl(
							"Déduit automatiquement de votre site web. Confirmez ou changez-le.",
							"Deduced from your website. Confirm or change it.",
						)}
					</p>
				)}
				<div className="flex flex-wrap gap-2">
					<Button
						type="button"
						onClick={() => save(value)}
						disabled={saving || (!changed && !view.deduced)}
						className="cursor-pointer"
					>
						{saving ? tl("Enregistrement…", "Saving…") : tl("Enregistrer le Pays", "Save Country")}
					</Button>
					{!view.deduced && (
						<Button
							type="button"
							variant="outline"
							onClick={() => save(null)}
							disabled={saving}
							className="cursor-pointer"
						>
							{tl("Revenir au Pays Déduit", "Use the Deduced Country")}
						</Button>
					)}
				</div>
				{message && (
					<div
						role="status"
						className={
							message.ok
								? "rounded-md bg-green-50 p-3 text-sm text-green-800"
								: "rounded-md bg-destructive/10 p-3 text-sm text-destructive"
						}
					>
						<WriteErrorMessage message={message.text} />
					</div>
				)}
				<UnlocalizedNotice recent={view.recent} />
				<TargetsTable targets={view.targets} />
			</CardContent>
		</Card>
	);
}

/** The current market, discreetly, linking to where it's changed. */
export function AiMarketBadge({ brandId, org, brand }: { brandId: string; org: string; brand: string }) {
	const { data: view } = useQuery({
		queryKey: aiMarketKeys.brand(brandId),
		queryFn: () => getAiMarketFn({ data: { brandId } }),
	});
	if (!view) return null;
	const unlocalized = view.recent.unlocalized.length > 0;
	return (
		<Link
			to="/app/org/$org/brand/$brand/settings/brand"
			params={{ org, brand }}
			className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
			title={tl("Pays et langue des relevés IA", "Country and language of AI readings")}
		>
			<IconMapPin className="h-3.5 w-3.5" aria-hidden="true" />
			{tl("Relevés IA :", "AI readings:")} {marketName(view.country)} · {LANGUAGES[view.language]}
			{unlocalized && (
				<span className="inline-flex items-center gap-0.5 text-amber-700">
					<IconAlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
					{tl("certaines sans localisation", "some unlocalized")}
				</span>
			)}
		</Link>
	);
}
