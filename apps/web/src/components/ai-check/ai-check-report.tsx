import { IconCircleCheckFilled, IconCircleXFilled, IconClockExclamation } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { AiCheckResult, EngineResult } from "@workspace/lib/ai-check";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent } from "@workspace/ui/components/card";
import { cn } from "@workspace/ui/lib/utils";

function verdict(score: number): { title: string; text: string; tone: string } {
	if (score >= 70) {
		return {
			title: tl("Les IA vous recommandent", "AI assistants recommend you"),
			text: tl(
				"Belle position. L’enjeu maintenant : la garder chaque jour face à des concurrents qui, eux aussi, travaillent leur visibilité IA.",
				"Strong position. The challenge now is keeping it every day against competitors who are working on their AI visibility too.",
			),
			tone: "text-emerald-700",
		};
	}
	if (score > 0) {
		return {
			title: tl("Vous êtes cité, mais pas partout", "You’re mentioned, but not everywhere"),
			text: tl(
				"Certains assistants vous recommandent, d’autres orientent vos clients vers vos concurrents. Chaque réponse manquée est un client potentiel perdu.",
				"Some assistants recommend you, others send your customers to competitors. Every missed answer is a potential customer lost.",
			),
			tone: "text-amber-600",
		};
	}
	return {
		title: tl("Les IA recommandent vos concurrents, pas vous", "AI assistants recommend your competitors, not you"),
		text: tl(
			"Quand un client pose cette question à une IA, votre marque n’apparaît pas. La bonne nouvelle : cela se corrige, et vos concurrents ne l’ont souvent pas encore fait.",
			"When a customer asks an AI this question, your brand doesn’t come up. The good news: it can be fixed, and your competitors often haven’t done it yet.",
		),
		tone: "text-red-700",
	};
}

function EngineCard({ engine, brandName }: { engine: EngineResult; brandName: string }) {
	const status = !engine.ok ? "timeout" : engine.mentioned ? "yes" : "no";
	return (
		<Card className={cn(status === "yes" && "border-emerald-300", status === "no" && "border-red-200")}>
			<CardContent className="space-y-3 pt-5">
				<div className="flex items-center justify-between gap-3">
					<p className="font-semibold">{engine.label}</p>
					{status === "yes" && (
						<Badge className="gap-1 bg-emerald-700 text-white">
							<IconCircleCheckFilled className="size-3.5" />
							{engine.position
								? tl(`Cité · n°${engine.position}`, `Mentioned · #${engine.position}`)
								: tl("Cité", "Mentioned")}
						</Badge>
					)}
					{status === "no" && (
						<Badge variant="destructive" className="gap-1">
							<IconCircleXFilled className="size-3.5" />
							{tl("Absent", "Not mentioned")}
						</Badge>
					)}
					{status === "timeout" && (
						<Badge variant="secondary" className="gap-1">
							<IconClockExclamation className="size-3.5" />
							{tl("Pas de réponse", "No answer")}
						</Badge>
					)}
				</div>
				{engine.excerpt && (
					<blockquote className="border-l-2 pl-3 text-sm text-muted-foreground italic">{engine.excerpt}</blockquote>
				)}
				{engine.recommended.length > 0 && (
					<div className="space-y-1.5">
						<p className="text-xs font-medium text-muted-foreground uppercase">
							{engine.mentioned
								? tl("Également recommandés", "Also recommended")
								: tl(`Recommandés à la place de ${brandName}`, `Recommended instead of ${brandName}`)}
						</p>
						<div className="flex flex-wrap gap-1.5">
							{engine.recommended.map((name) => (
								<Badge key={name} variant="outline">
									{name}
								</Badge>
							))}
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

export function AiCheckReport({ result }: { result: AiCheckResult }) {
	const v = verdict(result.score);
	const answered = result.engines.filter((engine) => engine.ok);
	const cited = answered.filter((engine) => engine.mentioned).length;
	return (
		<div className="space-y-6">
			<Card>
				<CardContent className="flex flex-wrap items-center gap-6 pt-6">
					<div className="text-center">
						<p className={cn("text-5xl font-extrabold", v.tone)}>
							{cited}/{answered.length}
						</p>
						<p className="text-xs text-muted-foreground">{tl("IA vous citent", "AIs mention you")}</p>
					</div>
					<div className="min-w-0 flex-1 space-y-1">
						<h2 className={cn("text-xl font-bold", v.tone)}>{v.title}</h2>
						<p className="text-sm text-muted-foreground">{v.text}</p>
						<p className="text-xs text-muted-foreground">
							{tl(`Question posée : « ${result.question} »`, `Question asked: “${result.question}”`)}
						</p>
					</div>
				</CardContent>
			</Card>
			<div className="grid gap-4 md:grid-cols-3">
				{result.engines.map((engine) => (
					<EngineCard key={engine.model} engine={engine} brandName={result.brandName} />
				))}
			</div>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Les réponses des IA varient d’une fois à l’autre : ce test est un instantané. Mentazia pose vos questions plusieurs fois par jour à plus de 10 assistants pour mesurer votre vraie visibilité.",
					"AI answers vary from one run to the next: this check is a snapshot. Mentazia asks your questions several times a day to 10+ assistants to measure your real visibility.",
				)}
			</p>
		</div>
	);
}
