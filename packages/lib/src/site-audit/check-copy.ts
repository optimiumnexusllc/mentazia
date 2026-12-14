import { tl } from "@workspace/i18n";
import type { AuditCheck, CheckId } from "./audit";

export interface CheckCopy {
	title: string;
	/** Why it matters for being cited by AI assistants. */
	why: string;
	/** What to do when it isn't passing. */
	fix: string;
	/** A one-line reading of this site's result. */
	finding: string;
}

function list(values: unknown): string {
	return Array.isArray(values) ? values.join(", ") : "";
}

export function checkCopy(check: AuditCheck): CheckCopy {
	const d = check.details;
	const copy: Record<CheckId, () => CheckCopy> = {
		reachable: () => ({
			title: tl("Site accessible", "Site reachable"),
			why: tl(
				"Une IA ne peut citer que les pages qu’elle arrive à charger.",
				"An AI assistant can only cite pages it can load.",
			),
			fix: tl(
				"Vérifiez que la page d’accueil répond avec un code 200, sans pare-feu qui bloque les robots.",
				"Make sure the homepage answers with a 200 status and no firewall blocks bots.",
			),
			finding: d.status
				? tl(`Réponse HTTP ${d.status} en ${d.elapsedMs} ms.`, `HTTP ${d.status} in ${d.elapsedMs} ms.`)
				: tl("Le site n’a pas répondu.", "The site didn’t answer."),
		}),
		https: () => ({
			title: "HTTPS",
			why: tl("Les moteurs privilégient les sources sécurisées.", "Engines favor secure sources."),
			fix: tl(
				"Servez tout le site en HTTPS et redirigez le HTTP.",
				"Serve the whole site over HTTPS and redirect HTTP.",
			),
			finding: String(d.origin ?? ""),
		}),
		"answer-crawlers": () => ({
			title: tl("Robots des moteurs de réponse", "Answer-engine crawlers"),
			why: tl(
				"ChatGPT Search, Claude, Perplexity, Google AI et Copilot envoient ces robots lire vos pages au moment de répondre. Bloqués, ils ne peuvent pas vous citer.",
				"ChatGPT Search, Claude, Perplexity, Google AI and Copilot send these crawlers to read your pages while answering. Blocked, they can’t cite you.",
			),
			fix: tl(
				"Retirez les règles Disallow qui visent ces robots dans robots.txt (ou dans votre pare-feu / CDN).",
				"Remove the Disallow rules that target these crawlers in robots.txt (or in your firewall / CDN).",
			),
			finding: list(d.blocked)
				? tl(`Bloqués : ${list(d.blocked)}.`, `Blocked: ${list(d.blocked)}.`)
				: tl(`Les ${d.total} robots de réponse sont autorisés.`, `All ${d.total} answer crawlers are allowed.`),
		}),
		"training-crawlers": () => ({
			title: tl("Robots d’entraînement des IA", "AI training crawlers"),
			why: tl(
				"Ces robots alimentent les futurs modèles. Les bloquer est un choix légitime, mais votre marque sera moins connue des IA « de mémoire ».",
				"These crawlers feed future models. Blocking them is a legitimate choice, but models will know your brand less “from memory”.",
			),
			fix: tl(
				"Si vous voulez que les modèles apprennent votre marque, autorisez GPTBot, ClaudeBot et Google-Extended.",
				"If you want models to learn your brand, allow GPTBot, ClaudeBot and Google-Extended.",
			),
			finding: list(d.blocked)
				? tl(`Bloqués : ${list(d.blocked)}.`, `Blocked: ${list(d.blocked)}.`)
				: tl("Tous autorisés.", "All allowed."),
		}),
		"robots-txt": () => ({
			title: "robots.txt",
			why: tl(
				"Le fichier qui dit aux robots ce qu’ils peuvent lire, et où trouver votre sitemap.",
				"The file that tells crawlers what they may read, and where your sitemap is.",
			),
			fix: tl(
				"Publiez un robots.txt à la racine du site avec une ligne Sitemap.",
				"Publish a robots.txt at the site root with a Sitemap line.",
			),
			finding: d.found ? tl("Présent.", "Present.") : tl("Absent.", "Missing."),
		}),
		sitemap: () => ({
			title: tl("Sitemap XML", "XML sitemap"),
			why: tl(
				"Aide les robots à découvrir toutes vos pages, pas seulement la page d’accueil.",
				"Helps crawlers find all your pages, not just the homepage.",
			),
			fix: tl(
				"Générez un sitemap.xml et déclarez-le dans robots.txt.",
				"Generate a sitemap.xml and declare it in robots.txt.",
			),
			finding: d.url ? String(d.url) : tl("Aucun sitemap trouvé.", "No sitemap found."),
		}),
		"llms-txt": () => ({
			title: "llms.txt",
			why: tl(
				"Une proposition encore débattue : un résumé en Markdown de votre site, pensé pour les IA. Google ne l’utilise pas ; son effet sur les autres assistants n’est pas démontré.",
				"A proposal still under debate: a Markdown summary of your site written for AI. Google does not use it; its effect on other assistants is unproven.",
			),
			fix: tl(
				"Publiez /llms.txt avec votre description, vos offres et les liens vers vos pages clés.",
				"Publish /llms.txt with your description, offerings and links to your key pages.",
			),
			finding: d.found ? tl("Présent.", "Present.") : tl("Absent.", "Missing."),
		}),
		"markdown-version": () => ({
			title: tl("Version Markdown pour les IA", "Markdown Version for AI"),
			why: tl(
				"Une version Markdown de vos pages (le même texte, sans menus ni scripts) est plus légère à lire pour les assistants IA. Pratique émergente : un bonus, pas une obligation.",
				"A Markdown version of your pages (the same text, without menus or scripts) is lighter for AI assistants to read. An emerging practice: a bonus, not a requirement.",
			),
			fix: tl(
				'Publiez une version .md de vos pages clés, annoncez-la avec <link rel="alternate" type="text/markdown"> et listez-la dans llms.txt. Sur WordPress, l’extension Mentazia GEO le fait pour vous. Le contenu doit rester identique à la page.',
				'Publish a .md version of your key pages, announce it with <link rel="alternate" type="text/markdown"> and list it in llms.txt. On WordPress, the Mentazia GEO plugin does it for you. The content must stay identical to the page.',
			),
			finding: d.alternate
				? tl(`Annoncée sur la page d’accueil : ${d.alternate}.`, `Announced on the homepage: ${d.alternate}.`)
				: Number(d.llmsLinks) > 0
					? tl(`${d.llmsLinks} lien(s) .md dans llms.txt.`, `${d.llmsLinks} .md link(s) in llms.txt.`)
					: tl("Aucune version Markdown trouvée.", "No Markdown version found."),
		}),
		"server-rendered": () => ({
			title: tl("Contenu lisible sans JavaScript", "Content readable without JavaScript"),
			why: tl(
				"La plupart des robots IA n’exécutent pas JavaScript. Si votre texte n’apparaît qu’après chargement du JS, ils voient une page vide.",
				"Most AI crawlers don’t run JavaScript. If your text only appears after JS loads, they see an empty page.",
			),
			fix: tl(
				"Activez le rendu côté serveur (SSR) ou la génération statique pour vos pages importantes.",
				"Turn on server-side rendering (SSR) or static generation for your important pages.",
			),
			finding: tl(`${d.words ?? 0} mots visibles dans le HTML brut.`, `${d.words ?? 0} visible words in the raw HTML.`),
		}),
		"structured-data": () => ({
			title: tl("Données structurées (schema.org)", "Structured data (schema.org)"),
			why: tl(
				"Le balisage JSON-LD dit explicitement aux IA qui vous êtes, ce que vous vendez, vos avis et vos FAQ.",
				"JSON-LD markup tells AI explicitly who you are, what you sell, your reviews and your FAQs.",
			),
			fix: tl(
				"Ajoutez au minimum Organization (ou LocalBusiness), puis Product, FAQPage ou Article selon vos pages.",
				"Add at least Organization (or LocalBusiness), then Product, FAQPage or Article depending on your pages.",
			),
			finding: list(d.types)
				? tl(`Types trouvés : ${list(d.types)}.`, `Types found: ${list(d.types)}.`)
				: tl("Aucun.", "None."),
		}),
		meta: () => ({
			title: tl("Titre, description et langue", "Title, description and language"),
			why: tl(
				"Les IA s’en servent pour résumer la page et choisir la langue de la réponse.",
				"AI uses them to summarize the page and pick the answer’s language.",
			),
			fix: tl(
				"Renseignez une balise title, une meta description et l’attribut lang sur <html>.",
				"Set a title tag, a meta description and the lang attribute on <html>.",
			),
			finding: [
				d.title ? `title ✓` : `title ✗`,
				d.description ? `description ✓` : `description ✗`,
				d.lang ? `lang=${d.lang}` : `lang ✗`,
			].join(" · "),
		}),
		indexable: () => ({
			title: tl("Indexable", "Indexable"),
			why: tl(
				"Une balise noindex retire la page des moteurs, et donc des AI Overviews et de Copilot.",
				"A noindex tag removes the page from search engines, and so from AI Overviews and Copilot.",
			),
			fix: tl(
				"Retirez noindex de la meta robots et de l’en-tête X-Robots-Tag.",
				"Remove noindex from the robots meta tag and the X-Robots-Tag header.",
			),
			finding: d.robots ? String(d.robots) : tl("Aucune restriction.", "No restriction."),
		}),
		"open-graph": () => ({
			title: "Open Graph",
			why: tl(
				"Titre et image de partage : réutilisés par les assistants qui affichent des aperçus de liens.",
				"Share title and image: reused by assistants that show link previews.",
			),
			fix: tl("Ajoutez og:title, og:description et og:image.", "Add og:title, og:description and og:image."),
			finding: check.status === "pass" ? tl("Complet.", "Complete.") : tl("Incomplet.", "Incomplete."),
		}),
		canonical: () => canonicalCopy(d),
		hreflang: () => hreflangCopy(d),
		"broken-links": () => ({
			title: tl("Liens cassés", "Broken links"),
			why: tl(
				"Un lien vers une page en erreur fait perdre des visites et signale aux robots un site mal entretenu.",
				"A link to an error page loses visits and tells crawlers the site is poorly maintained.",
			),
			fix: tl(
				"Corrigez ou retirez ces liens, ou redirigez (301) les pages déplacées vers leur nouvelle adresse.",
				"Fix or remove these links, or redirect (301) moved pages to their new address.",
			),
			finding:
				list(d.broken) === ""
					? tl(`Aucun lien cassé sur ${d.checked} vérifiés.`, `No broken link out of ${d.checked} checked.`)
					: tl(
							`${(d.broken as string[]).length} sur ${d.checked} : ${list(d.broken)}`,
							`${(d.broken as string[]).length} of ${d.checked}: ${list(d.broken)}`,
						),
		}),
		"page-speed": () => speedCopy(d),
	};
	return copy[check.id]();
}

