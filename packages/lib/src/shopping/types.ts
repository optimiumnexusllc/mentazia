export type ProductSource = "structured" | "text";
export type ProductOwner = "brand" | "competitor" | "other";

export interface ExtractedProduct {
	name: string;
	/** The product's maker, when the provider names it. */
	productBrand: string | null;
	price: number | null;
	currency: string | null;
	priceText: string | null;
	merchant: string | null;
	url: string | null;
	rating: number | null;
	/** 1 for the first product the answer shows. */
	position: number;
	source: ProductSource;
	/** 1 for provider data; lower for products read from the answer's text. */
	confidence: number;
}

export interface AttributedProduct extends ExtractedProduct {
	owner: ProductOwner;
	competitorName: string | null;
}
