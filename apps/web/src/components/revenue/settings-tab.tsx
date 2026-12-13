/** "Costs and report": reporting currency, monthly GEO costs, exchange rates and the monthly report. */

import { IconDownload, IconMail, IconTrash } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import type { ManualRate } from "@workspace/lib/revenue";
import type { CostRow } from "@workspace/lib/revenue/store";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { AdminOnlyNote, NoticeLine, useAction } from "@/components/search-engines/ui-parts";
import {
	deleteCostFn,
	deleteManualRateFn,
	type RevenueSetup,
	saveCostFn,
	saveManualRateFn,
	saveRevenueReportFn,
	saveRevenueSettingsFn,
	sendRevenueReportTestFn,
} from "@/server/revenue-fn";
import { money } from "./format";

/** Currencies the customers of Mentazia sell in most; any ISO code can be typed. */
const COMMON_CURRENCIES = [
	"EUR",
	"XOF",
	"XAF",
	"USD",
	"MAD",
	"TND",
	"DZD",
	"GNF",
	"CDF",
	"NGN",
	"GHS",
	"GBP",
	"CHF",
	"CAD",
];
const MONTH_LENGTH = 7;
const DAY_LENGTH = 10;

interface Props {
	brandId: string;
	setup: RevenueSetup;
	costs: CostRow[];
	manualRates: ManualRate[];
	onChanged: () => Promise<void>;
}

const done = () => tl("Enregistré.", "Saved.");

