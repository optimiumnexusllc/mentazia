import { inArray, like, or, type SQL, sql } from "drizzle-orm";
import { citations, prompts } from "../db/schema";
import { bareHost } from "../search-engines/ranks";

/**
 * A brand's citations through its prompts: citations has no index on brand_id,
 * but (prompt_id, created_at) serves this with the period's bound.
 */
export function citationsOfBrand(brandId: string): SQL {
	return sql`${citations.promptId} = any(array(select ${prompts.id} from ${prompts} where ${prompts.brandId} = ${brandId}))`;
}

// LIKE's wildcards and escape: matches "_" in "my_shop.com" and "%"; leaves "shop.com" untouched.
// https://regex101.com/?regex=%5B%5C%5C%25_%5D&flags=g
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** SQL twin of `onDomain`: the host, without "www.", is one of `domains` or a subdomain of one. */
export function hostOnDomains(host: SQL | typeof citations.domain, domains: readonly string[]): SQL {
	const targets = [...new Set(domains.map(bareHost).filter((domain) => domain !== ""))];
	if (targets.length === 0) return sql`false`;
	const bare = sql`regexp_replace(lower(${host}), '^www\\.', '')`;
	return or(inArray(bare, targets), ...targets.map((target) => like(bare, `%.${escapeLike(target)}`))) as SQL;
}
