import { IconDownload, IconQrcode, IconShieldCheck } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { useState } from "react";
import { downloadSvgAsPng } from "@/lib/svg-to-png";
import type { BadgeSettings } from "@/server/badge";

function hostOf(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return url;
	}
}

/** The badge's QR code and print-ready card, with the safeguards spelled out for the brand. */
export function BadgeQrCard({ settings }: { settings: BadgeSettings }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const version = encodeURIComponent(settings.computedAt ?? "");
	const qrUrl = `/api/badge-qr/${settings.token}.svg?size=480&v=${version}`;
	const stickerUrl = `/api/badge-sticker/${settings.token}.svg?lang=${getLocale()}&v=${version}`;
	const verifyHost = hostOf(settings.verifyUrl);

	async function png(kind: "qr" | "sticker") {
		setBusy(true);
		setError(null);
		try {
			if (kind === "qr") await downloadSvgAsPng(qrUrl, "mentazia-qr-code.png", 2048);
			else await downloadSvgAsPng(stickerUrl, "mentazia-score-geo.png", 1800);
		} catch {
			setError(
				tl("Le téléchargement PNG a échoué. Utilisez la version SVG.", "The PNG download failed. Use the SVG version."),
			);
		} finally {
			setBusy(false);
		}
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconQrcode className="size-5" />
					QR code
				</CardTitle>
				<CardDescription>
					À imprimer sur une vitrine, un flyer, une carte de visite ou un emballage. Le scan ouvre la page de
					vérification du score, qui invite chaque visiteur à tester gratuitement son propre site.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<div className="grid gap-6 sm:grid-cols-2">
					<div className="space-y-3">
						<div className="rounded-xl border bg-white p-3">
							<img
								src={qrUrl}
								alt={tl("QR code du badge GEO", "GEO badge QR code")}
								className="mx-auto w-full max-w-60"
							/>
						</div>
						<div className="flex flex-wrap gap-2">
							<a href={`${qrUrl}&download=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>
								<IconDownload className="size-4" />
								SVG
							</a>
							<Button variant="outline" size="sm" disabled={busy} onClick={() => png("qr")}>
								<IconDownload className="size-4" />
								PNG haute définition
							</Button>
						</div>
					</div>
					<div className="space-y-3">
						<div className="rounded-xl border bg-muted/40 p-3">
							<img
								src={stickerUrl}
								alt={tl("Autocollant Score GEO", "GEO score sticker")}
								className="mx-auto w-full max-w-52"
							/>
						</div>
						<div className="flex flex-wrap gap-2">
							<a href={`${stickerUrl}&download=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>
								<IconDownload className="size-4" />
								Autocollant SVG
							</a>
							<Button variant="outline" size="sm" disabled={busy} onClick={() => png("sticker")}>
								<IconDownload className="size-4" />
								Autocollant PNG
							</Button>
						</div>
					</div>
				</div>
				{error && <p className="text-sm text-destructive">{error}</p>}
				<p className="text-sm">{tl(`Scans du QR code : ${settings.qrScans}`, `QR code scans: ${settings.qrScans}`)}</p>
				<div className="space-y-1.5 rounded-lg border bg-muted/30 p-4 text-sm">
					<p className="flex items-center gap-2 font-medium">
						<IconShieldCheck className="size-4 text-emerald-700" />
						Sécurisé par conception
					</p>
					<ul className="list-disc space-y-1 pl-5 text-muted-foreground">
						<li>
							{tl(
								`Le code mène uniquement à ${verifyHost}, en HTTPS. L’adresse est imprimée sous le QR code pour que chacun puisse la vérifier avant d’ouvrir.`,
								`The code only leads to ${verifyHost}, over HTTPS. The address is printed under the QR code so anyone can check it before opening.`,
							)}
						</li>
						<li>Le score affiché est calculé par Mentazia : il ne peut pas être modifié par un tiers.</li>
						<li>Le code ne contient aucune donnée personnelle, seulement un identifiant aléatoire.</li>
						<li>« Générer un nouveau lien » désactive aussi tous les QR codes déjà imprimés.</li>
					</ul>
				</div>
			</CardContent>
		</Card>
	);
}
