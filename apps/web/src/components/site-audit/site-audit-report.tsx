import { IconAlertTriangleFilled, IconCircleCheckFilled, IconCircleXFilled } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import type { AuditCheck, CheckStatus, SiteAuditResult } from "@workspace/lib/site-audit";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import { checkCopy, gradeLabel } from "./check-copy";
import { FixesCard } from "./fixes-card";

const STATUS_ORDER: Record<CheckStatus, number> = { fail: 0, warn: 1, pass: 2 };

function scoreColor(score: number): string {
	if (score >= 85) return "#16a34a";
	if (score >= 70) return "#65a30d";
	if (score >= 55) return "#ca8a04";
	if (score >= 40) return "#ea580c";
	return "#dc2626";
}

export function ScoreRing({ score }: { score: number }) {
	const radius = 52;
	const circumference = 2 * Math.PI * radius;
	return (
		<svg viewBox="0 0 120 120" className="size-32 shrink-0" role="img" aria-label={`${score} / 100`}>
			<circle cx="60" cy="60" r={radius} fill="none" stroke="currentColor" strokeWidth="10" className="text-muted" />
			<circle
				cx="60"
				cy="60"
				r={radius}
				fill="none"
				stroke={scoreColor(score)}
				strokeWidth="10"
				strokeLinecap="round"
				strokeDasharray={`${(score / 100) * circumference} ${circumference}`}
				transform="rotate(-90 60 60)"
			/>
			<text x="60" y="58" textAnchor="middle" className="fill-foreground text-[30px] font-bold">
				{score}
			</text>
			<text x="60" y="80" textAnchor="middle" className="fill-muted-foreground text-[11px]">
				/ 100
			</text>
		</svg>
	);
}

export function StatusIcon({ status, className }: { status: CheckStatus; className?: string }) {
	if (status === "pass") return <IconCircleCheckFilled className={cn("size-5 text-green-600", className)} />;
	if (status === "warn") return <IconAlertTriangleFilled className={cn("size-5 text-amber-500", className)} />;
	return <IconCircleXFilled className={cn("size-5 text-red-600", className)} />;
}

function CheckRow({ check }: { check: AuditCheck }) {
	const copy = checkCopy(check);
	return (
		<li className="flex gap-3 py-4">
			<StatusIcon status={check.status} className="mt-0.5 shrink-0" />
			<div className="min-w-0 space-y-1">
				<div className="flex flex-wrap items-baseline gap-x-2">
					<span className="font-medium">{copy.title}</span>
					<span className="break-all text-sm text-muted-foreground">{copy.finding}</span>
				</div>
				<p className="text-sm text-muted-foreground">{copy.why}</p>
				{check.status !== "pass" && (
					<p className="text-sm">
						<span className="font-medium">{tl("À faire : ", "Fix: ")}</span>
						{copy.fix}
					</p>
				)}
			</div>
		</li>
	);
}

/** `plainCopy`: copy buttons that work without React, for the public site's pages. */
export function SiteAuditReport({ result, plainCopy = false }: { result: SiteAuditResult; plainCopy?: boolean }) {
	const checks = [...result.checks].sort(
		(a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.weight - a.weight,
	);
	const counts = { pass: 0, warn: 0, fail: 0 };
	for (const check of result.checks) counts[check.status]++;
	const auditedAt = new Date(result.auditedAt).toLocaleString(getLocale() === "en" ? "en-US" : "fr-FR");

	return (
		<div className="space-y-6">
			<Card>
				<CardContent className="flex flex-col items-center gap-6 pt-6 sm:flex-row">
					<ScoreRing score={result.score} />
					<div className="space-y-2 text-center sm:text-left">
						<div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
							<span className="text-2xl font-semibold">
								{tl("Note", "Grade")} {result.grade}
							</span>
							<Badge variant="secondary">{gradeLabel(result.grade)}</Badge>
						</div>
						<p className="break-all text-sm text-muted-foreground">{result.finalUrl ?? result.url}</p>
						<div className="flex flex-wrap justify-center gap-3 text-sm sm:justify-start">
							<span className="inline-flex items-center gap-1">
								<StatusIcon status="pass" className="size-4" /> {counts.pass}{" "}
								{tl(counts.pass > 1 ? "réussis" : "réussi", "passed")}
							</span>
							<span className="inline-flex items-center gap-1">
								<StatusIcon status="warn" className="size-4" /> {counts.warn} {tl("à améliorer", "to improve")}
							</span>
							<span className="inline-flex items-center gap-1">
								<StatusIcon status="fail" className="size-4" /> {counts.fail}{" "}
								{tl(counts.fail > 1 ? "bloquants" : "bloquant", "failing")}
							</span>
						</div>
						<p className="text-xs text-muted-foreground">
							{tl("Audité le", "Audited on")} {auditedAt}
						</p>
					</div>
				</CardContent>
			</Card>

			<FixesCard result={result} plainCopy={plainCopy} />

			<Card>
				<CardHeader>
					<CardTitle role="heading" aria-level={3}>
						{tl("Contrôles", "Checks")}
					</CardTitle>
					<CardDescription>
						{tl(
							"Les points bloquants d’abord, classés par impact sur votre capacité à être cité par les IA.",
							"Failing items first, ordered by their impact on getting cited by AI assistants.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<ul className="divide-y">
						{checks.map((check) => (
							<CheckRow key={check.id} check={check} />
						))}
					</ul>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle role="heading" aria-level={3}>
						{tl("Accès des robots IA", "AI crawler access")}
					</CardTitle>
					<CardDescription>
						{tl(
							"Ce que votre robots.txt autorise pour la page d’accueil. Un pare-feu ou un CDN peut aussi bloquer ces robots.",
							"What your robots.txt allows for the homepage. A firewall or CDN can block these crawlers too.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Robot", "Crawler")}</TableHead>
								<TableHead>{tl("Éditeur", "Owner")}</TableHead>
								<TableHead>{tl("Sert à", "Used for")}</TableHead>
								<TableHead>{tl("Rôle", "Role")}</TableHead>
								<TableHead className="text-right">{tl("Accès", "Access")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{result.crawlers.map((crawler) => (
								<TableRow key={crawler.id}>
									<TableCell className="font-mono text-xs">{crawler.userAgent}</TableCell>
									<TableCell>{crawler.owner}</TableCell>
									<TableCell>{crawler.product}</TableCell>
									<TableCell className="text-muted-foreground">
										{crawler.role === "answers"
											? tl("Réponses en direct", "Live answers")
											: tl("Entraînement", "Training")}
									</TableCell>
									<TableCell className="text-right">
										{crawler.allowed ? (
											<Badge variant="secondary" className="text-green-700">
												{tl("Autorisé", "Allowed")}
											</Badge>
										) : (
											<Badge variant="destructive">{tl("Bloqué", "Blocked")}</Badge>
										)}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</CardContent>
			</Card>
		</div>
	);
}
