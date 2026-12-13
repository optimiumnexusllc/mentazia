/**
 * Walks what the browser loads from each route, the way the Start compiler leaves
 * server-function modules: handlers and validators gone, unused imports dropped.
 * A route that still reaches the database, the secrets or a Node built-in fails
 * in the browser (`Buffer is not defined`, `process is not defined`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const repoRoot = path.resolve(webRoot, "../..");

const FORBIDDEN_FILES = [
	/packages\/lib\/src\/db\/(db|db-connection)\.ts$/,
	/packages\/lib\/src\/secrets\//,
	/packages\/lib\/src\/secret-box\.ts$/,
];
const FORBIDDEN_PACKAGES = /^(node:|pg$|pg-boss$|pg-pool$|postgres$|drizzle-orm\/node-postgres|fs$|crypto$)/;

function workspacePackages(): Map<string, { dir: string; exports: Record<string, string> }> {
	const out = new Map<string, { dir: string; exports: Record<string, string> }>();
	for (const name of readdirSync(path.join(repoRoot, "packages"))) {
		const file = path.join(repoRoot, "packages", name, "package.json");
		if (!existsSync(file)) continue;
		const pkg = JSON.parse(readFileSync(file, "utf8"));
		const exports = typeof pkg.exports === "object" && pkg.exports ? pkg.exports : {};
		out.set(pkg.name, { dir: path.dirname(file), exports });
	}
	return out;
}

const packages = workspacePackages();

function withExtension(base: string): string | null {
	for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
		if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	}
	return null;
}

function resolveWorkspace(spec: string): string | null {
	const [scope, name, ...rest] = spec.split("/");
	const pkg = packages.get(`${scope}/${name}`);
	if (!pkg) return null;
	const sub = rest.length ? `./${rest.join("/")}` : ".";
	const target = pkg.exports[sub] ?? pkg.exports[`${sub.replace(/\/[^/]+$/, "")}/*`]?.replace("*", rest.at(-1) ?? "");
	if (typeof target === "string") return withExtension(path.join(pkg.dir, target));
	return withExtension(path.join(pkg.dir, "src", ...rest));
}

/** A file path, or `pkg:<name>` for an outside dependency. */
function resolve(spec: string, from: string): string | null {
	if (spec.startsWith("@/")) return withExtension(path.join(webRoot, "src", spec.slice(2)));
	if (spec.startsWith("@workspace/ui/")) return withExtension(path.join(repoRoot, "packages/ui/src", spec.slice(14)));
	if (spec.startsWith("@workspace/")) return resolveWorkspace(spec);
	if (spec.startsWith(".")) return withExtension(path.resolve(path.dirname(from), spec));
	return `pkg:${spec}`;
}

type Node = { type: string; start: number; end: number; [key: string]: unknown };

const TYPE_KEYS = new Set(["typeAnnotation", "typeArguments", "typeParameters", "returnType", "superTypeArguments"]);

function children(node: Node): Node[] {
	return Object.entries(node).flatMap(([key, value]) => {
		if (TYPE_KEYS.has(key)) return [];
		const list = Array.isArray(value) ? value : [value];
		return list.filter((item): item is Node => typeof item === "object" && item !== null && "type" in item);
	});
}

function identifiersIn(node: Node, out: Set<string>): Set<string> {
	if (node.type === "Identifier" || node.type === "JSXIdentifier") out.add(node.name as string);
	for (const child of children(node)) identifiersIn(child, out);
	return out;
}

/** The statement itself, or the declaration an `export` wraps. */
function unwrap(statement: Node): Node {
	return statement.type === "ExportNamedDeclaration" && statement.declaration
		? (statement.declaration as Node)
		: statement.type === "ExportDefaultDeclaration"
			? (statement.declaration as Node)
			: statement;
}

function declaredNames(statement: Node): string[] {
	const inner = unwrap(statement);
	if (inner.type === "VariableDeclaration") {
		return (inner.declarations as Node[]).flatMap((d) =>
			identifiersIn(d.id as Node, new Set())
				.values()
				.toArray(),
		);
	}
	const id = inner.id as Node | undefined;
	return (inner.type === "FunctionDeclaration" || inner.type === "ClassDeclaration") && id ? [id.name as string] : [];
}

function isTypeOnly(statement: Node): boolean {
	const inner = unwrap(statement);
	return (
		statement.exportKind === "type" ||
		inner.type === "TSInterfaceDeclaration" ||
		inner.type === "TSTypeAliasDeclaration" ||
		inner.declare === true
	);
}

/** What the client keeps of a server-function call chain: its middleware. */
function clientSideOfServerFn(node: Node, out: Set<string>) {
	const callee = node.callee as Node | undefined;
	if (node.type === "CallExpression" && callee?.type === "MemberExpression") {
		const property = callee.property as Node;
		if (property.name === "middleware") for (const arg of node.arguments as Node[]) identifiersIn(arg, out);
	}
	for (const child of children(node)) clientSideOfServerFn(child, out);
}

