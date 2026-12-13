import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import type { AgentProfile } from "@workspace/lib/db/schema-agentic";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Switch } from "@workspace/ui/components/switch";
import { Textarea } from "@workspace/ui/components/textarea";
import { type FormEvent, useState } from "react";
import { CopyField } from "@/components/copy-button";
import { type AgentsPageData, type McpTestResult, saveMcpSettingsFn, testBrandMcpFn } from "@/server/agentic-fn";
import { CopyBlock } from "./copy-block";

type Mcp = AgentsPageData["mcp"];

interface ListField<T> {
	key: keyof T & string;
	label: string;
	multiline?: boolean;
}

function ListEditor<T extends Record<string, string>>(props: {
	id: string;
	title: string;
	items: T[];
	blank: T;
	fields: ListField<T>[];
	disabled: boolean;
	addLabel: string;
	onChange: (items: T[]) => void;
}) {
	const update = (index: number, key: keyof T, value: string) =>
		props.onChange(props.items.map((item, position) => (position === index ? { ...item, [key]: value } : item)));
	return (
		<fieldset className="space-y-3">
			<legend className="text-sm font-medium">{props.title}</legend>
			{props.items.map((item, index) => (
				<div key={`${props.id}-${index}`} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
					{props.fields.map((field) => {
						const id = `${props.id}-${index}-${field.key}`;
						return (
							<div key={field.key} className={field.multiline ? "space-y-1 sm:col-span-2" : "space-y-1"}>
								<Label htmlFor={id} className="text-xs">
									{field.label}
								</Label>
								{field.multiline ? (
									<Textarea
										id={id}
										value={item[field.key]}
										disabled={props.disabled}
										onChange={(event) => update(index, field.key, event.target.value)}
									/>
								) : (
									<Input
										id={id}
										value={item[field.key]}
										disabled={props.disabled}
										onChange={(event) => update(index, field.key, event.target.value)}
									/>
								)}
							</div>
						);
					})}
					{!props.disabled && (
						<div className="sm:col-span-2">
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => props.onChange(props.items.filter((_, position) => position !== index))}
							>
								<IconTrash />
								{tl("Retirer", "Remove")}
							</Button>
						</div>
					)}
				</div>
			))}
			{!props.disabled && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => props.onChange([...props.items, { ...props.blank }])}
				>
					<IconPlus />
					{props.addLabel}
				</Button>
			)}
		</fieldset>
	);
}

