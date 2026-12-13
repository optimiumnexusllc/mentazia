/**
 * The Looker Studio connector is Apps Script, run by Google: here it is parsed
 * and run in a sandbox with stand-ins for DataStudioApp, UrlFetchApp and
 * PropertiesService, against replies shaped by the API's own response schema.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { brandTimeseriesSchema, timeseriesPointSchema } from "../schemas/timeseries";

const DIR = resolve(__dirname, "../../../../../../integrations/looker-studio");
const SOURCE = readFileSync(resolve(DIR, "Code.gs"), "utf8");
const MANIFEST = JSON.parse(readFileSync(resolve(DIR, "appsscript.json"), "utf8"));

type Field = Record<string, unknown>;

function fieldsBuilder(list: Field[] = []) {
	const builder = {
		newDimension: () => chain(list, { concept: "DIMENSION" }),
		newMetric: () => chain(list, { concept: "METRIC" }),
		setDefaultDimension: () => builder,
		setDefaultMetric: () => builder,
		// Like Apps Script's Fields.forIds: a filter, so the declared order wins over the order asked for.
		forIds: (ids: string[]) => fieldsBuilder(list.filter((field) => ids.includes(field.id as string))),
		asArray: () => list.map((field) => ({ getId: () => field.id })),
		build: () => list,
	};
	return builder;
}

function chain(list: Field[], field: Field) {
	list.push(field);
	const setter = (key: string) => (value: unknown) => {
		field[key] = value;
		return api;
	};
	const api = {
		setId: setter("id"),
		setName: setter("name"),
		setType: setter("type"),
		setAggregation: setter("aggregation"),
	};
	return api;
}

class UserError extends Error {}

function configBuilder() {
	const items: Field[] = [];
	const select = (item: Field) => {
		items.push(item);
		const api = {
			setId: (id: string) => Object.assign(item, { id }) && api,
			setName: (name: string) => Object.assign(item, { name }) && api,
			setText: (text: string) => Object.assign(item, { text }) && api,
			setAllowOverride: () => api,
			addOption: (option: Field) => {
				(item.options as Field[]).push(option);
				return api;
			},
		};
		return api;
	};
	const config = {
		dateRangeRequired: false,
		newInfo: () => select({ kind: "info", options: [] }),
		newSelectSingle: () => select({ kind: "select", options: [] }),
		newOptionBuilder: () => {
			const option: Field = {};
			const api = {
				setLabel: (label: string) => Object.assign(option, { label }) && api,
				setValue: (value: string) => Object.assign(option, { value }) && option,
			};
			return api;
		},
		setDateRangeRequired: (value: boolean) => {
			config.dateRangeRequired = value;
		},
		build: () => ({ items, dateRangeRequired: config.dateRangeRequired }),
	};
	return config;
}

interface Reply {
	status: number;
	body: unknown;
}

function sandbox(route: (url: string) => Reply) {
	const calls: { url: string; headers: Record<string, string> }[] = [];
	const userProps = new Map<string, string>([["dscc.key", "elmo_test_key"]]);
	const cc = {
		AuthType: { KEY: "KEY" },
		FieldType: new Proxy({}, { get: (_, key) => key }),
		AggregationType: new Proxy({}, { get: (_, key) => key }),
		newAuthTypeResponse: () => {
			const response: Field = {};
			const api = {
				setAuthType: (type: string) => Object.assign(response, { type }) && api,
				setHelpUrl: (url: string) => Object.assign(response, { helpUrl: url }) && api,
				build: () => response,
			};
			return api;
		},
		newUserError: () => {
			let message = "";
			const api = {
				setText: (text: string) => {
					message = text;
					return api;
				},
				setDebugText: () => api,
				throwException: () => {
					throw new UserError(message);
				},
			};
			return api;
		},
		getFields: () => fieldsBuilder(),
		getConfig: () => configBuilder(),
	};
	const context: Record<string, unknown> = {
		DataStudioApp: { createCommunityConnector: () => cc },
		UrlFetchApp: {
			fetch: (url: string, options: { headers: Record<string, string> }) => {
				calls.push({ url, headers: options.headers });
				const reply = route(url);
				return { getResponseCode: () => reply.status, getContentText: () => JSON.stringify(reply.body) };
			},
		},
		PropertiesService: {
			getUserProperties: () => ({
				getProperty: (key: string) => userProps.get(key) ?? null,
				setProperty: (key: string, value: string) => userProps.set(key, value),
				deleteProperty: (key: string) => userProps.delete(key),
			}),
			getScriptProperties: () => ({ getProperty: () => null }),
		},
	};
	runInNewContext(SOURCE, context);
	return { context, calls, userProps };
}

const BRANDS = {
	data: [
		{ id: "acme", name: "Acme" },
		{ id: "beta", name: "Beta" },
	],
	pagination: { page: 1, limit: 100, total: 2, totalPages: 1 },
};

function seriesPage(brandId: string, page: number, totalPages: number) {
	return brandTimeseriesSchema.parse({
		brandId,
		range: { start: "2026-12-01T00:00:00.000Z", end: "2026-12-03T00:00:00.000Z" },
		data: [
			{
				date: `2026-12-0${page}`,
				model: "chatgpt",
				answers: 8,
				mentions: 2,
				visibility: 0.25,
				shareOfVoice: 0.5,
				sentiment: null,
				citations: 11,
			},
		],
		pagination: { page, limit: 1000, total: totalPages, totalPages },
	});
}

function api(url: string): Reply {
	const { pathname, searchParams } = new URL(url);
	if (pathname === "/api/v1/me") return { status: 200, body: { kind: "organization" } };
	if (pathname === "/api/v1/brands") return { status: 200, body: BRANDS };
	const match = /^\/api\/v1\/brands\/([^/]+)\/timeseries$/.exec(pathname);
	if (match) return { status: 200, body: seriesPage(match[1], Number(searchParams.get("page")), 2) };
	return { status: 404, body: { message: "Not found" } };
}

describe("Looker Studio connector", () => {
	it("declares key authentication and may only call the Mentazia API", () => {
		expect(MANIFEST.dataStudio.authType).toEqual(["KEY"]);
		expect(MANIFEST.urlFetchWhitelist).toContain("https://app.mentazia.com/");
		const { context } = sandbox(api);
		expect((context.getAuthType as () => Field)()).toMatchObject({ type: "KEY" });
	});

	it("maps every field to a value the timeseries endpoint returns, and exposes every value", () => {
		const { context } = sandbox(api);
		const fields = runInNewContext("FIELDS", context) as { id: string; source: string }[];
		const apiKeys = Object.keys(timeseriesPointSchema.shape);
		const sources = fields.map((field) => field.source).filter((source) => !source.startsWith("brand."));
		expect(sources.filter((source) => !apiKeys.includes(source))).toEqual([]);
		expect(apiKeys.filter((key) => !sources.includes(key))).toEqual([]);
		const schema = (context.getSchema as (r: unknown) => { schema: Field[] })({}).schema;
		expect(schema.map((field) => field.id)).toEqual(fields.map((field) => field.id));
	});

	it("reads each page of each brand with the key and lines each row's values up with the schema", () => {
		const { context, calls } = sandbox(api);
		const result = (context.getData as (r: unknown) => { schema: Field[]; rows: { values: unknown[] }[] })({
			configParams: { brandId: "__all__", split: "model" },
			dateRange: { startDate: "2026-12-01", endDate: "2026-12-02" },
			fields: [{ name: "date" }, { name: "brand_name" }, { name: "visibility" }, { name: "sentiment" }],
		});
		const ids = result.schema.map((field) => field.id as string);
		expect([...ids].sort()).toEqual(["brand_name", "date", "sentiment", "visibility"]);
		const named = result.rows.map((row) => Object.fromEntries(ids.map((id, i) => [id, row.values[i]])));
		expect(named).toEqual([
			{ date: "20261201", brand_name: "Acme", visibility: 0.25, sentiment: null },
			{ date: "20261202", brand_name: "Acme", visibility: 0.25, sentiment: null },
			{ date: "20261201", brand_name: "Beta", visibility: 0.25, sentiment: null },
			{ date: "20261202", brand_name: "Beta", visibility: 0.25, sentiment: null },
		]);
		const series = calls.filter((call) => call.url.includes("/timeseries"));
		expect(series).toHaveLength(4);
		const first = new URL(series[0].url);
		expect(first.searchParams.get("start")).toBe("2026-12-01T00:00:00Z");
		expect(first.searchParams.get("end")).toBe("2026-12-03T00:00:00.000Z");
		expect(calls.every((call) => call.headers.Authorization === "Bearer elmo_test_key")).toBe(true);
	});

	it("refuses a key the API rejects and keeps the one it accepts", () => {
		const { context, userProps } = sandbox(api);
		const setCredentials = context.setCredentials as (r: { key: string }) => { errorCode: string };
		const rejecting = sandbox(() => ({ status: 401, body: { message: "Invalid API key" } }));
		expect((rejecting.context.setCredentials as typeof setCredentials)({ key: "nope" }).errorCode).toBe(
			"INVALID_CREDENTIALS",
		);
		expect(setCredentials({ key: "elmo_new" }).errorCode).toBe("NONE");
		expect(userProps.get("dscc.key")).toBe("elmo_new");
	});

	it("shows the API's message when a brand cannot be read", () => {
		const { context } = sandbox((url) =>
			url.includes("/timeseries")
				? { status: 400, body: { message: "The window can span 731 days at most" } }
				: api(url),
		);
		expect(() =>
			(context.getData as (r: unknown) => unknown)({
				configParams: { brandId: "acme" },
				dateRange: { startDate: "2020-01-01", endDate: "2026-12-02" },
				fields: [{ name: "date" }],
			}),
		).toThrow(/731 days/);
	});
});
