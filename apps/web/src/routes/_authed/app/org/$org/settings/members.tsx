import { createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { intlLocale, tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { useState } from "react";
import { BrandChecklist } from "@/components/portfolio/brand-checklist";
import { ConfirmRemoveButton } from "@/components/team/confirm-remove-button";
import { WriteErrorMessage } from "@/components/write-error-message";
import { trackEvent } from "@/lib/posthog";
import { pageHead } from "@/lib/route-head";
import { useWriteErrorMessage } from "@/lib/write-errors";
import {
	cancelInvitationFn,
	inviteTeamMemberFn,
	listTeamFn,
	removeTeamMemberFn,
	type TeamData,
	updateClientBrandsFn,
} from "@/server/team";

type InviteRole = "member" | "admin" | "client";

function roleLabel(role: string | null): string {
	if (role === "client") return tl("Client (lecture seule)", "Client (Read-Only)");
	if (role === "admin" || role === "owner") return "Admin";
	return tl("Membre", "Member");
}

function brandNames(brands: { id: string; name: string }[], ids: string[] | undefined): string {
	const names = brands.filter((brand) => ids?.includes(brand.id)).map((brand) => brand.name);
	return names.length > 0 ? names.join(", ") : tl("aucune marque", "no brand");
}

export const Route = createFileRoute("/_authed/app/org/$org/settings/members")({
	staticData: { crumb: "Équipe" },
	beforeLoad: ({ context }) => {
		if (context.clientConfig && !context.clientConfig.features.teamInvites) {
			throw notFound();
		}
	},
	loader: ({ context }): Promise<TeamData> => listTeamFn({ data: { organizationId: context.organization.id } }),
	head: pageHead({ description: "Invitez des collègues et gérez les membres de l’équipe." }),
	component: TeamSettingsPage,
});

function TeamSettingsPage() {
	const { members, invitations, currentUserId, organization, brands = [], canManage } = Route.useLoaderData();
	const organizationId = organization.id;
	const writeError = useWriteErrorMessage();
	const router = useRouter();
	const [inviteEmail, setInviteEmail] = useState("");
	const [inviteRole, setInviteRole] = useState<InviteRole>("member");
	const [inviteBrands, setInviteBrands] = useState<string[]>([]);
	const [editing, setEditing] = useState<{ memberId: string; brandIds: string[] } | null>(null);
	const [inviting, setInviting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function handleInvite(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		setInviting(true);
		try {
			await inviteTeamMemberFn({
				data: {
					organizationId,
					email: inviteEmail,
					role: inviteRole,
					...(inviteRole === "client" && { brandIds: inviteBrands }),
				},
			});
			trackEvent("team_member_invited", { role: inviteRole });
			setInviteEmail("");
			setInviteRole("member");
			setInviteBrands([]);
			await router.invalidate();
		} catch (err) {
			setError(writeError(err, "Impossible d’envoyer l’invitation"));
		} finally {
			setInviting(false);
		}
	}

	async function handleRemove(memberId: string) {
		setError(null);
		try {
			await removeTeamMemberFn({ data: { organizationId, memberId } });
			await router.invalidate();
		} catch (err) {
			setError(writeError(err, "Impossible de retirer le membre"));
		}
	}

	async function saveClientBrands() {
		if (!editing) return;
		setError(null);
		try {
			await updateClientBrandsFn({ data: { organizationId, memberId: editing.memberId, brandIds: editing.brandIds } });
			setEditing(null);
			await router.invalidate();
		} catch (err) {
			setError(writeError(err, tl("Impossible d’enregistrer les marques", "Could not save the brands")));
		}
	}

	async function handleCancel(invitationId: string) {
		setError(null);
		try {
			await cancelInvitationFn({ data: { organizationId, invitationId } });
			await router.invalidate();
		} catch (err) {
			setError(writeError(err, "Impossible d’annuler l’invitation"));
		}
	}

	return (
		<div className="space-y-6">
			<h1 className="text-3xl font-bold">Équipe</h1>

			{error && (
				<Alert variant="destructive">
					<AlertDescription>
						<WriteErrorMessage message={error} />
					</AlertDescription>
				</Alert>
			)}

			{!canManage && (
				<p className="text-sm text-muted-foreground">
					{tl(
						"Seuls les administrateurs de l’organisation peuvent inviter ou retirer des membres.",
						"Only organization admins can invite or remove members.",
					)}
				</p>
			)}

			{canManage && (
				<form onSubmit={handleInvite} className="flex flex-wrap items-end gap-3">
					<div className="flex flex-col gap-2">
						<Label htmlFor="invite-email">E-mail</Label>
						<Input
							id="invite-email"
							type="email"
							placeholder="collegue@exemple.com"
							value={inviteEmail}
							onChange={(e) => setInviteEmail(e.target.value)}
							required
							autoComplete="off"
							data-lpignore="true"
							data-1p-ignore
							data-bwignore
							className="w-64"
						/>
					</div>
					<div className="flex flex-col gap-2">
						<Label htmlFor="invite-role">Rôle</Label>
						<Select
							items={{ member: roleLabel("member"), admin: "Admin", client: roleLabel("client") }}
							value={inviteRole}
							onValueChange={(value) => setInviteRole(value as InviteRole)}
						>
							<SelectTrigger id="invite-role" className="w-56">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="member">{roleLabel("member")}</SelectItem>
								<SelectItem value="admin">Admin</SelectItem>
								<SelectItem value="client">{roleLabel("client")}</SelectItem>
							</SelectContent>
						</Select>
					</div>
					<Button type="submit" disabled={inviting || (inviteRole === "client" && inviteBrands.length === 0)}>
						{inviting ? "Invitation…" : "Inviter"}
					</Button>
					{inviteRole === "client" && (
						<div className="basis-full space-y-2 rounded-md border p-3">
							<p className="text-sm text-muted-foreground">
								{tl(
									"Un client voit seulement les marques cochées, en lecture seule : pas de réglages, pas de modification, pas d’autre marque.",
									"A client sees only the checked brands, read-only: no settings, no changes, no other brand.",
								)}
							</p>
							<BrandChecklist brands={brands} value={inviteBrands} onChange={setInviteBrands} />
						</div>
					)}
				</form>
			)}

			<div className="space-y-3">
				<h2 className="text-lg font-semibold">Membres</h2>
				<div className="divide-y rounded-md border">
					{members.map((m) => (
						<div key={m.id} className="flex items-center justify-between gap-3 p-3">
							<div className="min-w-0 flex-1">
								<p className="truncate font-medium">{m.name}</p>
								<p className="truncate text-sm text-muted-foreground">{m.email}</p>
								{m.role === "client" && (
									<p className="text-sm text-muted-foreground">
										{tl("Marques : ", "Brands: ")}
										{brandNames(brands, m.brandIds)}
									</p>
								)}
								{editing?.memberId === m.id && (
									<div className="mt-3 space-y-3">
										<BrandChecklist
											brands={brands}
											value={editing.brandIds}
											onChange={(brandIds) => setEditing({ memberId: m.id, brandIds })}
										/>
										<div className="flex gap-2">
											<Button
												type="button"
												size="sm"
												disabled={editing.brandIds.length === 0}
												onClick={saveClientBrands}
											>
												{tl("Enregistrer", "Save")}
											</Button>
											<Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>
												{tl("Annuler", "Cancel")}
											</Button>
										</div>
									</div>
								)}
							</div>
							<div className="flex shrink-0 items-center gap-3">
								<Badge variant="secondary">{roleLabel(m.role)}</Badge>
								{m.role === "client" && canManage && editing?.memberId !== m.id && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => setEditing({ memberId: m.id, brandIds: m.brandIds ?? [] })}
									>
										{tl("Marques", "Brands")}
									</Button>
								)}
								{canManage && m.userId !== currentUserId && (
									<ConfirmRemoveButton who={m.name || m.email} onConfirm={() => handleRemove(m.id)} />
								)}
							</div>
						</div>
					))}
				</div>
			</div>

			{invitations.length > 0 && (
				<div className="space-y-3">
					<h2 className="text-lg font-semibold">Invitations en attente</h2>
					<div className="divide-y rounded-md border">
						{invitations.map((inv) => (
							<div key={inv.id} className="flex items-center justify-between gap-3 p-3">
								<div className="min-w-0">
									<p className="truncate font-medium">{inv.email}</p>
									<p className="text-sm text-muted-foreground">
										{tl("Expire le ", "Expires ")}
										{new Date(inv.expiresAt).toLocaleDateString(intlLocale())}
									</p>
									{inv.role === "client" && (
										<p className="text-sm text-muted-foreground">
											{tl("Marques : ", "Brands: ")}
											{brandNames(brands, inv.brandIds)}
										</p>
									)}
								</div>
								<div className="flex shrink-0 items-center gap-3">
									<Badge variant="secondary">{roleLabel(inv.role)}</Badge>
									{canManage && (
										<Button type="button" variant="outline" size="sm" onClick={() => handleCancel(inv.id)}>
											{tl("Annuler", "Cancel")}
										</Button>
									)}
								</div>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
}