type Details = AuditCheck["details"];

function canonicalCopy(d: Details): CheckCopy {
	const issues: Record<string, () => string> = {
		"": () => tl("Adresse canonique correcte.", "Canonical address is correct."),
		"other-page": () => tl(`Pointe vers ${d.canonical}.`, `Points to ${d.canonical}.`),
		missing: () => tl("Aucune balise canonical.", "No canonical tag."),
		relative: () => tl("Adresse relative : utilisez l’adresse complète.", "Relative address: use the full address."),
		"other-site": () => tl(`Pointe vers un autre site : ${d.canonical}.`, `Points to another site: ${d.canonical}.`),
		protocol: () => tl("Pointe vers la version http du site.", "Points to the http version of the site."),
		multiple: () =>
			tl(`Plusieurs balises différentes : ${list(d.canonical)}.`, `Several different tags: ${list(d.canonical)}.`),
		invalid: () => tl("Adresse invalide.", "Invalid address."),
	};
	return {
		title: tl("Adresse canonique", "Canonical address"),
		why: tl(
			"Elle dit aux moteurs quelle adresse est la vraie quand une page existe en plusieurs versions. Sans elle, ils choisissent seuls, parfois la mauvaise.",
			"It tells search engines which address is the real one when a page exists in several versions. Without it, they choose on their own, sometimes wrongly.",
		),
		fix: tl(
			'Ajoutez dans <head> une seule balise <link rel="canonical" href="https://…"> avec l’adresse complète de la page.',
			'Add a single <link rel="canonical" href="https://…"> in <head> with the page’s full address.',
		),
		finding: (issues[String(d.issue ?? "")] ?? issues[""])?.() ?? "",
	};
}

