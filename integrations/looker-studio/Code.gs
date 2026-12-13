/**
 * Mentazia community connector for Looker Studio. Reads the Mentazia API v1
 * with an organization API key (read scope): one row per brand, UTC day and
 * AI model, from GET /api/v1/brands/{brandId}/timeseries.
 *
 * A self-hosted or white-label instance sets the script property
 * MENTAZIA_API_URL (e.g. https://geo.agence.example) and adds it to
 * urlFetchWhitelist in appsscript.json.
 */

var DEFAULT_API_URL = "https://app.mentazia.com";
var KEY_PROPERTY = "dscc.key";
var ALL_BRANDS = "__all__";
var PAGE_LIMIT = 1000;
var BRANDS_PAGE_LIMIT = 100;
var MAX_PAGES = 200;

var cc = DataStudioApp.createCommunityConnector();

function apiUrl() {
	var configured = PropertiesService.getScriptProperties().getProperty("MENTAZIA_API_URL");
	return (configured || DEFAULT_API_URL).replace(/\/+$/, "");
}

function storedKey() {
	return PropertiesService.getUserProperties().getProperty(KEY_PROPERTY);
}

function isFrench(request) {
	return !request || !request.languageCode || String(request.languageCode).indexOf("fr") === 0;
}

function text(request, fr, en) {
	return isFrench(request) ? fr : en;
}

function userError(message) {
	cc.newUserError().setText(message).setDebugText(message).throwException();
}

/** One GET to the API; any status other than 200 is an error the user sees. */
function fetchJson(path, key) {
	var response = UrlFetchApp.fetch(apiUrl() + "/api/v1" + path, {
		method: "get",
		headers: { Authorization: "Bearer " + key, Accept: "application/json" },
		muteHttpExceptions: true,
	});
	var status = response.getResponseCode();
	var body = response.getContentText();
	if (status !== 200) {
		var message = "Mentazia API " + status;
		try {
			message += ": " + JSON.parse(body).message;
		} catch (e) {}
		throw new Error(message);
	}
	return JSON.parse(body);
}

// ── Authentication ─────────────────────────────────────────────────────────

function getAuthType() {
	return cc
		.newAuthTypeResponse()
		.setAuthType(cc.AuthType.KEY)
		.setHelpUrl("https://app.mentazia.com/app")
		.build();
}

function validKey(key) {
	if (!key) return false;
	try {
		fetchJson("/me", key);
		return true;
	} catch (e) {
		return false;
	}
}

function setCredentials(request) {
	var key = request && request.key ? String(request.key).trim() : "";
	if (!validKey(key)) return { errorCode: "INVALID_CREDENTIALS" };
	PropertiesService.getUserProperties().setProperty(KEY_PROPERTY, key);
	return { errorCode: "NONE" };
}

function isAuthValid() {
	return validKey(storedKey());
}

function resetAuth() {
	PropertiesService.getUserProperties().deleteProperty(KEY_PROPERTY);
}

function isAdminUser() {
	return false;
}

// ── Configuration ──────────────────────────────────────────────────────────

/** Every brand the key reaches, a page at a time. */
function listBrands(key) {
	var brands = [];
	for (var page = 1; page <= MAX_PAGES; page++) {
		var body = fetchJson("/brands?page=" + page + "&limit=" + BRANDS_PAGE_LIMIT, key);
		brands = brands.concat(body.data || []);
		if (!body.pagination || page >= body.pagination.totalPages) break;
	}
	return brands;
}

function getConfig(request) {
	var config = cc.getConfig();
	var brands = [];
	try {
		brands = listBrands(storedKey());
	} catch (e) {
		userError(text(request, "Impossible de lire vos marques : ", "Could not read your brands: ") + e.message);
	}
	config
		.newInfo()
		.setId("intro")
		.setText(
			text(
				request,
				"Une ligne par marque, jour (UTC) et modèle IA. La visibilité, la part de voix et le sentiment sont des ratios de 0 à 1.",
				"One row per brand, UTC day and AI model. Visibility, share of voice and sentiment are ratios from 0 to 1.",
			),
		);
	var brandSelect = config
		.newSelectSingle()
		.setId("brandId")
		.setName(text(request, "Marque", "Brand"))
		.setAllowOverride(true)
		.addOption(config.newOptionBuilder().setLabel(text(request, "Toutes les marques", "All Brands")).setValue(ALL_BRANDS));
	brands.forEach(function (brand) {
		brandSelect.addOption(config.newOptionBuilder().setLabel(brand.name).setValue(brand.id));
	});
	config
		.newSelectSingle()
		.setId("split")
		.setName(text(request, "Détail", "Detail"))
		.addOption(config.newOptionBuilder().setLabel(text(request, "Par modèle IA", "Per AI Model")).setValue("model"))
		.addOption(config.newOptionBuilder().setLabel(text(request, "Tous modèles confondus", "All Models Together")).setValue("none"));
	config.setDateRangeRequired(true);
	return config.build();
}

// ── Schema ─────────────────────────────────────────────────────────────────

/**
 * Each field: how Looker Studio sees it, and where its value comes from in a
 * row of the API's `data` (or in the brand). The static test in the web app
 * checks every `source` against the API's response schema.
 */
