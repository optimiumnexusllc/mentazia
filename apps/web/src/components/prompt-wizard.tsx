/**
 * Single-step onboarding wizard.
 *
 * One LLM call returns brand info, competitors, and prompts for review before
 * saving.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { cleanAndValidateDomain, validateAdditionalDomain } from "@workspace/lib/citations/domain-categories";
import { MAX_NAME_CHARS } from "@workspace/lib/constants";
import { resolveAiLocale } from "@workspace/lib/markets";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Separator } from "@workspace/ui/components/separator";
import { Spinner } from "@workspace/ui/components/spinner";
import { TagsInput } from "@workspace/ui/components/tags-input";
import { AlertCircle, Play, Rocket } from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { type AiMarket, AiMarketFields, aiMarketKeys } from "@/components/ai-market/ai-market";
import { type CompetitorEntry, CompetitorsEditor, newCompetitorEntry } from "@/components/competitors-editor";
import { PromptBudgetNotice, precheckWithinBudget, promptBudgetOf } from "@/components/prompt-budget-notice";
import { type EditablePrompt, newPromptEntry, PromptsListEditor } from "@/components/prompts-list-editor";
import { WriteErrorMessage } from "@/components/write-error-message";
import { brandKeys, useBrand } from "@/hooks/use-brands";
import { citationKeys } from "@/hooks/use-citations";
import { dashboardKeys } from "@/hooks/use-dashboard-summary";
import { usePolledBrandJob } from "@/hooks/use-polled-brand-job";
import { promptsSummaryKeys } from "@/hooks/use-prompts-summary";
import { trackEvent } from "@/lib/posthog";
import { useWriteErrorMessage } from "@/lib/write-errors";
import { getAiMarketFn } from "@/server/ai-market-fn";
import { getBillingStateFn } from "@/server/billing";
import {
	cancelAnalyzeBrandFn,
	getAnalyzeBrandStatusFn,
	startAnalyzeBrandFn,
	updateOnboardedBrandFn,
} from "@/server/onboarding";

interface PromptWizardProps {
	onComplete: () => void;
}

interface WizardData {
	brandName: string;
	website: string;
	additionalDomains: string[];
	aliases: string[];
	competitors: CompetitorEntry[];
	prompts: EditablePrompt[];
}

function MarketPicker({
	brandId,
	value,
	onChange,
	disabled,
}: {
	brandId?: string;
	value: AiMarket;
	onChange: (next: AiMarket) => void;
	disabled?: boolean;
}) {
	const { data: view } = useQuery({
		queryKey: aiMarketKeys.brand(brandId ?? ""),
		queryFn: () => getAiMarketFn({ data: { brandId: brandId ?? "" } }),
		enabled: Boolean(brandId),
	});
	return (
		<div className="space-y-2">
			<h3 className="text-sm font-semibold">
				{tl("Pays et langue des relevés IA", "Country and Language of AI Readings")}
			</h3>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Les IA répondent différemment selon le pays. Nous les interrogerons comme un internaute de ce pays, et les prompts suggérés en tiendront compte (ville, devise). Vous pourrez le changer dans les paramètres de la marque.",
					"AI answers differ by country. We’ll ask them as a user in this country, and suggested prompts will reflect it (city, currency). You can change it in the brand settings.",
				)}
			</p>
			<AiMarketFields
				value={value}
				onChange={onChange}
				disabled={disabled}
				coverage={view?.coverage}
				idPrefix="wizard-market"
			/>
		</div>
	);
}

const DOMAIN_PASTE_SPLITTER = /[\n,\t]+/;
const normalizeDomain = (raw: string) => cleanAndValidateDomain(raw) ?? raw.trim();

const EditableTagsInput = memo(
	({
		items,
		onValueChange,
		placeholder = "Ajouter un élément…",
		maxItems = 10,
		normalizeValue,
		pasteSplitter,
		onValidate,
	}: {
		items: string[];
		onValueChange: (value: string[]) => void;
		placeholder?: string;
		maxItems?: number;
		normalizeValue?: (raw: string) => string;
		pasteSplitter?: RegExp;
		onValidate?: (value: string, current: string[]) => true | string;
	}) => (
		<div className="space-y-2">
			<TagsInput
				value={items}
				onValueChange={onValueChange}
				placeholder={placeholder}
				searchPlaceholder={placeholder}
				maxItems={maxItems}
				normalizeValue={normalizeValue}
				pasteSplitter={pasteSplitter}
				onValidate={onValidate}
			/>
			<p className="text-xs text-muted-foreground">
				<strong>
					{items.length}/{maxItems}
				</strong>{" "}
				{items.length >= maxItems ? "éléments ajoutés. Retirez-en un pour en ajouter un nouveau." : "éléments saisis."}
			</p>
		</div>
	),
);
EditableTagsInput.displayName = "EditableTagsInput";

export default function PromptWizard({ onComplete }: PromptWizardProps) {
	const { data: brand } = useBrand();
	const queryClient = useQueryClient();
	const router = useRouter();
	const writeError = useWriteErrorMessage();
	const [reviewing, setReviewing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [data, setData] = useState<WizardData>({
		brandName: "",
		website: "",
		additionalDomains: [],
		aliases: [],
		competitors: [],
		prompts: [],
	});

	const brandId = brand?.id;
	const organizationId = brand?.organizationId;
	const { data: billing } = useQuery({
		queryKey: ["wizard-prompt-budget", organizationId],
		queryFn: () => getBillingStateFn({ data: { organizationId: organizationId ?? "" } }),
		enabled: Boolean(organizationId),
		staleTime: 30_000,
	});
	const budget = promptBudgetOf(billing);
	const [chosenMarket, setMarket] = useState<AiMarket | null>(null);
	const deduced = brand ? resolveAiLocale(brand) : null;
	const market: AiMarket | null =
		chosenMarket ?? (deduced ? { country: deduced.country, language: deduced.language } : null);

	const analysis = usePolledBrandJob({
		queryKey: ["analyze-brand", brandId],
		start: () => {
			if (!brand?.id || !brand.website) throw new Error("Brand isn't loaded yet.");
			return startAnalyzeBrandFn({
				data: { brandId: brand.id, website: brand.website, brandName: brand.name, ...(market && { market }) },
			});
		},
		poll: () => getAnalyzeBrandStatusFn({ data: { brandId: brandId! } }),
		cancel: () => cancelAnalyzeBrandFn({ data: { brandId: brandId! } }),
		onDone: ({ suggestion }) => {
			const website = brand?.website || suggestion.website || "";
			setData({
				brandName: suggestion.brandName || brand?.name || "",
				website,
				additionalDomains: suggestion.additionalDomains.reduce<string[]>(
					(kept, domain) => (validateAdditionalDomain(domain, [website, ...kept]) === true ? [...kept, domain] : kept),
					[],
				),
				aliases: suggestion.aliases,
				competitors: suggestion.competitors.map((c) =>
					newCompetitorEntry({
						name: c.name,
						domains: c.domains,
						aliases: c.aliases,
						expanded: false,
					}),
				),
				prompts: precheckWithinBudget(
					suggestion.suggestedPrompts.map((p) => newPromptEntry({ value: p.prompt, tags: p.tags, enabled: true })),
					budget,
				),
			});
			setReviewing(true);
			trackEvent("onboarding_analyzed", {
				competitor_count: suggestion.competitors.length,
				prompt_count: suggestion.suggestedPrompts.length,
			});
		},
		onError: setError,
		startErrorFallback: "L’analyse a échoué",
		timeoutMessage: "L’analyse de la marque a expiré. Veuillez réessayer.",
	});

	const handleAnalyze = () => {
		if (!brand?.website || !brand?.id) return;
		setError(null);
		analysis.run();
	};

	const updateBrandName = useCallback((brandName: string) => setData((p) => ({ ...p, brandName })), []);
	const updateWebsite = useCallback((website: string) => setData((p) => ({ ...p, website })), []);
	const updateAliases = useCallback((aliases: string[]) => setData((p) => ({ ...p, aliases })), []);
	const updateAdditionalDomains = useCallback(
		(additionalDomains: string[]) => setData((p) => ({ ...p, additionalDomains })),
		[],
	);
	const updateCompetitors = useCallback(
		(competitors: CompetitorEntry[]) => setData((p) => ({ ...p, competitors })),
		[],
	);
	const updatePrompts = useCallback((prompts: EditablePrompt[]) => setData((p) => ({ ...p, prompts })), []);

	const validateDomain = useCallback(
		(val: string, current: string[]) =>
			validateAdditionalDomain(val, [data.website.trim() || brand?.website, ...current]),
		[data.website, brand?.website],
	);

	const previewCounts = useMemo(() => {
		const enabled = data.prompts.filter((p) => p.enabled && p.value.trim().length > 0).length;
		return { totalNew: enabled, overBudget: budget !== null && enabled > budget.remaining };
	}, [data.prompts, budget]);

	const handleSubmit = useCallback(async () => {
		if (!brand?.id) return;
		setSubmitError(null);
		setIsSaving(true);
		try {
			const competitorsPayload = data.competitors
				.filter((c) => c.name.trim() && c.domains.some((d) => d.trim()))
				.map((c) => ({
					name: c.name.trim(),
					domains: c.domains.filter((d) => d.trim()),
					aliases: c.aliases,
				}));

			const promptsPayload = data.prompts
				.filter((p) => p.enabled && p.value.trim())
				.map((p) => ({ value: p.value.trim(), tags: p.tags, enabled: true }));

			await updateOnboardedBrandFn({
				data: {
					brandId: brand.id,
					brandName: data.brandName.trim() || brand.name,
					website: data.website.trim() || brand.website,
					additionalDomains: data.additionalDomains,
					aliases: data.aliases,
					competitors: competitorsPayload,
					prompts: promptsPayload,
					...(market && { market }),
				},
			});

			trackEvent("wizard_completed", {
				prompts_created: promptsPayload.length,
				competitors_created: competitorsPayload.length,
				skipped: false,
			});

			// Deployments without an onboardingRedirectUrlTemplate (e.g. local mode) skip the full reload, so caches fetched while !onboarded must be busted explicitly.
			// Awaited: the dashboard keeps the wizard up until the brand it reads says onboarded.
			await queryClient.invalidateQueries({ queryKey: brandKeys.all });
			queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
			queryClient.invalidateQueries({ queryKey: citationKeys.all });
			queryClient.invalidateQueries({ queryKey: promptsSummaryKeys.all });
			// The $brand route loader feeds `brand` into AppSidebar; invalidate it so the sidebar picks up onboarded=true.
			await router.invalidate();

			onComplete();
		} catch (err) {
			setSubmitError(writeError(err, "Échec de l’enregistrement"));
		} finally {
			setIsSaving(false);
		}
	}, [brand, data, market, queryClient, router, onComplete, writeError]);

	if (!reviewing) {
		return (
			<div className="max-w-2xl mx-auto space-y-3">
				<p className="text-sm text-muted-foreground">
					Nous allons analyser <strong>{brand?.website}</strong> grâce à la recherche web pour vous suggérer des
					concurrents, des domaines et alias supplémentaires, et une première série de prompts IA à suivre.
				</p>
				{market && <MarketPicker brandId={brandId} value={market} onChange={setMarket} disabled={analysis.running} />}
				{error && (
					<div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">
						<AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
						<span>
							<WriteErrorMessage message={error} />
						</span>
					</div>
				)}
				<div className="flex items-center gap-2">
					<Button
						onClick={handleAnalyze}
						disabled={analysis.running || !brand?.website}
						className="flex items-center gap-2 cursor-pointer"
					>
						{analysis.running ? (
							<>
								<Spinner /> Analyse de la marque…
							</>
						) : (
							<>
								<Play className="h-4 w-4" /> Analyser la marque
							</>
						)}
					</Button>
					{analysis.running && (
						<Button variant="outline" onClick={analysis.cancel} className="cursor-pointer">
							Annuler
						</Button>
					)}
				</div>
			</div>
		);
	}

	return (
		<div className="max-w-2xl mx-auto space-y-6">
			<div className="space-y-2">
				<h2 className="text-2xl font-bold">Détails de la marque</h2>
				<p className="text-muted-foreground">
					Confirmez l’identité de la marque, les domaines supplémentaires et les alias utilisés pour le suivi.
				</p>
				<div className="space-y-3">
					<div>
						<p className="text-xs text-muted-foreground">Nom de la marque</p>
						<Input
							value={data.brandName}
							onChange={(e) => updateBrandName(e.target.value)}
							maxLength={MAX_NAME_CHARS}
							placeholder="Nom de la marque"
						/>
					</div>
					<div>
						<p className="text-xs text-muted-foreground">URL du site web</p>
						<Input
							type="url"
							value={data.website}
							onChange={(e) => updateWebsite(e.target.value)}
							placeholder="https://example.com"
						/>
					</div>
					<div>
						<p className="text-xs text-muted-foreground">Domaines supplémentaires</p>
						<EditableTagsInput
							items={data.additionalDomains}
							onValueChange={updateAdditionalDomains}
							placeholder="Ajouter un domaine…"
							maxItems={10}
							normalizeValue={normalizeDomain}
							pasteSplitter={DOMAIN_PASTE_SPLITTER}
							onValidate={validateDomain}
						/>
					</div>
					<div>
						<p className="text-xs text-muted-foreground">Alias</p>
						<EditableTagsInput
							items={data.aliases}
							onValueChange={updateAliases}
							placeholder="Ajouter un alias…"
							maxItems={10}
						/>
					</div>
				</div>
			</div>

			{market && <MarketPicker brandId={brandId} value={market} onChange={setMarket} disabled={isSaving} />}

			<Separator />

			<div className="space-y-3">
				<div>
					<h2 className="text-2xl font-bold">Concurrents</h2>
					<p className="text-muted-foreground">Les entreprises à suivre en parallèle de votre marque.</p>
				</div>
				<CompetitorsEditor competitors={data.competitors} onChange={updateCompetitors} disabled={isSaving} />
			</div>

			<Separator />

			<div className="space-y-3">
				<div>
					<h2 className="text-2xl font-bold">Prompts</h2>
					<p className="text-muted-foreground">
						Choisissez les prompts à suivre pour commencer. Décochez ceux dont vous ne voulez pas, modifiez les tags ou
						ajoutez les vôtres en bas.
					</p>
				</div>
				{budget && <PromptBudgetNotice budget={budget} selected={previewCounts.totalNew} />}
				<PromptsListEditor prompts={data.prompts} onChange={updatePrompts} showSystemTags={false} showCount={!budget} />
			</div>

			{submitError && (
				<div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
					<AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
					<div className="text-sm">
						<WriteErrorMessage message={submitError} />
					</div>
				</div>
			)}

			<Button
				onClick={handleSubmit}
				disabled={isSaving || previewCounts.totalNew === 0 || previewCounts.overBudget}
				className="flex items-center gap-2 cursor-pointer"
			>
				{isSaving ? (
					<>
						<Spinner /> Enregistrement…
					</>
				) : (
					<>
						<Rocket className="h-4 w-4" /> Lancer le suivi ({previewCounts.totalNew} nouveaux prompts)
					</>
				)}
			</Button>
		</div>
	);
}
