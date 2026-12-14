/**
 * Creates the platform administrator account (or promotes an existing one) and hands over access
 * through a one-time password reset link, so that no password is ever chosen, shown or stored by the
 * installer: the account gets a random password nobody knows, and the owner sets their own through
 * Better Auth's reset flow (link valid one hour, single use).
 *
 *   pnpm -C packages/deployment exec tsx scripts/create-admin.ts --email owner@example.com [--name "Nom"] [--delivery email|link]
 *
 * --delivery email (default) sends the link with Resend; --delivery link prints it on stdout as
 * `RESET_URL=…` for deploy/mentazia.sh, which shows it on the terminal only. When the e-mail cannot be
 * sent the link is printed instead, with `EMAIL_FAILED=1`.
 *
 * An existing account is promoted only once its address is verified: anyone can sign up with the
 * owner's address and a password of their own, and promoting that account would hand them the
 * administration. Such an account is left untouched (`ACCOUNT=unverified`, exit code 3).
 * Exit codes: 0 done, 1 error, 2 bad usage, 3 existing account not verified.
 */

import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { createAuth } from "@workspace/lib/auth/server";
import { pool } from "@workspace/lib/db/db";
import { getCloudAuthOptions } from "../src/auth-hooks/cloud";
import { sendEmail } from "../src/email";
import { passwordResetEmail } from "../src/email-templates";

// One address with a dotted domain: matches "owner@example.com", rejects "owner@localhost" and "a b@x.io".
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Trailing slashes of APP_URL: "https://app.example.com/" becomes "https://app.example.com".
const TRAILING_SLASH = /\/$/;
const EXIT_USAGE = 2;
const EXIT_UNVERIFIED = 3;
const RANDOM_PASSWORD_BYTES = 32;

function usage(message: string): never {
	console.error(message);
	process.exit(EXIT_USAGE);
}

function unknowablePassword(): string {
	return randomBytes(RANDOM_PASSWORD_BYTES).toString("base64url");
}

interface Options {
	email: string;
	name?: string;
	delivery: "email" | "link";
	appUrl: string;
}

function readOptions(): Options {
	const { values } = parseArgs({
		options: {
			email: { type: "string" },
			name: { type: "string" },
			delivery: { type: "string", default: "email" },
		},
	});
	const email = values.email?.trim().toLowerCase();
	if (!email || !EMAIL.test(email)) usage("--email adresse@exemple.com est obligatoire");
	if (values.delivery !== "email" && values.delivery !== "link") usage("--delivery vaut email ou link");
	if (process.env.DEPLOYMENT_MODE !== "cloud") usage("Ce script sert au mode cloud (DEPLOYMENT_MODE=cloud).");
	const appUrl = process.env.APP_URL?.replace(TRAILING_SLASH, "");
	if (!appUrl) usage("APP_URL manquant");
	return { email, name: values.name?.trim() || undefined, delivery: values.delivery, appUrl };
}

type Auth = ReturnType<typeof createAuth>;

class UnverifiedAccountError extends Error {}

async function ensureAdmin(auth: Auth, options: Options): Promise<void> {
	const ctx = await auth.$context;
	const existing = await ctx.internalAdapter.findUserByEmail(options.email);
	if (!existing) {
		await auth.api.createUser({
			body: {
				email: options.email,
				name: options.name ?? options.email.split("@")[0] ?? "Admin",
				password: unknowablePassword(),
				role: "admin",
				data: { emailVerified: true },
			},
		});
		console.log("ACCOUNT=created");
		return;
	}
	if (!existing.user.emailVerified) {
		throw new UnverifiedAccountError(
			`Le compte ${options.email} existe mais son adresse n'a jamais été confirmée : il a pu être ouvert par quelqu'un d'autre, il n'a pas été rendu administrateur.`,
		);
	}
	await ctx.internalAdapter.updateUser(existing.user.id, { role: "admin" });
	console.log("ACCOUNT=existing");
	// An account opened with Google only gets a password login too, reachable through the reset link.
	if (!existing.accounts.some((account) => account.providerId === "credential")) {
		await ctx.internalAdapter.linkAccount({
			providerId: "credential",
			accountId: existing.user.id,
			userId: existing.user.id,
			password: await ctx.password.hash(unknowablePassword()),
		});
	}
}

async function deliver(options: Options, resetUrl: string): Promise<void> {
	if (options.delivery === "email") {
		try {
			await sendEmail(options.email, passwordResetEmail({ url: resetUrl }));
			console.log("DELIVERY=email");
			return;
		} catch (error) {
			console.error(`E-mail non envoyé : ${error instanceof Error ? error.message : String(error)}`);
			console.log("EMAIL_FAILED=1");
		}
	}
	console.log("DELIVERY=link");
	console.log(`RESET_URL=${resetUrl}`);
}

async function main(): Promise<number> {
	const options = readOptions();
	let resetUrl: string | undefined;
	const base = getCloudAuthOptions();
	const auth = createAuth({
		...base,
		// Server-side calls carry no request; the captcha only guards public endpoints.
		extraPlugins: (base.extraPlugins ?? []).filter((plugin) => plugin.id !== "captcha"),
		sendResetPassword: async ({ url }) => {
			resetUrl = url;
		},
	});
	await ensureAdmin(auth, options);
	await auth.api.requestPasswordReset({
		body: { email: options.email, redirectTo: `${options.appUrl}/auth/reset-password` },
	});
	if (!resetUrl) throw new Error("Better Auth did not produce a reset link");
	await deliver(options, resetUrl);
	return 0;
}

main()
	.then(async (code) => {
		await pool.end().catch(() => undefined);
		process.exit(code);
	})
	.catch(async (error) => {
		console.error(error instanceof Error ? error.message : String(error));
		if (error instanceof UnverifiedAccountError) console.log("ACCOUNT=unverified");
		await pool.end().catch(() => undefined);
		process.exit(error instanceof UnverifiedAccountError ? EXIT_UNVERIFIED : 1);
	});
