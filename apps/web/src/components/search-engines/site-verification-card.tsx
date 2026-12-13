/**
 * "Verify your site": Search Console and GA4 are only read for a site the brand
 * proved it controls, with a file, a meta tag or a DNS record.
 */

import { IconCircleCheck, IconShieldCheck } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { CopyField } from "@/components/copy-button";
import { getSiteVerificationFn, type SiteVerificationView, verifySiteFn } from "@/server/site-verification-fn";
import { formatWhen } from "./labels";
import { NoticeLine, useAction } from "./ui-parts";

function methodLabel(method: SiteVerificationView["method"]): string {
	if (method === "dns") return tl("enregistrement DNS", "DNS record");
	if (method === "meta") return tl("balise meta", "meta tag");
	return tl("fichier", "file");
}

function verifyMessage(code: string | null): string {
	if (code === "no-website")
		return tl(
			"Renseignez d’abord le site web de la marque dans ses réglages.",
			"Enter the brand’s website in its settings first.",
		);
	return tl(
		"Aucune des trois preuves n’a été trouvée. Vérifiez que le fichier, la balise ou l’enregistrement DNS est bien en ligne (un enregistrement DNS peut mettre quelques heures à apparaître), puis réessayez.",
		"None of the three proofs was found. Check that the file, tag or DNS record is online (a DNS record can take a few hours to show up), then try again.",
	);
}

function Methods({ proof }: { proof: NonNullable<SiteVerificationView["proof"]> }) {
	return (
		<ol className="list-decimal space-y-4 pl-5 text-sm">
			<li className="space-y-2">
				<p>
					<span className="font-medium">{tl("Fichier", "File")}</span>
					{tl(
						" — mettez en ligne un fichier texte qui contient seulement ce code :",
						" — put online a text file that contains only this code:",
					)}
				</p>
				<CopyField value={proof.fileContent} label={tl("Code à publier", "Code to publish")} className="sm:max-w-lg" />
				<p className="text-muted-foreground">{tl("à cette adresse :", "at this address:")}</p>
				<CopyField value={proof.fileUrl} label={tl("Adresse du fichier", "File address")} className="sm:max-w-lg" />
				<p className="text-xs text-muted-foreground">
					{tl(
						"Ou, si le dossier .well-known n’est pas accessible : ",
						"Or, if the .well-known folder isn’t reachable: ",
					)}
					<span className="break-all font-mono">{proof.tokenFileUrl}</span>
				</p>
			</li>
			<li className="space-y-2">
				<p>
					<span className="font-medium">{tl("Balise meta", "Meta tag")}</span>
					{tl(
						" — dans le <head> de votre page d’accueil (l’extension WordPress Mentazia GEO peut l’ajouter pour vous) :",
						" — in your home page’s <head> (the Mentazia GEO WordPress plugin can add it for you):",
					)}
				</p>
				<CopyField value={proof.metaTag} label={tl("Balise meta", "Meta tag")} className="sm:max-w-2xl" />
			</li>
			<li className="space-y-2">
				<p>
					<span className="font-medium">{tl("Enregistrement DNS", "DNS record")}</span>
					{tl(
						" — chez votre hébergeur de domaine, ajoutez un enregistrement TXT sur le domaine principal, avec cette valeur :",
						" — at your domain host, add a TXT record on the main domain, with this value:",
					)}
				</p>
				<CopyField value={proof.dnsRecord} label={tl("Valeur TXT", "TXT value")} className="sm:max-w-2xl" />
			</li>
		</ol>
	);
}

export function SiteVerificationCard({ brandId, onVerified }: { brandId: string; onVerified?: () => Promise<void> }) {
	const queryClient = useQueryClient();
	const queryKey = ["site-verification", brandId];
	const { data, isPending, error } = useQuery({
		queryKey,
		queryFn: () => getSiteVerificationFn({ data: { brandId } }),
	});
	const { busy, notice, act } = useAction(async () => {
		await queryClient.invalidateQueries({ queryKey });
		await onVerified?.();
	}, verifyMessage);

	if (isPending) return <Skeleton className="h-40 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconShieldCheck className="size-5" aria-hidden />
					{tl("Vérifier votre site", "Verify Your Site")}
				</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						`Avant de lire vos données Search Console et Google Analytics, Mentazia s’assure que ${data.domain ?? "ce site"} vous appartient. Une seule des trois méthodes suffit.`,
						`Before reading your Search Console and Google Analytics data, Mentazia makes sure ${data.domain ?? "this site"} is yours. Any one of the three methods is enough.`,
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{data.verified ? (
					<p role="status" className="flex items-center gap-2 text-sm text-emerald-700">
						<IconCircleCheck className="size-4" aria-hidden />
						{tl(
							`Site vérifié (${methodLabel(data.method)}, le ${formatWhen(data.verifiedAt)}).`,
							`Site verified (${methodLabel(data.method)}, ${formatWhen(data.verifiedAt)}).`,
						)}
					</p>
				) : (
					<p className="text-sm font-medium">
						{tl(
							"Site non vérifié : Search Console et Google Analytics restent en pause, vos données déjà relevées sont conservées.",
							"Site not verified: Search Console and Google Analytics are paused; data already collected is kept.",
						)}
					</p>
				)}
				{!data.canManage ? (
					<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
						{tl(
							"Seul un administrateur de l’organisation peut vérifier le site.",
							"Only an organization admin can verify the site.",
						)}
					</p>
				) : (
					<>
						{data.proof && !data.verified && <Methods proof={data.proof} />}
						<Button
							variant={data.verified ? "outline" : "default"}
							disabled={busy || !data.domain}
							onClick={() => act(() => verifySiteFn({ data: { brandId } }))}
						>
							{data.verified ? tl("Vérifier à nouveau", "Verify Again") : tl("Vérifier", "Verify")}
						</Button>
						{data.verified && (
							<p className="text-xs text-muted-foreground">
								{tl(
									"Gardez la preuve en ligne : une nouvelle vérification sans elle met Search Console et Google Analytics en pause.",
									"Keep the proof online: verifying again without it pauses Search Console and Google Analytics.",
								)}
							</p>
						)}
						<NoticeLine notice={notice?.ok ? { ok: true, text: tl("Site vérifié.", "Site verified.") } : notice} />
					</>
				)}
			</CardContent>
		</Card>
	);
}
