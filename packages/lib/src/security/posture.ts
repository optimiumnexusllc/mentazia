/**
 * Settings an operator should not ship to production as they are. Read by the
 * admin security page and by the `check` command of scripts/security.ts, so a
 * go-live script can refuse to continue on a blocking finding.
 */

import { secretKeyring } from "../auth/secrets";
import { adminTwoFactorRequired } from "./admin-mfa";

type Env = Record<string, string | undefined>;

export type PostureLevel = "blocking" | "warning" | "info";

export interface PostureFinding {
	id: string;
	level: PostureLevel;
	fr: string;
	en: string;
}

const MIN_SECRET_LENGTH = 32;
const MIN_ADMIN_KEY_LENGTH = 32;
const READ_ONLY_PREFIX = "read:";

function turnstileFinding(env: Env): PostureFinding | null {
	if (env.DEPLOYMENT_MODE !== "cloud") return null;
	if (env.TURNSTILE_SECRET_KEY?.trim() && env.VITE_TURNSTILE_SITE_KEY?.trim()) return null;
	const open = (env.CLOUD_SIGNUP_ALLOWLIST ?? "").split(",").some((entry) => entry.trim() === "*");
	return {
		id: "turnstile-missing",
		level: open ? "blocking" : "warning",
		fr: "Turnstile n’est pas configuré (TURNSTILE_SECRET_KEY et VITE_TURNSTILE_SITE_KEY) : inscription, connexion et réinitialisation du mot de passe n’ont aucune protection contre les robots.",
		en: "Turnstile is not configured (TURNSTILE_SECRET_KEY and VITE_TURNSTILE_SITE_KEY): sign-up, sign-in and password reset have no bot protection.",
	};
}

function adminKeyFindings(env: Env): PostureFinding[] {
	const entries = (env.ADMIN_API_KEYS ?? "")
		.split(",")
		.map((entry) => {
			const trimmed = entry.trim();
			return trimmed.startsWith(READ_ONLY_PREFIX) ? trimmed.slice(READ_ONLY_PREFIX.length) : trimmed;
		})
		.filter(Boolean);
	if (entries.length === 0) return [];
	const findings: PostureFinding[] = [
		{
			id: "admin-api-keys-set",
			level: "warning",
			fr: "ADMIN_API_KEYS est défini : ces clés atteignent tous les clients. Retirez-les en production si rien ne s’en sert (préférez des clés d’organisation) ; chaque usage est inscrit au journal de sécurité.",
			en: "ADMIN_API_KEYS is set: these keys reach every customer. Remove them in production unless something needs them (prefer organization keys); every use is written to the security log.",
		},
	];
	if (entries.some((entry) => entry.length < MIN_ADMIN_KEY_LENGTH)) {
		findings.push({
			id: "admin-api-key-short",
			level: "blocking",
			fr: `Une entrée d’ADMIN_API_KEYS fait moins de ${MIN_ADMIN_KEY_LENGTH} caractères : elle est ignorée. Générez-la avec « openssl rand -base64 32 ».`,
			en: `An ADMIN_API_KEYS entry is shorter than ${MIN_ADMIN_KEY_LENGTH} characters and is ignored. Generate it with "openssl rand -base64 32".`,
		});
	}
	return findings;
}

function secretFindings(env: Env): PostureFinding[] {
	const { current, previous } = secretKeyring(env);
	const findings: PostureFinding[] = [];
	if (current.length < MIN_SECRET_LENGTH) {
		findings.push({
			id: "secret-short",
			level: "blocking",
			fr: `BETTER_AUTH_SECRET fait moins de ${MIN_SECRET_LENGTH} caractères.`,
			en: `BETTER_AUTH_SECRET is shorter than ${MIN_SECRET_LENGTH} characters.`,
		});
	}
	if (previous.length > 0) {
		findings.push({
			id: "secret-rotation-pending",
			level: "info",
			fr: "BETTER_AUTH_SECRET_PREVIOUS est défini : une rotation est en cours. Lancez le rechiffrement (« reseal »), puis retirez l’ancien secret.",
			en: "BETTER_AUTH_SECRET_PREVIOUS is set: a rotation is under way. Run the re-encryption (reseal), then remove the old secret.",
		});
	}
	return findings;
}

function twoFactorFinding(env: Env): PostureFinding | null {
	if (adminTwoFactorRequired(env) || env.DEPLOYMENT_MODE === "whitelabel") return null;
	return {
		id: "admin-two-factor-off",
		level: "warning",
		fr: "ADMIN_TWO_FACTOR=off : les administrateurs de l’instance se connectent sans second facteur.",
		en: "ADMIN_TWO_FACTOR=off: instance admins sign in without a second factor.",
	};
}

export function securityPosture(env: Env = process.env): PostureFinding[] {
	return [turnstileFinding(env), ...adminKeyFindings(env), ...secretFindings(env), twoFactorFinding(env)].filter(
		(finding): finding is PostureFinding => finding !== null,
	);
}
