/** /admin/maintenance: erase an organization for a deletion request received by e-mail. */

import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useState } from "react";
import { EraseOrganizationDialog } from "@/components/organization-erasure";
import type { ErasureTarget } from "@/server/organization-erasure-core";
import { eraseOrganizationAsAdminFn, findOrganizationToEraseFn } from "@/server/organization-erasure-fn";

export function OrganizationErasureCard() {
	const [query, setQuery] = useState("");
	const [target, setTarget] = useState<ErasureTarget | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [open, setOpen] = useState(false);
	const [searching, setSearching] = useState(false);

	async function handleSearch(event: React.FormEvent) {
		event.preventDefault();
		if (!query.trim()) return;
		setSearching(true);
		setMessage(null);
		try {
			const found = await findOrganizationToEraseFn({ data: { query } });
			setTarget(found);
			if (!found) setMessage(tl("Aucune organisation avec cet identifiant.", "No organization with this id or slug."));
		} catch (error) {
			setMessage(error instanceof Error ? error.message : String(error));
		} finally {
			setSearching(false);
		}
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>{tl("Effacer une organisation", "Erase an Organization")}</h2>
				</CardTitle>
				<CardDescription>
					{tl(
						"Pour une demande d’effacement reçue par e-mail : marques, prompts, réponses, membres et clés d’API sont supprimés, l’abonnement Stripe est résilié, les paiements sont conservés. L’opération est inscrite au journal de sécurité.",
						"For an erasure request received by e-mail: brands, prompts, answers, members and API keys are deleted, the Stripe subscription is cancelled, payments are kept. The operation is written to the security log.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<form onSubmit={handleSearch} className="flex flex-wrap items-end gap-2">
					<div className="space-y-2">
						<Label htmlFor="erase-query">{tl("Identifiant ou slug", "Id or Slug")}</Label>
						<Input id="erase-query" value={query} onChange={(e) => setQuery(e.target.value)} className="w-72" />
					</div>
					<Button type="submit" variant="outline" disabled={searching || !query.trim()}>
						{tl("Rechercher", "Search")}
					</Button>
				</form>
				{message && <p className="text-sm text-muted-foreground">{message}</p>}
				{target && (
					<div className="space-y-2 text-sm">
						<p>
							<span className="font-semibold">{target.name}</span> ({target.slug}) ·{" "}
							{tl(
								`${target.brands} marque(s), ${target.members} membre(s)`,
								`${target.brands} brand(s), ${target.members} member(s)`,
							)}
						</p>
						<Button type="button" variant="destructive" onClick={() => setOpen(true)}>
							{tl("Effacer…", "Erase…")}
						</Button>
						<EraseOrganizationDialog
							open={open}
							onOpenChange={setOpen}
							organizationName={target.name}
							askPassword={false}
							erase={(proof) =>
								eraseOrganizationAsAdminFn({ data: { organizationId: target.id, confirmation: proof.confirmation } })
							}
							onErased={() => {
								setOpen(false);
								setTarget(null);
								setMessage(tl("Organisation effacée.", "Organization erased."));
							}}
						/>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
