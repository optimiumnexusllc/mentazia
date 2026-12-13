/**
 * Country and language pickers shared by the AI readings settings, onboarding and
 * keyword positions: every country, searchable, grouped by region.
 */

import { IconAlertTriangle, IconCircleCheck } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import {
	languageLabel,
	languagesFor,
	type Market,
	type MarketLanguage,
	marketFlag,
	marketFor,
	marketMatches,
	marketName,
	marketsByRegion,
} from "@workspace/lib/markets";
import type { MarketCoverage } from "@workspace/lib/providers/market-coverage";
import { Button } from "@workspace/ui/components/button";
import {
	Combobox,
	ComboboxCollection,
	ComboboxContent,
	ComboboxEmpty,
	ComboboxGroup,
	ComboboxInput,
	ComboboxItem,
	ComboboxLabel,
	ComboboxList,
	ComboboxTrigger,
} from "@workspace/ui/components/combobox";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@workspace/ui/components/select";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, useState } from "react";

type Coverage = Record<string, MarketCoverage>;

interface RegionGroup {
	value: string;
	items: Market[];
}

function uiLocale(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

export function marketLabel(code: string): string {
	const market = marketFor(code);
	return market ? marketName(market, uiLocale()) : code;
}

export function coverageText(coverage: MarketCoverage): string {
	if (coverage.level === "full") return tl("Localisé partout", "Localized everywhere");
	const list = coverage.unlocalized.join(", ");
	if (coverage.level === "none") return tl(`Sans localisation (${list})`, `Not localized (${list})`);
	return tl(`Partiellement : sans localisation sur ${list}`, `Partially: not localized on ${list}`);
}

/** Icon and words together, so the state never rests on color alone. */
export function CoverageNote({ coverage, className }: { coverage: MarketCoverage; className?: string }) {
	const full = coverage.level === "full";
	const Icon = full ? IconCircleCheck : IconAlertTriangle;
	return (
		<span
			className={cn(
				"inline-flex min-w-0 items-center gap-1 text-xs",
				full ? "text-emerald-800" : "text-amber-800",
				className,
			)}
		>
			<Icon className="size-3.5 shrink-0" aria-hidden="true" />
			<span className="truncate">{coverageText(coverage)}</span>
		</span>
	);
}

/** A searchable country list grouped by region, with flag, main city, currency and, when given, coverage. */
export function CountryPicker({
	id,
	value,
	onChange,
	coverage,
	disabled,
	className,
}: {
	id?: string;
	value: string;
	onChange: (code: string) => void;
	coverage?: Coverage;
	disabled?: boolean;
	className?: string;
}) {
	const locale = uiLocale();
	const [search, setSearch] = useState("");
	const groups = useMemo<RegionGroup[]>(
		() =>
			marketsByRegion(locale)
				.map((group) => ({ value: group.name, items: group.markets.filter((m) => marketMatches(m, search)) }))
				.filter((group) => group.items.length > 0),
		[locale, search],
	);
	const selected = marketFor(value) ?? null;

	return (
		<Combobox
			items={groups}
			filter={null}
			inputValue={search}
			onInputValueChange={setSearch}
			onOpenChange={(open: boolean) => {
				if (!open) setSearch("");
			}}
			value={selected}
			onValueChange={(next: Market | null) => next && onChange(next.code)}
			itemToStringLabel={(item: Market) => marketName(item, locale)}
			isItemEqualToValue={(a: Market, b: Market) => a.code === b.code}
			disabled={disabled}
		>
			<ComboboxTrigger
				render={
					<Button
						id={id}
						variant="outline"
						className={cn("w-64 min-w-0 justify-between gap-2 font-normal", className)}
						disabled={disabled}
					/>
				}
			>
				<span className="flex min-w-0 items-center gap-2">
					{selected && <span aria-hidden="true">{marketFlag(selected.code)}</span>}
					<span className="truncate">
						{selected ? marketName(selected, locale) : tl("Choisir un pays", "Choose a Country")}
					</span>
				</span>
			</ComboboxTrigger>
			<ComboboxContent align="start" className="w-96">
				<ComboboxInput
					showTrigger={false}
					placeholder={tl("Pays, ville, devise ou code…", "Country, city, currency or code…")}
					aria-label={tl("Rechercher un pays", "Search for a country")}
				/>
				<ComboboxEmpty>{tl("Aucun pays ne correspond.", "No country matches.")}</ComboboxEmpty>
				<ComboboxList>
					{(group: RegionGroup) => (
						<ComboboxGroup key={group.value} items={group.items}>
							<ComboboxLabel>{group.value}</ComboboxLabel>
							<ComboboxCollection>
								{(market: Market) => (
									<ComboboxItem key={market.code} value={market} className="items-start">
										<span aria-hidden="true" className="pt-0.5">
											{marketFlag(market.code)}
										</span>
										<span className="flex min-w-0 flex-col">
											<span className="truncate">{marketName(market, locale)}</span>
											<span className="truncate text-xs text-muted-foreground">
												{market.city} · {market.currency}
											</span>
											{coverage?.[market.code] && <CoverageNote coverage={coverage[market.code] as MarketCoverage} />}
										</span>
									</ComboboxItem>
								)}
							</ComboboxCollection>
						</ComboboxGroup>
					)}
				</ComboboxList>
			</ComboboxContent>
		</Combobox>
	);
}

/** The languages offered for a country: its own first, then English and French. */
export function LanguagePicker({
	id,
	country,
	value,
	onChange,
	disabled,
	className,
}: {
	id?: string;
	country: string;
	value: string;
	onChange: (language: MarketLanguage) => void;
	disabled?: boolean;
	className?: string;
}) {
	const locale = uiLocale();
	const market = marketFor(country);
	const offered: MarketLanguage[] = market ? languagesFor(market) : ["fr", "en"];
	const own = market ? offered.filter((code) => market.languages.includes(code)) : offered;
	const others = offered.filter((code) => !own.includes(code));
	const items = Object.fromEntries(offered.map((code) => [code, languageLabel(code, locale)]));
	return (
		<Select items={items} value={value} disabled={disabled} onValueChange={(next) => onChange(next as MarketLanguage)}>
			<SelectTrigger id={id} className={cn("w-56", className)}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				<SelectGroup>
					<SelectLabel>{tl("Langues du pays", "Languages of the Country")}</SelectLabel>
					{own.map((code) => (
						<SelectItem key={code} value={code}>
							{items[code]}
						</SelectItem>
					))}
				</SelectGroup>
				{others.length > 0 && (
					<SelectGroup>
						<SelectLabel>{tl("Autres langues", "Other Languages")}</SelectLabel>
						{others.map((code) => (
							<SelectItem key={code} value={code}>
								{items[code]}
							</SelectItem>
						))}
					</SelectGroup>
				)}
			</SelectContent>
		</Select>
	);
}