var FIELDS = [
	{ id: "brand_id", source: "brand.id", kind: "dimension", type: "TEXT", fr: "ID de la marque", en: "Brand ID" },
	{ id: "brand_name", source: "brand.name", kind: "dimension", type: "TEXT", fr: "Marque", en: "Brand" },
	{ id: "date", source: "date", kind: "dimension", type: "YEAR_MONTH_DAY", fr: "Date", en: "Date" },
	{ id: "model", source: "model", kind: "dimension", type: "TEXT", fr: "Modèle IA", en: "AI Model" },
	{ id: "answers", source: "answers", kind: "metric", type: "NUMBER", aggregation: "SUM", fr: "Réponses", en: "Answers" },
	{ id: "mentions", source: "mentions", kind: "metric", type: "NUMBER", aggregation: "SUM", fr: "Mentions", en: "Mentions" },
	{ id: "visibility", source: "visibility", kind: "metric", type: "PERCENT", aggregation: "AVG", fr: "Visibilité", en: "Visibility" },
	{ id: "share_of_voice", source: "shareOfVoice", kind: "metric", type: "PERCENT", aggregation: "AVG", fr: "Part de voix", en: "Share of Voice" },
	{ id: "sentiment", source: "sentiment", kind: "metric", type: "NUMBER", aggregation: "AVG", fr: "Sentiment (0 à 1)", en: "Sentiment (0 to 1)" },
	{ id: "citations", source: "citations", kind: "metric", type: "NUMBER", aggregation: "SUM", fr: "Citations", en: "Citations" },
];

function buildFields(request) {
	var fields = cc.getFields();
	var types = cc.FieldType;
	var aggregations = cc.AggregationType;
	FIELDS.forEach(function (field) {
		var built = (field.kind === "dimension" ? fields.newDimension() : fields.newMetric())
			.setId(field.id)
			.setName(text(request, field.fr, field.en))
			.setType(types[field.type]);
		if (field.aggregation) built.setAggregation(aggregations[field.aggregation]);
	});
	fields.setDefaultDimension("date");
	fields.setDefaultMetric("mentions");
	return fields;
}

function getSchema(request) {
	return { schema: buildFields(request).build() };
}

// ── Data ───────────────────────────────────────────────────────────────────

function fieldById(id) {
	for (var i = 0; i < FIELDS.length; i++) {
		if (FIELDS[i].id === id) return FIELDS[i];
	}
	return null;
}

/** YEAR_MONTH_DAY values are YYYYMMDD; ratios stay 0..1 and an empty day is null. */
function valueOf(field, brand, point) {
	if (field.source === "brand.id") return brand.id;
	if (field.source === "brand.name") return brand.name;
	var value = point[field.source];
	if (field.type === "YEAR_MONTH_DAY") return String(value).replace(/-/g, "");
	return value === undefined ? null : value;
}

/** The day after a YYYY-MM-DD, at midnight UTC: the API's window is half-open. */
function dayAfter(day) {
	var date = new Date(day + "T00:00:00Z");
	date.setUTCDate(date.getUTCDate() + 1);
	return date.toISOString();
}

function seriesFor(brand, request, key) {
	var params = request.configParams || {};
	var split = params.split === "none" ? "none" : "model";
	var start = request.dateRange.startDate + "T00:00:00Z";
	var end = dayAfter(request.dateRange.endDate);
	var points = [];
	for (var page = 1; page <= MAX_PAGES; page++) {
		var body = fetchJson(
			"/brands/" +
				encodeURIComponent(brand.id) +
				"/timeseries?start=" +
				encodeURIComponent(start) +
				"&end=" +
				encodeURIComponent(end) +
				"&split=" +
				split +
				"&page=" +
				page +
				"&limit=" +
				PAGE_LIMIT,
			key,
		);
		points = points.concat(body.data || []);
		if (!body.pagination || page >= body.pagination.totalPages) break;
	}
	return points;
}

function selectedBrands(request, key) {
	var chosen = (request.configParams && request.configParams.brandId) || ALL_BRANDS;
	var brands = listBrands(key);
	if (chosen === ALL_BRANDS) return brands;
	var match = brands.filter(function (brand) {
		return brand.id === chosen;
	});
	if (match.length === 0) userError(text(request, "Marque introuvable pour cette clé.", "Brand not found for this key."));
	return match;
}

/**
 * Looker Studio reads each row's values in the order of the returned schema,
 * and forIds keeps the fields' declared order, not the request's: the rows are
 * built from the schema's own order.
 */
function getData(request) {
	var key = storedKey();
	var ids = request.fields.map(function (field) {
		if (!fieldById(field.name)) userError("Unknown field: " + field.name);
		return field.name;
	});
	var requestedFields = buildFields(request).forIds(ids);
	var requested = requestedFields.asArray().map(function (field) {
		return fieldById(field.getId());
	});
	var rows = [];
	try {
		selectedBrands(request, key).forEach(function (brand) {
			seriesFor(brand, request, key).forEach(function (point) {
				rows.push({
					values: requested.map(function (field) {
						return valueOf(field, brand, point);
					}),
				});
			});
		});
	} catch (e) {
		userError(text(request, "Lecture des données Mentazia impossible : ", "Could not read Mentazia data: ") + e.message);
	}
	return { schema: requestedFields.build(), rows: rows };
}
