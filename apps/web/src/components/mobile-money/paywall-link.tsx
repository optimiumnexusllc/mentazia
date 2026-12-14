import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { hasMobileMoneyFn } from "@/server/mobile-money-fn";

/** On the plan picker: the way to pay without a card, shown only once a provider takes payments. */
export function MobileMoneyPaywallLink({ organizationId, disabled }: { organizationId: string; disabled: boolean }) {
	const { data: available } = useQuery({ queryKey: ["mobile-money-available"], queryFn: () => hasMobileMoneyFn() });
	if (!available) return null;
	return (
		<div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-5">
			<div className="space-y-1">
				<p className="font-semibold">{tl("Payer par mobile money", "Pay with Mobile Money")}</p>
				<p className="text-sm text-muted-foreground">
					{tl(
						"Orange Money, Wave, MTN MoMo ou Moov selon votre pays : payez 1, 3, 6 ou 12 mois d’avance en francs CFA, sans carte.",
						"Orange Money, Wave, MTN MoMo or Moov depending on your country: pay 1, 3, 6 or 12 months in advance in CFA francs, no card needed.",
					)}
				</p>
			</div>
			<Link
				to="/mobile-money"
				search={{ org: organizationId }}
				aria-disabled={disabled}
				className={cn(buttonVariants({ variant: "outline" }), disabled && "pointer-events-none opacity-50")}
			>
				{tl("Payer par mobile money", "Pay with Mobile Money")}
			</Link>
		</div>
	);
}
