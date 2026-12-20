import { createServerFn } from "@tanstack/react-start";
import { type LegalOperator, legalOperatorFromEnv } from "@/lib/legal-content";

/** The operator's own details for the legal pages (LEGAL_* variables), read on the server. */
export const getLegalOperatorFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<LegalOperator> => legalOperatorFromEnv(process.env),
);