function CurrencyInput({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
	return (
		<>
			<Input
				id={id}
				value={value}
				maxLength={3}
				list={`${id}-list`}
				onChange={(event) => onChange(event.target.value.toUpperCase())}
				className="w-24 font-mono uppercase"
				aria-describedby={`${id}-hint`}
			/>
			<datalist id={`${id}-list`}>
				{COMMON_CURRENCIES.map((code) => (
					<option key={code} value={code} />
				))}
			</datalist>
			<span id={`${id}-hint`} className="sr-only">
				{tl("Code ISO à trois lettres, par exemple XOF.", "Three-letter ISO code, for example XOF.")}
			</span>
		</>
	);
}

function useSaved(onChanged: () => Promise<void>) {
	const action = useAction(onChanged, () => "");
	return {
		...action,
		notice: action.notice?.ok ? { ok: true, text: done() } : action.notice,
	};
}

function CurrencyCard({ brandId, setup, onChanged }: Props) {
	const [currency, setCurrency] = useState(setup.reportingCurrency);
	const [margin, setMargin] = useState(setup.grossMarginPct === null ? "" : String(setup.grossMarginPct));
	const { busy, notice, act } = useSaved(onChanged);
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Devise et marge", "Currency and Margin")}</CardTitle>
				<CardDescription>
					{tl(
						"Tous les montants sont convertis dans cette devise quand un taux daté existe ; sinon ils restent à part et ne sont jamais additionnés. Avec une marge brute, le ROI est calculé sur la marge plutôt que sur le CA.",
						"Every amount is converted to this currency when a dated rate exists; otherwise it stays apart and is never added. With a gross margin, ROI is computed on margin rather than revenue.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<form
					className="flex flex-wrap items-end gap-4"
					onSubmit={async (event) => {
						event.preventDefault();
						await act(() =>
							saveRevenueSettingsFn({
								data: {
									brandId,
									reportingCurrency: currency,
									grossMarginPct: margin.trim() === "" ? null : Number(margin),
								},
							}),
						);
					}}
				>
					<div className="space-y-1">
						<Label htmlFor="reporting-currency">{tl("Devise du tableau", "Reporting Currency")}</Label>
						<CurrencyInput id="reporting-currency" value={currency} onChange={setCurrency} />
					</div>
					<div className="space-y-1">
						<Label htmlFor="gross-margin">{tl("Marge brute (%, facultatif)", "Gross Margin (%, Optional)")}</Label>
						<Input
							id="gross-margin"
							type="number"
							min={0}
							max={100}
							step="0.1"
							value={margin}
							onChange={(event) => setMargin(event.target.value)}
							className="w-32"
						/>
					</div>
					<Button type="submit" disabled={busy || !setup.canManage}>
						{tl("Enregistrer", "Save")}
					</Button>
				</form>
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}

function CostForm({ brandId, setup, onChanged }: Props) {
	const [month, setMonth] = useState(new Date().toISOString().slice(0, MONTH_LENGTH));
	const [currency, setCurrency] = useState(setup.reportingCurrency);
	const [values, setValues] = useState({ subscription: "", services: "", content: "" });
	const { busy, notice, act } = useSaved(onChanged);
	const fields = [
		["subscription", tl("Abonnement Mentazia", "Mentazia Subscription")],
		["services", tl("Accompagnement", "Services")],
		["content", tl("Contenus", "Content")],
	] as const;
	return (
		<form
			className="space-y-3"
			onSubmit={async (event) => {
				event.preventDefault();
				await act(() =>
					saveCostFn({
						data: {
							brandId,
							month,
							currency,
							subscription: Number(values.subscription) || 0,
							services: Number(values.services) || 0,
							content: Number(values.content) || 0,
						},
					}),
				);
			}}
		>
			<div className="flex flex-wrap items-end gap-4">
				<div className="space-y-1">
					<Label htmlFor="cost-month">{tl("Mois", "Month")}</Label>
					<Input
						id="cost-month"
						type="month"
						required
						value={month}
						onChange={(event) => setMonth(event.target.value)}
						className="w-44"
					/>
				</div>
				<div className="space-y-1">
					<Label htmlFor="cost-currency">{tl("Devise", "Currency")}</Label>
					<CurrencyInput id="cost-currency" value={currency} onChange={setCurrency} />
				</div>
				{fields.map(([key, label]) => (
					<div key={key} className="space-y-1">
						<Label htmlFor={`cost-${key}`}>{label}</Label>
						<Input
							id={`cost-${key}`}
							type="number"
							min={0}
							step="any"
							value={values[key]}
							onChange={(event) => setValues({ ...values, [key]: event.target.value })}
							className="w-36"
						/>
					</div>
				))}
				<Button type="submit" disabled={busy}>
					{tl("Enregistrer le mois", "Save Month")}
				</Button>
			</div>
			<NoticeLine notice={notice} />
		</form>
	);
}

function CostsCard(props: Props) {
	const { brandId, setup, costs, onChanged } = props;
	const { busy, act } = useAction(onChanged, () => "");
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Coûts mensuels du GEO", "Monthly GEO Costs")}</CardTitle>
				<CardDescription>
					{tl(
						"Ce que coûte la visibilité IA chaque mois. Le ROI n’est calculé que si chaque mois de la période a un coût ; un mois partiel compte au prorata des jours.",
						"What AI visibility costs each month. ROI is computed only when every month of the period has a cost; a partial month counts pro rata.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{setup.canManage ? <CostForm {...props} /> : <AdminOnlyNote />}
				{costs.length > 0 && (
					<Table>
						<caption className="sr-only">{tl("Coûts saisis par mois", "Costs entered by month")}</caption>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Mois", "Month")}</TableHead>
								<TableHead className="text-right">{tl("Abonnement", "Subscription")}</TableHead>
								<TableHead className="text-right">{tl("Accompagnement", "Services")}</TableHead>
								<TableHead className="text-right">{tl("Contenus", "Content")}</TableHead>
								<TableHead className="text-right">{tl("Total", "Total")}</TableHead>
								<TableHead>
									<span className="sr-only">{tl("Actions", "Actions")}</span>
								</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{[...costs].reverse().map((cost) => (
								<TableRow key={cost.month}>
									<TableCell>{cost.month}</TableCell>
									<TableCell className="text-right tabular-nums">{money(cost.subscription, cost.currency)}</TableCell>
									<TableCell className="text-right tabular-nums">{money(cost.services, cost.currency)}</TableCell>
									<TableCell className="text-right tabular-nums">{money(cost.content, cost.currency)}</TableCell>
									<TableCell className="text-right font-medium tabular-nums">
										{money(cost.subscription + cost.services + cost.content, cost.currency)}
									</TableCell>
									<TableCell className="text-right">
										{setup.canManage && (
											<Button
												variant="ghost"
												size="icon"
												disabled={busy}
												aria-label={tl(`Supprimer ${cost.month}`, `Delete ${cost.month}`)}
												onClick={() => act(() => deleteCostFn({ data: { brandId, month: cost.month } }))}
											>
												<IconTrash aria-hidden />
											</Button>
										)}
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

function RateForm({ brandId, setup, onChanged }: Props) {
	const [day, setDay] = useState(new Date().toISOString().slice(0, DAY_LENGTH));
	const [base, setBase] = useState("EUR");
	const [quote, setQuote] = useState(setup.reportingCurrency === "EUR" ? "MAD" : setup.reportingCurrency);
	const [rate, setRate] = useState("");
	const { busy, notice, act } = useSaved(onChanged);
	return (
		<form
			className="space-y-2"
			onSubmit={async (event) => {
				event.preventDefault();
				await act(() => saveManualRateFn({ data: { brandId, day, base, quote, rate: Number(rate) } }));
			}}
		>
			<div className="flex flex-wrap items-end gap-3">
				<div className="space-y-1">
					<Label htmlFor="rate-day">{tl("À partir du", "From")}</Label>
					<Input
						id="rate-day"
						type="date"
						required
						value={day}
						onChange={(event) => setDay(event.target.value)}
						className="w-44"
					/>
				</div>
				<div className="space-y-1">
					<Label htmlFor="rate-base">{tl("1 unité de", "1 unit of")}</Label>
					<CurrencyInput id="rate-base" value={base} onChange={setBase} />
				</div>
				<div className="space-y-1">
					<Label htmlFor="rate-value">{tl("vaut", "is worth")}</Label>
					<Input
						id="rate-value"
						type="number"
						min={0}
						step="any"
						required
						value={rate}
						onChange={(event) => setRate(event.target.value)}
						className="w-32"
					/>
				</div>
				<div className="space-y-1">
					<Label htmlFor="rate-quote">{tl("de", "of")}</Label>
					<CurrencyInput id="rate-quote" value={quote} onChange={setQuote} />
				</div>
				<Button type="submit" disabled={busy}>
					{tl("Ajouter le taux", "Add Rate")}
				</Button>
			</div>
			<NoticeLine notice={notice} />
		</form>
	);
}

function RatesCard(props: Props) {
	const { brandId, setup, manualRates, onChanged } = props;
	const { busy, act } = useAction(onChanged, () => "");
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Taux de change", "Exchange Rates")}</CardTitle>
				<CardDescription>
					{setup.fxSource === "ecb"
						? tl(
								"Taux de référence de la BCE mis à jour chaque nuit, plus les parités fixes (FCFA BCEAO et BEAC, franc comorien, escudo du Cap-Vert). Ajoutez ici un taux pour une devise que la BCE ne publie pas (dirham, naira…).",
								"ECB reference rates refreshed nightly, plus fixed parities (BCEAO and BEAC CFA francs, Comorian franc, Cape Verdean escudo). Add a rate here for a currency the ECB doesn’t publish (dirham, naira…).",
							)
						: tl(
								"Aucune source de taux n’est configurée sur ce serveur : seules les parités fixes (FCFA BCEAO et BEAC, franc comorien, escudo du Cap-Vert) et les taux saisis ici sont utilisés. Un taux saisi vaut 92 jours.",
								"No rate source is set up on this server: only fixed parities (BCEAO and BEAC CFA francs, Comorian franc, Cape Verdean escudo) and rates entered here are used. An entered rate lasts 92 days.",
							)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{setup.canManage ? <RateForm {...props} /> : <AdminOnlyNote />}
				{manualRates.length > 0 && (
					<ul className="space-y-1 text-sm">
						{[...manualRates].reverse().map((rate) => (
							<li key={`${rate.day}-${rate.base}-${rate.quote}`} className="flex items-center gap-2">
								<span className="tabular-nums">
									{tl(
										`Depuis le ${rate.day} : 1 ${rate.base} = ${rate.rate.toLocaleString(getLocale())} ${rate.quote}`,
										`From ${rate.day}: 1 ${rate.base} = ${rate.rate.toLocaleString(getLocale())} ${rate.quote}`,
									)}
								</span>
								{setup.canManage && (
									<Button
										variant="ghost"
										size="icon"
										disabled={busy}
										aria-label={tl("Supprimer ce taux", "Delete this rate")}
										onClick={() =>
											act(() =>
												deleteManualRateFn({ data: { brandId, day: rate.day, base: rate.base, quote: rate.quote } }),
											)
										}
									>
										<IconTrash aria-hidden />
									</Button>
								)}
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}

function ReportCard({ brandId, setup, onChanged }: Props) {
	const [recipients, setRecipients] = useState(setup.report.recipients.join("\n"));
	const [locale, setLocale] = useState<"fr" | "en">(setup.report.locale);
	const { busy, notice, act } = useSaved(onChanged);
	const test = useAction(onChanged, () => "");
	const list = recipients
		.replaceAll(",", " ")
		.replaceAll(";", " ")
		.replaceAll("\n", " ")
		.split(" ")
		.map((email) => email.trim())
		.filter(Boolean);
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Rapport mensuel « Ce que l’IA rapporte »", "Monthly Report “What AI Brings In”")}</CardTitle>
				<CardDescription>
					{tl(
						"Une page pour la direction, envoyée le 1er de chaque mois pour le mois écoulé : CA venu des IA, commandes, panier moyen, ROI, assistants et pages. La même section figure dans le rapport client.",
						"One page for management, sent on the 1st of each month for the month before: revenue from AI, orders, average order, ROI, assistants and pages. The same section appears in the client report.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-wrap gap-2">
					<Button
						variant="outline"
						nativeButton={false}
						render={<a href={`/api/revenue-report/${encodeURIComponent(brandId)}?lang=${locale}`} />}
					>
						<IconDownload aria-hidden />
						{tl("Télécharger le PDF du mois dernier", "Download Last Month’s PDF")}
					</Button>
					{setup.canManage && (
						<Button
							variant="outline"
							disabled={test.busy}
							onClick={() => test.act(() => sendRevenueReportTestFn({ data: { brandId } }))}
						>
							<IconMail aria-hidden />
							{tl("M’envoyer un essai", "Send Me a Test")}
						</Button>
					)}
				</div>
				<NoticeLine notice={test.notice?.ok ? { ok: true, text: tl("Essai envoyé.", "Test sent.") } : test.notice} />
				{setup.canManage ? (
					<form
						className="space-y-3"
						onSubmit={async (event) => {
							event.preventDefault();
							await act(() => saveRevenueReportFn({ data: { brandId, recipients: list, locale } }));
						}}
					>
						<div className="space-y-1">
							<Label htmlFor="report-recipients">
								{tl("Destinataires (un par ligne, 10 au plus)", "Recipients (one per line, 10 at most)")}
							</Label>
							<Textarea
								id="report-recipients"
								rows={3}
								value={recipients}
								onChange={(event) => setRecipients(event.target.value)}
							/>
						</div>
						<fieldset className="flex items-center gap-4 text-sm">
							<legend className="mb-1 text-sm font-medium">{tl("Langue", "Language")}</legend>
							{(["fr", "en"] as const).map((value) => (
								<label key={value} className="flex items-center gap-1">
									<input
										type="radio"
										name="report-locale"
										value={value}
										checked={locale === value}
										onChange={() => setLocale(value)}
									/>
									{value === "fr" ? "Français" : "English"}
								</label>
							))}
						</fieldset>
						<Button type="submit" disabled={busy}>
							{tl("Enregistrer les destinataires", "Save Recipients")}
						</Button>
						<NoticeLine notice={notice} />
						{setup.report.lastMonth && (
							<p className="text-xs text-muted-foreground">
								{tl(
									`Dernier rapport envoyé : ${setup.report.lastMonth}.`,
									`Last report sent: ${setup.report.lastMonth}.`,
								)}
							</p>
						)}
					</form>
				) : (
					<AdminOnlyNote />
				)}
			</CardContent>
		</Card>
	);
}

export function SettingsTab(props: Props) {
	return (
		<div className="space-y-6">
			<CurrencyCard {...props} />
			<CostsCard {...props} />
			<RatesCard {...props} />
			<ReportCard {...props} />
		</div>
	);
}
