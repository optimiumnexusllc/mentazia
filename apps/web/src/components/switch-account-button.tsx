import { tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Button } from "@workspace/ui/components/button";
import { useState } from "react";
import { resetCrispSession } from "@/lib/crisp";
import { resetPostHog } from "@/lib/posthog";

interface SwitchAccountDeps {
	signOut: () => Promise<{ error?: unknown } | undefined | null>;
	go: (href: string) => void;
}

const browserDeps: SwitchAccountDeps = {
	signOut: () => authClient.signOut(),
	go: (href) => {
		window.location.href = href;
	},
};

/**
 * Ends the session before sending the visitor to sign in: the login page sends a
 * signed-in visitor straight back, so a mere redirect would keep the wrong account.
 * Returns false when the session could not be ended.
 */
export async function switchAccount(returnTo: string, deps: SwitchAccountDeps = browserDeps): Promise<boolean> {
	const result = await deps.signOut().catch((error: unknown) => ({ error }));
	if (result?.error) return false;
	resetPostHog();
	resetCrispSession();
	deps.go(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
	return true;
}

export function SwitchAccountButton({ returnTo }: { returnTo: string }) {
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);

	async function handleClick() {
		setPending(true);
		setFailed(false);
		if (!(await switchAccount(returnTo))) {
			setFailed(true);
			setPending(false);
		}
	}

	return (
		<div className="space-y-2">
			<Button variant="outline" className="w-full" onClick={handleClick} disabled={pending}>
				{pending ? tl("Déconnexion…", "Signing Out…") : tl("Changer de compte", "Switch Account")}
			</Button>
			{failed && (
				<p role="alert" className="text-sm text-destructive text-center">
					{tl("La déconnexion a échoué. Veuillez réessayer.", "Signing out failed. Please try again.")}
				</p>
			)}
		</div>
	);
}
