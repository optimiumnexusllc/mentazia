// The public site's only script, inlined at the end of every page (marketing/static-html.ts).
// Pages are complete without it; it adds what plain HTML cannot: Escape on the mobile menu,
// remembering the language and currency, the currency switch, the article filter, the
// margin-of-error calculator and a pending state on forms that post to the server.
(() => {
	const doc = document;
	const YEAR = 31536000;
	const Z_95 = 1.959963984540054;

	function setCookie(name, value) {
		doc.cookie = `${name}=${value}; path=/; max-age=${YEAR}; samesite=lax`;
	}

	function readCookie(name) {
		const found = doc.cookie.split("; ").find((part) => part.startsWith(`${name}=`));
		return found ? decodeURIComponent(found.slice(name.length + 1)) : null;
	}

	function fill(template, values) {
		return template.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? values[key] : whole));
	}

	// Currency: every price is in the page in each currency; one is shown.
	function showCurrency(currency) {
		const prices = doc.querySelectorAll("[data-price]");
		if (!Array.from(prices).some((price) => price.getAttribute("data-price") === currency)) return;
		prices.forEach((price) => {
			price.hidden = price.getAttribute("data-price") !== currency;
		});
		doc.querySelectorAll("[data-currency-pick]").forEach((button) => {
			button.setAttribute("aria-pressed", String(button.getAttribute("data-currency-pick") === currency));
		});
	}

	function guessCurrency(hints) {
		const chosen = readCookie(hints.cookie);
		if (chosen && hints.currencies.includes(chosen)) return chosen;
		let zone = "";
		try {
			zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
		} catch {
			zone = "";
		}
		const prefix = Object.keys(hints.zonePrefixes).find((start) => zone.startsWith(start));
		const fromZone = zone in hints.zones ? hints.zones[zone] : prefix && hints.zonePrefixes[prefix];
		if (fromZone) return fromZone;
		const region = (navigator.languages || [navigator.language])
			.map((tag) => /^[a-z]{2,3}-([a-z]{2})\b/i.exec(tag || ""))
			.find(Boolean);
		if (region) return hints.countries[region[1].toUpperCase()] || hints.otherCountry;
		return null;
	}

	function startCurrency() {
		const holder = doc.querySelector("[data-currency-hints]");
		if (!holder) return;
		let hints;
		try {
			hints = JSON.parse(holder.getAttribute("data-currency-hints"));
		} catch {
			return;
		}
		const currency = guessCurrency(hints);
		if (currency) showCurrency(currency);
		doc.addEventListener("click", (event) => {
			const button = event.target.closest?.("[data-currency-pick]");
			if (!button) return;
			const picked = button.getAttribute("data-currency-pick");
			setCookie(hints.cookie, picked);
			showCurrency(picked);
		});
	}

	// Article filter: buttons name a topic, cards carry theirs.
	function startFilter() {
		doc.addEventListener("click", (event) => {
			const button = event.target.closest?.("[data-filter-pick]");
			const root = button?.closest("[data-filter-root]");
			if (!root) return;
			const topic = button.getAttribute("data-filter-pick");
			root.querySelectorAll("[data-filter-pick]").forEach((other) => {
				other.setAttribute("aria-pressed", String(other === button));
			});
			let shown = 0;
			root.querySelectorAll("[data-filter-item]").forEach((item) => {
				const visible = topic === "*" || item.getAttribute("data-filter-item") === topic;
				item.hidden = !visible;
				if (visible) shown++;
			});
			const count = root.querySelector("[data-filter-count]");
			if (count) {
				const template = count.getAttribute(shown > 1 ? "data-many" : "data-one") || "{n}";
				count.textContent = fill(template, { n: String(shown) });
			}
		});
	}

	// Margin-of-error calculator: the Wilson interval at 95%, as in the product.
	function wilson(successes, trials) {
		if (trials <= 0) return null;
		const p = successes / trials;
		const z2 = Z_95 * Z_95;
		const denominator = 1 + z2 / trials;
		const center = (p + z2 / (2 * trials)) / denominator;
		const margin = (Z_95 * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
		return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
	}

	function updateCalculator(root) {
		const answers = Number(root.querySelector("[data-calc-input='answers']")?.value);
		const rate = Number(root.querySelector("[data-calc-input='rate']")?.value);
		if (!Number.isFinite(answers) || !Number.isFinite(rate) || answers <= 0) return;
		const suffix = root.getAttribute("data-percent-suffix") || "%";
		const pct = (value) => `${Math.round(value * 100)}${suffix}`;
		const mentioned = Math.round((rate / 100) * answers);
		const interval = wilson(mentioned, answers) || { low: 0, high: 0 };
		const values = {
			mentioned: String(mentioned),
			answers: String(answers),
			measured: pct(mentioned / answers),
			low: pct(interval.low),
			high: pct(interval.high),
			rate: pct(rate / 100),
		};
		root.querySelectorAll("[data-calc-text]").forEach((node) => {
			node.textContent = fill(node.getAttribute("data-calc-text"), values);
		});
		root.querySelectorAll("[data-calc-row]").forEach((node) => {
			const n = Number(node.getAttribute("data-calc-row"));
			const row = wilson(Math.round((rate / 100) * n), n);
			node.textContent = row ? `${pct(row.low)} – ${pct(row.high)}` : "—";
		});
		const band = root.querySelector("[data-calc-band]");
		if (band) {
			band.style.left = `${interval.low * 100}%`;
			band.style.width = `${(interval.high - interval.low) * 100}%`;
		}
		const marker = root.querySelector("[data-calc-marker]");
		if (marker) marker.style.left = `${(mentioned / answers) * 100}%`;
	}

	function startCalculators() {
		doc.addEventListener("input", (event) => {
			const root = event.target.closest?.("[data-calc]");
			if (root) updateCalculator(root);
		});
	}

	// Forms that post to the server: say it is working, and send once.
	const idleLabels = new WeakMap();

	function startForms() {
		doc.addEventListener("submit", (event) => {
			const form = event.target;
			if (!form.matches?.("form[data-pending]")) return;
			if (form.getAttribute("aria-busy") === "true") {
				event.preventDefault();
				return;
			}
			form.setAttribute("aria-busy", "true");
			const button = form.querySelector("[data-pending-label]");
			if (button) {
				idleLabels.set(button, button.innerHTML);
				button.textContent = button.getAttribute("data-pending-label");
			}
			const status = form.querySelector("[data-pending-status]");
			if (status) status.textContent = status.getAttribute("data-pending-status");
		});
		// Back to a page kept in the browser's memory (bfcache): the form must not stay busy for good.
		doc.defaultView?.addEventListener("pageshow", (event) => {
			if (!event.persisted) return;
			doc.querySelectorAll("form[data-pending][aria-busy]").forEach((form) => {
				form.removeAttribute("aria-busy");
				const button = form.querySelector("[data-pending-label]");
				if (button && idleLabels.has(button)) button.innerHTML = idleLabels.get(button);
				const status = form.querySelector("[data-pending-status]");
				if (status) status.textContent = "";
			});
		});
	}

	// Copy buttons: the text of the element they name, then a short confirmation.
	function copyText(button) {
		const source = doc.getElementById(button.getAttribute("data-copy-target"));
		if (!source || !navigator.clipboard) return;
		navigator.clipboard.writeText(source.textContent).then(() => {
			const label = button.querySelector("[data-copy-label]");
			if (!label) return;
			const before = label.textContent;
			label.textContent = label.getAttribute("data-done");
			setTimeout(() => {
				label.textContent = before;
			}, 2000);
		});
	}

	doc.addEventListener("click", (event) => {
		const copy = event.target.closest?.("[data-copy-target]");
		if (copy) copyText(copy);
		const link = event.target.closest?.("a[hreflang][lang]");
		if (link) setCookie("mentazia_locale", link.lang);
		const offer = event.target.closest?.("[data-offer-pick]");
		if (offer) {
			const radio = doc.querySelector(`input[name="offer"][value="${offer.getAttribute("data-offer-pick")}"]`);
			if (radio) radio.checked = true;
		}
	});

	doc.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		const menu = event.target.closest?.("details[data-menu][open]");
		if (!menu) return;
		menu.removeAttribute("open");
		menu.querySelector("summary")?.focus();
	});

	startCurrency();
	startFilter();
	startCalculators();
	startForms();
})();
