import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { normalizeSlug, ORG_URL_PREFIX } from "@workspace/lib/app-urls";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useState } from "react";
import { EraseOrganizationDialog } from "@/components/organization-erasure";
import { SlugField } from "@/components/slug-field";
import { WriteErrorMessage } from "@/components/write-error-message";
import { useDeploymentFeatures } from "@/hooks/use-deployment-features";
import { useOrganization, useOrganizationsChanged } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { useWriteErrorMessage } from "@/lib/write-errors";
import { eraseOwnOrganizationFn } from "@/server/organization-erasure-fn";
import { updateOrganizationFn } from "@/server/organizations";

export const Route = createFileRoute("/_authed/app/org/$org/settings/")({
	head: pageHead({ title: "Organisation", description: "Le nom et l’URL de l’organisation." }),
	component: OrganizationSettingsPage,
});

function OrganizationSettingsPage() {
	const organization = useOrganization();
	const organizationsChanged = useOrganizationsChanged();
	const navigate = useNavigate();
	const writeError = useWriteErrorMessage();
	const [name, setName] = useState(organization.name);
	const [slug, setSlug] = useState(organization.slug);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const trimmedName = name.trim();
	const trimmedSlug = normalizeSlug(slug);
	const slugMoved = trimmedSlug !== organization.slug;
	const isDirty = name !== organization.name || slug !== organization.slug;
	const isComplete = trimmedName.length > 0 && trimmedSlug.length > 0;

	async function handleSave(e: React.FormEvent) {
		e.preventDefault();
		if (!isDirty || !isComplete) return;
		setError(null);
		setSaving(true);
		try {
			await updateOrganizationFn({
				data: { organizationId: organization.id, name: trimmedName, ...(slugMoved && { slug: trimmedSlug }) },
			});
			setName(trimmedName);
			setSlug(trimmedSlug);
			await organizationsChanged(
				slugMoved
					? () => navigate({ to: "/app/org/$org/settings", params: { org: trimmedSlug }, replace: true })
					: undefined,
			);
		} catch (err) {
			setError(writeError(err, "Échec de l’enregistrement de l’organisation."));
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="max-w-2xl space-y-6">
			<h1 className="text-3xl font-bold">Organisation</h1>

			<form onSubmit={handleSave} className="space-y-4">
				<div className="space-y-2">
					<Label htmlFor="organization-name">Nom de l’organisation</Label>
					<Input
						id="organization-name"
						value={name}
						onChange={(e) => setName(e.target.value)}
						required
						className="w-72"
					/>
				</div>

				<SlugField
					id="organization-slug"
					label="Identifiant de l’organisation"
					prefix={ORG_URL_PREFIX}
					value={slug}
					onChange={setSlug}
					className="w-72"
				/>

				{error && (
					<div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
						<WriteErrorMessage message={error} />
					</div>
				)}

				<Button type="submit" disabled={saving || !isDirty || !isComplete}>
					{saving ? "Enregistrement…" : "Enregistrer"}
				</Button>
			</form>

			<DeleteOrganizationSection />
		</div>
	);
}

function DeleteOrganizationSection() {
	const organization = useOrganization();
	const features = useDeploymentFeatures();
	const organizationsChanged = useOrganizationsChanged();
	const navigate = useNavigate();
	const [open, setOpen] = useState(false);
	if (!features?.canCreateOrganizations || !isOrgAdminRole(organization.role)) return null;

	return (
		<section className="space-y-3 rounded-md border border-destructive/40 p-4">
			<h2 className="text-lg font-semibold">{tl("Supprimer l’organisation", "Delete the Organization")}</h2>
			<p className="text-sm text-muted-foreground">
				{tl(
					"Efface définitivement l’organisation et toutes ses données. Les pièces de facturation sont conservées pendant la durée légale.",
					"Permanently erases the organization and all its data. Billing records are kept for the legally required period.",
				)}
			</p>
			<Button type="button" variant="destructive" onClick={() => setOpen(true)}>
				{tl("Supprimer l’organisation…", "Delete the Organization…")}
			</Button>
			<EraseOrganizationDialog
				open={open}
				onOpenChange={setOpen}
				organizationName={organization.name}
				askPassword
				erase={(proof) => eraseOwnOrganizationFn({ data: { organizationId: organization.id, ...proof } })}
				onErased={() => organizationsChanged(() => navigate({ to: "/app", replace: true }))}
			/>
		</section>
	);
}