function ProfileCard({ brandId, mcp, isAdmin }: { brandId: string; mcp: Mcp; isAdmin: boolean }) {
	const queryClient = useQueryClient();
	const [enabled, setEnabled] = useState(mcp.enabled);
	const [profile, setProfile] = useState<AgentProfile>(mcp.profile);
	const set =
		<K extends keyof AgentProfile>(key: K) =>
		(value: AgentProfile[K]) =>
			setProfile((current) => ({ ...current, [key]: value }));
	const save = useMutation({
		mutationFn: () => saveMcpSettingsFn({ data: { brandId, enabled, profile } }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents", brandId] }),
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		save.mutate();
	};
	const disabled = !isAdmin;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Ce que votre MCP publie", "What Your MCP Publishes")}</CardTitle>
				<CardDescription>
					{tl(
						"Vos faits de référence (page Exactitude) et les produits valides de votre flux y figurent déjà. Ajoutez ici une présentation, vos contacts, une FAQ et vos points de vente.",
						"Your reference facts (Accuracy page) and the valid products of your feed are already included. Add a description, contacts, an FAQ and your locations here.",
					)}
					{!isAdmin &&
						` ${tl("Seul un administrateur de la marque peut les modifier.", "Only a brand admin can change them.")}`}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<form onSubmit={submit} className="space-y-6">
					<div className="flex items-center gap-3">
						<Switch id="mcp-enabled" checked={enabled} disabled={disabled} onCheckedChange={setEnabled} />
						<Label htmlFor="mcp-enabled">{tl("Activer le Brand MCP", "Turn On the Brand MCP")}</Label>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="mcp-summary">{tl("Présentation courte", "Short Description")}</Label>
						<Textarea
							id="mcp-summary"
							maxLength={600}
							value={profile.summary}
							disabled={disabled}
							onChange={(event) => set("summary")(event.target.value)}
						/>
					</div>
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="mcp-email">{tl("E-mail de contact", "Contact Email")}</Label>
							<Input
								id="mcp-email"
								type="email"
								autoComplete="email"
								value={profile.email}
								disabled={disabled}
								onChange={(event) => set("email")(event.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="mcp-phone">{tl("Téléphone", "Phone")}</Label>
							<Input
								id="mcp-phone"
								type="tel"
								autoComplete="tel"
								value={profile.phone}
								disabled={disabled}
								onChange={(event) => set("phone")(event.target.value)}
							/>
						</div>
					</div>
					<ListEditor
						id="mcp-faq"
						title={tl("Questions fréquentes", "Frequently Asked Questions")}
						items={profile.faq}
						blank={{ question: "", answer: "" }}
						fields={[
							{ key: "question", label: tl("Question", "Question"), multiline: true },
							{ key: "answer", label: tl("Réponse", "Answer"), multiline: true },
						]}
						disabled={disabled}
						addLabel={tl("Ajouter une question", "Add a Question")}
						onChange={set("faq")}
					/>
					<ListEditor
						id="mcp-locations"
						title={tl("Points de vente et horaires", "Locations and Opening Hours")}
						items={profile.locations}
						blank={{ name: "", address: "", hours: "", phone: "", url: "" }}
						fields={[
							{ key: "name", label: tl("Nom", "Name") },
							{ key: "address", label: tl("Adresse", "Address") },
							{ key: "hours", label: tl("Horaires", "Opening Hours") },
							{ key: "phone", label: tl("Téléphone", "Phone") },
							{ key: "url", label: tl("Page web", "Web Page") },
						]}
						disabled={disabled}
						addLabel={tl("Ajouter un point de vente", "Add a Location")}
						onChange={set("locations")}
					/>
					<ListEditor
						id="mcp-links"
						title={tl("Liens officiels", "Official Links")}
						items={profile.links}
						blank={{ label: "", url: "" }}
						fields={[
							{ key: "label", label: tl("Intitulé", "Label") },
							{ key: "url", label: tl("Adresse", "Address") },
						]}
						disabled={disabled}
						addLabel={tl("Ajouter un lien", "Add a Link")}
						onChange={set("links")}
					/>
					{save.error && (
						<p role="alert" className="text-sm text-destructive">
							{save.error.message}
						</p>
					)}
					{save.isSuccess && <p className="text-sm text-green-700">{tl("Enregistré.", "Saved.")}</p>}
					{isAdmin && (
						<Button type="submit" disabled={save.isPending}>
							{tl("Enregistrer", "Save")}
						</Button>
					)}
				</form>
			</CardContent>
		</Card>
	);
}

function AnnounceCard({ mcp }: { mcp: Mcp }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex flex-wrap items-center gap-2">
					{tl("Adresse et annonce", "Address and Announcement")}
					{mcp.enabled ? (
						<Badge variant="secondary" className="text-green-700">
							{tl("Actif", "On")}
						</Badge>
					) : (
						<Badge variant="outline">{tl("Désactivé", "Off")}</Badge>
					)}
				</CardTitle>
				<CardDescription>
					{tl(
						"Public, en lecture seule et limité en débit. Désactivé, il répond « introuvable ».",
						"Public, read-only and rate limited. When off, it answers “not found”.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="space-y-1.5">
					<p className="text-sm font-medium">
						{tl("Point d’accès MCP (Streamable HTTP)", "MCP Endpoint (Streamable HTTP)")}
					</p>
					<CopyField value={mcp.endpoint} label={tl("Point d’accès MCP", "MCP endpoint")} />
				</div>
				<div className="space-y-1.5">
					<p className="text-sm font-medium">{tl("Point d’accès NLWeb", "NLWeb Endpoint")}</p>
					<CopyField value={mcp.askUrl} label={tl("Point d’accès NLWeb", "NLWeb endpoint")} />
				</div>
				<CopyBlock
					title={tl(
						"1. Fichier à publier sur votre site : /.well-known/ai-catalog.json",
						"1. File to publish on your site: /.well-known/ai-catalog.json",
					)}
					value={mcp.catalogJson}
				/>
				<CopyBlock
					title={tl("2. Ligne à ajouter à votre /llms.txt", "2. Line to add to your /llms.txt")}
					value={mcp.llmsLine}
				/>
				<p className="text-xs text-muted-foreground">
					{tl(
						"Le catalogue suit la spécification MCP Server Cards (SEP-2127) ; la fiche du serveur est servie à l’adresse ",
						"The catalog follows the MCP Server Cards specification (SEP-2127); the server card is served at ",
					)}
					<span className="break-all font-mono">{mcp.cardUrl}</span>.
				</p>
			</CardContent>
		</Card>
	);
}

const TEST_TOOLS = ["answer_question", "search_products", "list_locations", "get_brand_profile"] as const;
type TestTool = (typeof TEST_TOOLS)[number];

function TestCard({ brandId, mcp }: { brandId: string; mcp: Mcp }) {
	const [tool, setTool] = useState<TestTool>("answer_question");
	const [question, setQuestion] = useState("");
	const [result, setResult] = useState<McpTestResult | null>(null);
	const ask = useMutation({
		mutationFn: () => testBrandMcpFn({ data: { brandId, tool, question } }),
		onSuccess: setResult,
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		ask.mutate();
	};
	const needsQuestion = tool !== "get_brand_profile" && tool !== "list_locations";
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Poser une question à votre MCP", "Ask Your MCP a Question")}</CardTitle>
				<CardDescription>
					{tl(
						"Voici exactement ce qu’un agent reçoit. Le test fonctionne même MCP désactivé : rien n’est publié.",
						"This is exactly what an agent receives. The test works even with the MCP off: nothing is published.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<ul className="grid gap-2 sm:grid-cols-2">
					{mcp.tools.map((item) => (
						<li key={item.name} className="rounded-lg border p-3">
							<p className="font-mono text-sm">{item.name}</p>
							<p className="text-xs text-muted-foreground">{item.description}</p>
						</li>
					))}
				</ul>
				<form onSubmit={submit} className="grid gap-2 sm:grid-cols-[14rem_1fr_auto] sm:items-end">
					<div className="space-y-1.5">
						<Label htmlFor="mcp-test-tool">{tl("Outil", "Tool")}</Label>
						<Select value={tool} onValueChange={(value) => setTool(value as TestTool)}>
							<SelectTrigger id="mcp-test-tool" className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{TEST_TOOLS.map((name) => (
									<SelectItem key={name} value={name}>
										{name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="mcp-test-question">{tl("Question", "Question")}</Label>
						<Input
							id="mcp-test-question"
							value={question}
							maxLength={300}
							disabled={tool === "get_brand_profile"}
							placeholder={tl("Par exemple : livrez-vous à Abidjan ?", "For example: do you deliver to Lagos?")}
							onChange={(event) => setQuestion(event.target.value)}
						/>
					</div>
					<Button type="submit" disabled={ask.isPending || (needsQuestion && !question.trim())}>
						{tl("Envoyer", "Send")}
					</Button>
				</form>
				{ask.error && (
					<p role="alert" className="text-sm text-destructive">
						{ask.error.message}
					</p>
				)}
				{result && (
					<div className="space-y-2">
						<p className="text-sm font-medium">
							{result.isError ? tl("Réponse (erreur)", "Response (Error)") : tl("Réponse", "Response")}
						</p>
						<pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 text-xs">{result.response}</pre>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

export function McpTab({ brandId, data }: { brandId: string; data: AgentsPageData }) {
	return (
		<div className="space-y-6">
			<p className="max-w-2xl text-sm text-muted-foreground">
				{tl(
					"Le Brand MCP est un point d’accès que Mentazia héberge pour vous : les assistants et agents IA y lisent vos informations vérifiées (faits, offres, FAQ, horaires) au lieu de les deviner à partir de pages tierces.",
					"The Brand MCP is an endpoint Mentazia hosts for you: AI assistants and agents read your verified information there (facts, offers, FAQ, hours) instead of guessing from third-party pages.",
				)}
			</p>
			<div className="grid gap-6 lg:grid-cols-2">
				<AnnounceCard mcp={data.mcp} />
				<TestCard brandId={brandId} mcp={data.mcp} />
			</div>
			<ProfileCard key={JSON.stringify(data.mcp.profile)} brandId={brandId} mcp={data.mcp} isAdmin={data.isAdmin} />
		</div>
	);
}
