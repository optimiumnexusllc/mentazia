/** A small robots.txt reader: groups by user-agent, longest matching rule wins, Allow wins ties. */

interface Rule {
	allow: boolean;
	path: string;
}

interface Group {
	agents: string[];
	rules: Rule[];
}

export interface Robots {
	groups: Group[];
	sitemaps: string[];
}

interface ParseState {
	robots: Robots;
	current: Group | null;
	lastWasAgent: boolean;
}

function readLine(raw: string): { field: string; value: string } | null {
	const line = raw.replace(/#.*$/, "").trim();
	const colon = line.indexOf(":");
	if (!line || colon === -1) return null;
	return { field: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() };
}

function applyLine(state: ParseState, field: string, value: string) {
	if (field === "user-agent") {
		// Consecutive User-agent lines share one group.
		if (!state.current || !state.lastWasAgent) {
			state.current = { agents: [], rules: [] };
			state.robots.groups.push(state.current);
		}
		state.current.agents.push(value.toLowerCase());
		state.lastWasAgent = true;
		return;
	}
	state.lastWasAgent = false;
	if (field === "sitemap" && value) state.robots.sitemaps.push(value);
	// An empty Disallow means "allow everything" and adds no rule.
	if ((field === "allow" || field === "disallow") && state.current && value) {
		state.current.rules.push({ allow: field === "allow", path: value });
	}
}

export function parseRobots(text: string): Robots {
	const state: ParseState = { robots: { groups: [], sitemaps: [] }, current: null, lastWasAgent: false };
	for (const raw of text.split(/\r?\n/)) {
		const line = readLine(raw);
		if (line) applyLine(state, line.field, line.value);
	}
	return state.robots;
}

function ruleMatches(rulePath: string, path: string): boolean {
	const anchored = rulePath.endsWith("$");
	const pattern = (anchored ? rulePath.slice(0, -1) : rulePath)
		.split("*")
		.map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${pattern}${anchored ? "$" : ""}`).test(path);
}

/** The group for the most specific matching agent token, else `*`, else none (everything allowed). */
function groupFor(robots: Robots, userAgent: string): Group | undefined {
	const token = userAgent.toLowerCase();
	let best: Group | undefined;
	let bestLength = -1;
	for (const group of robots.groups) {
		for (const agent of group.agents) {
			if (agent !== "*" && token.includes(agent) && agent.length > bestLength) {
				best = group;
				bestLength = agent.length;
			}
		}
	}
	return best ?? robots.groups.find((group) => group.agents.includes("*"));
}

export function isAllowed(robots: Robots, userAgent: string, path = "/"): boolean {
	const group = groupFor(robots, userAgent);
	if (!group) return true;
	let verdict = true;
	let longest = -1;
	for (const rule of group.rules) {
		if (!ruleMatches(rule.path, path)) continue;
		const length = rule.path.length;
		if (length > longest || (length === longest && rule.allow)) {
			verdict = rule.allow;
			longest = length;
		}
	}
	return verdict;
}
