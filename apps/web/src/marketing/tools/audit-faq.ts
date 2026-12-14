import type { Faq } from "../content";

/** The questions shown under the free audit, also given to search engines as its FAQ. */
export const AUDIT_FAQ: Faq[] = [
	{
		q: {
			fr: "Qu’est-ce que le GEO ?",
			en: "What is GEO?",
		},
		a: {
			fr: "Le GEO (Generative Engine Optimization) consiste à rendre une marque visible et recommandée dans les réponses des IA comme ChatGPT, Gemini, Claude, Perplexity et Google AI Overviews. C’est le SEO de la recherche par IA.",
			en: "GEO (Generative Engine Optimization) is the practice of making a brand visible and recommended in the answers of AI assistants such as ChatGPT, Gemini, Claude, Perplexity and Google AI Overviews. It is SEO for AI search.",
		},
	},
	{
		q: {
			fr: "Pourquoi les IA comme ChatGPT ne citent-elles pas mon site ?",
			en: "Why don’t AI assistants like ChatGPT cite my website?",
		},
		a: {
			fr: "Souvent pour des raisons techniques : robots des IA bloqués dans robots.txt, contenu affiché uniquement en JavaScript, absence de données structurées ou de sitemap. L’audit les détecte et fournit les corrections à copier.",
			en: "Often for technical reasons: AI crawlers blocked in robots.txt, content rendered only with JavaScript, no structured data or sitemap. The audit detects them and gives you the fixes to paste.",
		},
	},
	{
		q: {
			fr: "L’audit est-il vraiment gratuit ?",
			en: "Is the audit really free?",
		},
		a: {
			fr: "Oui. L’audit technique est gratuit et ne demande pas de compte : il suffit de votre site et de votre e-mail.",
			en: "Yes. The technical audit is free and needs no account: just your website and your email.",
		},
	},
	{
		q: {
			fr: "Que fait Mentazia en plus de l’audit ?",
			en: "What does Mentazia do beyond the audit?",
		},
		a: {
			fr: "Mentazia suit chaque jour ce que ChatGPT, Google AI Mode, Gemini, Claude, Perplexity et Copilot répondent sur votre marché : votre part de voix face aux concurrents, le sentiment, les sources citées et un plan d’action pour gagner des citations.",
			en: "Mentazia tracks every day what ChatGPT, Google AI Mode, Gemini, Claude, Perplexity and Copilot answer about your market: your share of voice against competitors, sentiment, cited sources and an action plan to earn citations.",
		},
	},
	{
		q: {
			fr: "Quels moteurs d’IA sont couverts ?",
			en: "Which AI engines are covered?",
		},
		a: {
			fr: "ChatGPT, Google AI Mode, Google AI Overviews, Gemini, Microsoft Copilot (Bing), Claude, Perplexity, Mistral, DeepSeek, Qwen, Kimi et Grok.",
			en: "ChatGPT, Google AI Mode, Google AI Overviews, Gemini, Microsoft Copilot (Bing), Claude, Perplexity, Mistral, DeepSeek, Qwen, Kimi and Grok.",
		},
	},
];
