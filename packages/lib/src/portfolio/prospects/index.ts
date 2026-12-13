export * from "./run";
export * from "./service";
export * from "./summary";

/** The worker queue that runs one audit; the web app sends `{ prospectId }`. */
export const PROSPECT_AUDIT_QUEUE = "prospect-audit";