function isExported(statement: Node): boolean {
	return statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration";
}

/** A route's `server` handlers, which the compiler drops from the client build like a server function's body. */
function isServerHandlers(node: Node): boolean {
	const key = node.key as Node | undefined;
	return node.type === "Property" && key?.name === "server";
}

/** The identifiers the client copy of a statement still references. */
function clientIdentifiers(statement: Node, text: string): Set<string> {
	const out = new Set<string>();
	if (/createServerFn\s*\(/.test(text.slice(statement.start, statement.end))) {
		clientSideOfServerFn(statement, out);
		return out;
	}
	const visit = (node: Node) => {
		if (isServerHandlers(node)) return;
		if (node.type === "Identifier" || node.type === "JSXIdentifier") out.add(node.name as string);
		for (const child of children(node)) visit(child);
	};
	visit(statement);
	return out;
}

/**
 * Identifiers the client copy of a module still references. Only modules the Start
 * compiler rewrites (those defining server functions) go through dead-code elimination.
 */
function liveIdentifiers(body: Node[], text: string): Set<string> {
	const compiled = text.includes("createServerFn(");
	const byName = new Map<string, Node>();
	for (const statement of body) for (const name of declaredNames(statement)) byName.set(name, statement);
	const queue = body.filter(
		(statement) =>
			statement.type !== "ImportDeclaration" &&
			!isTypeOnly(statement) &&
			(!compiled || isExported(statement) || declaredNames(statement).length === 0),
	);
	const used = new Set<string>();
	const done = new Set<Node>();
	while (queue.length) {
		const statement = queue.pop() as Node;
		if (done.has(statement)) continue;
		done.add(statement);
		for (const name of clientIdentifiers(statement, text)) {
			used.add(name);
			const declaration = byName.get(name);
			if (declaration) queue.push(declaration);
		}
	}
	return used;
}

/** Value bindings of an import, or null for a side-effect import. */
function valueBindings(statement: Node): string[] | null {
	const specifiers = statement.specifiers as Node[];
	if (specifiers.length === 0) return statement.importKind === "type" ? [] : null;
	if (statement.importKind === "type") return [];
	return specifiers.filter((s) => s.importKind !== "type").map((s) => (s.local as Node).name as string);
}

function clientImports(file: string): string[] {
	const text = readFileSync(file, "utf8");
	const body = parseSync(file, text, { lang: file.endsWith(".tsx") ? "tsx" : "ts" }).program.body as unknown as Node[];
	const live = liveIdentifiers(body, text);
	const specs: string[] = [];
	for (const statement of body) {
		const source = statement.source as Node | null | undefined;
		if (!source) continue;
		if (statement.type !== "ImportDeclaration") {
			if (statement.exportKind !== "type") specs.push(source.value as string);
			continue;
		}
		const names = valueBindings(statement);
		if (names === null || names.some((name) => live.has(name))) specs.push(source.value as string);
	}
	return specs;
}

function forbidden(target: string): boolean {
	if (target.startsWith("pkg:")) return FORBIDDEN_PACKAGES.test(target.slice(4));
	return FORBIDDEN_FILES.some((pattern) => pattern.test(target));
}

/** The first chain from `entry` to a module the browser cannot load, if any. */
function serverChain(entry: string): string[] | null {
	const parent = new Map<string, string | null>([[entry, null]]);
	const queue = [entry];
	while (queue.length) {
		const file = queue.shift() as string;
		if (forbidden(file)) {
			const chain: string[] = [];
			for (let at: string | null | undefined = file; at; at = parent.get(at))
				chain.unshift(path.relative(repoRoot, at));
			return chain;
		}
		if (file.startsWith("pkg:")) continue;
		for (const spec of clientImports(file)) {
			const target = resolve(spec, file);
			if (!target || parent.has(target)) continue;
			parent.set(target, file);
			queue.push(target);
		}
	}
	return null;
}

function routeFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const full = path.join(dir, name);
		if (statSync(full).isDirectory()) return routeFiles(full);
		return /\.tsx?$/.test(name) && !name.endsWith(".gen.ts") ? [full] : [];
	});
}

const pageRoutes = routeFiles(path.join(webRoot, "src/routes")).filter((file) => !file.includes("/routes/api/"));

describe("browser bundle of each page", () => {
	it.each(pageRoutes.map((file) => [path.relative(webRoot, file), file]))(
		"%s loads no database, secret or Node module",
		(_name, file) => {
			expect(serverChain(file)?.join(" -> ") ?? null).toBeNull();
		},
	);
});
