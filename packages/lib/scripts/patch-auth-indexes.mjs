/**
 * Indexes the migrations created by hand on better-auth tables, which the CLI
 * cannot know about. Declared in the schema so `drizzle-kit generate` and
 * `push` keep them: the unique membership is what stops a user joining an
 * organization twice. Exits non-zero rather than emitting a schema without them.
 */
import { readFileSync, writeFileSync } from "node:fs";

const [path] = process.argv.slice(2);
if (!path) {
	console.error("usage: patch-auth-indexes.mjs <schema-file>");
	process.exit(1);
}

let source = readFileSync(path, "utf8");

function tableOf(name) {
	const table = source.match(new RegExp(`export const ${name} = pgTable\\([\\s\\S]*?^\\}?\\);$`, "m"));
	if (!table) {
		console.error(`[patch-auth-indexes] the ${name} table is not where this expected it`);
		process.exit(1);
	}
	return table;
}

function replaceTable(table, patched) {
	source = source.slice(0, table.index) + patched + source.slice(table.index + table[0].length);
}

const MEMBER_INDEX = 'uniqueIndex("member_organization_id_user_id_uidx").on(table.organizationId, table.userId)';
const member = tableOf("member");
if (!member[0].includes("member_organization_id_user_id_uidx")) {
	const list = /(\(table\) => \[\n)(\s*)/;
	if (!list.test(member[0])) {
		console.error("[patch-auth-indexes] the member indexes are not in the shape this expected");
		process.exit(1);
	}
	replaceTable(member, member[0].replace(list, `$1$2${MEMBER_INDEX},\n$2`));
}

const subscription = tableOf("subscription");
if (!subscription[0].includes("subscription_reference_id_idx")) {
	if (!/^export const subscription = pgTable\("subscription", \{/.test(subscription[0])) {
		console.error("[patch-auth-indexes] the subscription table is not in the shape this expected");
		process.exit(1);
	}
	const patched = subscription[0]
		.replace(/\n {2}(?=\w)/g, "\n    ")
		.replace('pgTable("subscription", {', 'pgTable(\n  "subscription",\n  {')
		.replace(/\n\}\);$/, '\n  },\n  (table) => [index("subscription_reference_id_idx").on(table.referenceId)],\n);');
	replaceTable(subscription, patched);
}

writeFileSync(path, source);