function hreflangCopy(d: Details): CheckCopy {
	const count = Number(d.count ?? 0);
	const problems = [
		list(d.invalid) && tl(`codes invalides : ${list(d.invalid)}`, `invalid codes: ${list(d.invalid)}`),
		list(d.relative) && tl("adresses relatives", "relative addresses"),
		list(d.duplicates) && tl(`langues en double : ${list(d.duplicates)}`, `duplicate languages: ${list(d.duplicates)}`),
		count > 0 && d.selfListed === false && tl("la page ne se cite pas elle-même", "the page does not list itself"),
	].filter(Boolean);
	return {
		title: tl("Versions linguistiques (hreflang)", "Language versions (hreflang)"),
		why: tl(
			"Elles orientent chaque moteur, et les IA qui s’y appuient, vers la bonne langue : français à Abidjan, anglais à Lagos.",
			"They point each search engine, and the AI built on it, to the right language: French in Abidjan, English in Lagos.",
		),
		fix: tl(
			"Sur chaque version, listez toutes les versions, y compris elle-même, avec des codes valides (fr, en-GB, x-default) et des adresses complètes.",
			"On each version, list every version, itself included, with valid codes (fr, en-GB, x-default) and full addresses.",
		),
		finding:
			count === 0
				? tl(
						"Aucune déclarée (normal pour un site dans une seule langue).",
						"None declared (normal for a one-language site).",
					)
				: problems.length > 0
					? problems.join(" · ")
					: tl(
							`${count} versions correctes : ${list(d.languages)}.`,
							`${count} correct versions: ${list(d.languages)}.`,
						),
	};
}

