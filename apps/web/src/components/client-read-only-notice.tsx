import { IconEye } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";

export function ClientReadOnlyNotice() {
	return (
		<Alert>
			<IconEye />
			<AlertDescription>
				{tl(
					"Accès en lecture seule : vous consultez les résultats de cette marque. Pour lancer une analyse, rédiger un contenu ou changer un réglage, demandez à votre agence.",
					"Read-only access: you are viewing this brand’s results. To run an analysis, write content or change a setting, ask your agency.",
				)}
			</AlertDescription>
		</Alert>
	);
}
