/** Doing it by hand: the blocks to copy and, for the chosen site builder, where they go. */

import { tl } from "@workspace/i18n";
import type { ManualGuide as Guide, Platform } from "@workspace/lib/apply";
import { useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { CodeBlock } from "@/components/code-block";

const PLATFORM_OPTIONS: readonly { value: Platform; label: string }[] = [
	{ value: "wix", label: "Wix" },
	{ value: "shopify", label: "Shopify" },
	{ value: "webflow", label: "Webflow" },
	{ value: "squarespace", label: "Squarespace" },
	{ value: "custom", label: "Site sur mesure" },
];

export function ManualGuide({ guide }: { guide: Guide }) {
	const [platform, setPlatform] = useState<Platform>("custom");
	return (
		<div className="space-y-4">
			<div className="space-y-2">
				<p className="text-sm font-medium">{tl("Votre site est fait avec", "Your site is built with")}</p>
				<ChoiceGroup
					value={platform}
					onChange={setPlatform}
					label={tl("Plateforme du site", "Site platform")}
					options={PLATFORM_OPTIONS.map((option) =>
						option.value === "custom" ? { ...option, label: tl("Site sur mesure", "Custom site") } : option,
					)}
				/>
				<p className="max-w-prose text-sm">{guide.steps[platform]}</p>
			</div>
			{guide.caveat && <p className="max-w-prose rounded-md bg-muted/60 p-3 text-sm">{guide.caveat}</p>}
			<ul className="space-y-3">
				{guide.blocks.map((block) => (
					<li key={block.label} className="space-y-1">
						<p className="text-xs font-medium text-muted-foreground">{block.label}</p>
						<CodeBlock code={block.content} />
					</li>
				))}
			</ul>
		</div>
	);
}