function ms(value: unknown): string {
	const n = Number(value);
	return n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`;
}

function speedCopy(d: Details): CheckCopy {
	const parts = [
		Number(d.score) >= 0 ? tl(`score mobile ${d.score}/100`, `mobile score ${d.score}/100`) : "",
		Number(d.lcpMs) >= 0 ? `LCP ${ms(d.lcpMs)}` : "",
		Number(d.inpMs) >= 0 ? `INP ${ms(d.inpMs)}` : "",
		Number(d.cls) >= 0 ? `CLS ${d.cls}` : "",
	].filter(Boolean);
	const source =
		d.source === "page"
			? tl("mesures de vrais visiteurs (Chrome)", "real visitors’ measurements (Chrome)")
			: d.source === "origin"
				? tl("mesures de vrais visiteurs sur l’ensemble du site", "real visitors’ measurements across the site")
				: tl("test simulé sur mobile", "simulated mobile test");
	return {
		title: tl("Vitesse (Core Web Vitals)", "Speed (Core Web Vitals)"),
		why: tl(
			"Google classe moins bien les pages lentes, et les IA puisent dans ce classement. Une page lente perd aussi les visiteurs que les IA envoient.",
			"Google ranks slow pages lower, and AI draws on that ranking. A slow page also loses the visitors AI sends.",
		),
		fix: tl(
			"Allégez les images (WebP, dimensions adaptées), différez les scripts non essentiels, réservez la place des images et publicités, et utilisez un cache ou un CDN.",
			"Lighten images (WebP, right sizes), defer non-essential scripts, reserve space for images and ads, and use caching or a CDN.",
		),
		finding: `${parts.join(" · ")} (${source}).`,
	};
}

export function gradeLabel(grade: string): string {
	const labels: Record<string, string> = {
		A: tl("Excellent", "Excellent"),
		B: tl("Bon", "Good"),
		C: tl("Moyen", "Fair"),
		D: tl("Faible", "Weak"),
		E: tl("Critique", "Critical"),
	};
	return labels[grade] ?? grade;
}
