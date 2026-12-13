/**
 * Country lists for providers that publish them in their docs rather than over an
 * endpoint. Refresh them from the sources named on each when a provider changes coverage.
 */

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));

/** github.com/brightdata/answer-engines-country-codes, per scraper (read December 2026). */
export const BRIGHTDATA_COUNTRIES: Record<"chatgpt" | "gemini" | "google-ai-mode", ReadonlySet<string>> = {
	chatgpt: words(
		"AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BM BN BO BQ BR BS BT BW BZ " +
			"CA CD CF CG CH CI CK CL CM CO CR CV CW CY DE DJ DK DM DO DZ EC EE EG ES ET FI FJ FK FM FO FR GA GB " +
			"GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HN HR HT HU ID IE IL IM IN IS IT JE JM JO JP KE KG " +
			"KH KM KN KR KW KY KZ LA LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MP MQ MR MT MU " +
			"MV MW MX MY MZ NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PT PW QA RE RO RS RW SA SB SC " +
			"SE SG SI SK SL SM SN SO SR SS ST SV SX SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ " +
			"VA VC VG VI VN VU WF WS XK YE YT ZA ZM ZW",
	),
	gemini: words(
		"AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW " +
			"BZ CA CD CF CG CH CI CK CL CM CO CR CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ES ET FI FJ FK FM FO FR " +
			"GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IS IT JE JM " +
			"JO JP KE KG KH KI KM KN KR KW KY KZ LA LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN " +
			"MO MP MQ MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PM PR PT PW " +
			"PY QA RE RO RS RW SA SB SC SE SG SH SI SK SL SM SN SO SR SS ST SV SX SZ TC TD TG TH TJ TL TM TN TO " +
			"TR TT TV TW TZ UA UG US UY UZ VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW",
	),
	"google-ai-mode": words(
		"AD AE AF AG AI AL AM AN AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT " +
			"BV BW BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES " +
			"ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID " +
			"IE IL IM IN IO IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LI LK LR LS LT LU LV LY MA MC MD " +
			"ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM " +
			"PA PE PG PH PK PL PM PN PT PW PY QA RE RO RS RW SA SB SC SE SG SH SI SJ SK SL SM SN SO SR SS ST SV " +
			"SX SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS " +
			"XK YE YT ZA ZM ZW",
	),
};

/**
 * Oxylabs takes country names, spelled its own way where they differ from the app's
 * English names (developers.oxylabs.io, "List of supported geo_location values", read
 * December 2026). Null: not on the list.
 */
export const OXYLABS_COUNTRY_NAMES: Record<string, string | null> = {
	BO: "Bolivia Plurinational State of",
	BQ: "Bonaire Sint Eustatius and Saba",
	BN: "Brunei Darussalam",
	BS: "Bahamas",
	CD: "Congo the Democratic Republic of the",
	CG: "Congo",
	CI: "Côte dIvoire",
	FM: "Micronesia Federated States of",
	GM: "Gambia",
	KR: "Korea",
	LA: "Lao Peoples Democratic Republic",
	MD: "Moldova Republic of",
	MF: "Saint Martin French part",
	MK: "Republic of North Macedonia",
	PS: "Palestine State of",
	SH: "Saint Helena Ascension and Tristan da Cunha",
	ST: "Sao Tome and Principe",
	SX: "Sint Maarten Dutch part",
	SY: "Syrian Arab Republic",
	TR: "Turkey",
	TW: "Taiwan Province of China",
	TZ: "Tanzania United Republic of",
	VA: "Holy See",
	VE: "Venezuela Bolivarian Republic of",
	VG: "Virgin Islands British",
	VI: "Virgin Islands U.S.",
	XK: null,
};

/** Oxylabs documents AI Mode as unavailable in these countries. */
export const OXYLABS_AI_MODE_UNAVAILABLE: ReadonlySet<string> = new Set(["FR", "TR", "CN", "IR", "KP", "SY", "CU"]);
