/**
 * Every public identity of the product lives here, so a domain or address
 * change is one edit. citexa.com belongs to someone else; getcitexa.com was
 * unregistered when this was written — register it before launch.
 */
export const BRAND = {
	name: "Citexa",
	tagline: "Soyez la marque que l’IA recommande.",
	description: "Mesurez et améliorez la visibilité de votre marque dans ChatGPT, Gemini, Google AI et les autres IA.",
	siteUrl: "https://www.getcitexa.com",
	appUrl: "https://app.getcitexa.com",
	demoUrl: "https://demo.getcitexa.com",
	supportEmail: "contact@getcitexa.com",
	/** The company that sells Citexa and signs the terms with customers. */
	legalEntity: "Optimium Nexus, LLC",
	color: "#4338ca",
	accent: "#f5b301",
} as const;
