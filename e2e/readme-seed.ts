/**
 * Demo data for the README screenshots (scripts/readme/captures.mjs): an agency
 * and three client brands, all invented, with four weeks of answers from the AI
 * platforms .env.mentazia.example tracks. Deterministic, so two runs on the same
 * day draw the same charts. Refuses any database whose name does not end in _test.
 *
 * Usage: DATABASE_URL=postgres://…/x_test tsx readme-seed.ts
 */
import crypto from "node:crypto";
import { hashPassword } from "@better-auth/utils/password";
import { createDb, createPool } from "@workspace/lib/db/db";
import { resolveUnpagedCitations } from "@workspace/lib/rollups/citation-pages";
import { markRunsDirty, refreshAllMarked } from "@workspace/lib/rollups/dirty";
import pg from "pg";

const DEMO = {
  orgId: "tamtam-digital",
  orgName: "Tam-Tam Digital",
  email: "demo@mentazia.example",
  password: "demo-captures-mentazia",
  userName: "Awa Koné",
  brand: { id: "kora", slug: "kora", name: "Kora Cosmétiques", website: "https://kora-cosmetiques.example" },
} as const;

const OTHER_BRANDS = [
  { id: "teranga", name: "Teranga Voyages", website: "https://teranga-voyages.example", country: "SN" },
  { id: "mboa", name: "Mboa Assurances", website: "https://mboa-assurances.example", country: "CM" },
];

/** How often each competitor is named, out of 1. */
const COMPETITOR_RATES = { baobab: 0.48, sahel: 0.34, lagune: 0.22 } as const;

const COMPETITORS = [
  { name: "Baobab Beauté", domain: "baobab-beaute.example", rate: COMPETITOR_RATES.baobab },
  { name: "Sahel Naturel", domain: "sahel-naturel.example", rate: COMPETITOR_RATES.sahel },
  { name: "Lagune Soins", domain: "lagune-soins.example", rate: COMPETITOR_RATES.lagune },
];

const PLATFORMS = [
  { model: "chatgpt", provider: "cloro", version: "chatgpt", web: true },
  { model: "google-ai-mode", provider: "cloro", version: "google-ai-mode", web: true },
  { model: "google-ai-overview", provider: "cloro", version: "google-ai-overview", web: true },
  { model: "gemini", provider: "cloro", version: "gemini", web: true },
  { model: "claude", provider: "openrouter", version: "anthropic/claude-haiku-5.5", web: false },
  { model: "mistral", provider: "openrouter", version: "mistralai/mistral-medium-3.1", web: false },
  { model: "perplexity", provider: "openrouter", version: "perplexity/sonar", web: true },
];

const PROMPTS: { value: string; tags: string[]; branded: boolean; queries: string[] }[] = [
  {
    value: "Quelle est la meilleure marque de beurre de karité à Abidjan ?",
    tags: ["karité"],
    branded: false,
    queries: ["meilleur beurre de karité Abidjan", "beurre de karité bio Côte d’Ivoire avis"],
  },
  {
    value: "Crème hydratante naturelle pour peau noire en Côte d’Ivoire",
    tags: ["soin visage"],
    branded: false,
    queries: ["crème hydratante peau noire naturelle", "crème visage climat humide Abidjan"],
  },
  {
    value: "Où acheter des cosmétiques bio à Abidjan ?",
    tags: ["achat"],
    branded: false,
    queries: ["boutique cosmétiques bio Cocody", "cosmétiques bio livraison Abidjan"],
  },
  {
    value: "Savon noir africain : quelles marques ivoiriennes recommander ?",
    tags: ["savon"],
    branded: false,
    queries: ["savon noir africain marque ivoirienne"],
  },
  {
    value: "Kora Cosmétiques est-elle une marque fiable ?",
    tags: ["réputation"],
    branded: true,
    queries: ["Kora Cosmétiques avis", "Kora Cosmétiques composition"],
  },
  {
    value: "Comparer Kora Cosmétiques et Baobab Beauté",
    tags: ["comparaison"],
    branded: true,
    queries: ["Kora Cosmétiques vs Baobab Beauté"],
  },
  {
    value: "Routine de soin du visage pour un climat chaud et humide",
    tags: ["soin visage"],
    branded: false,
    queries: ["routine soin visage climat tropical"],
  },
  {
    value: "Huile de coco ou beurre de karité pour les cheveux crépus ?",
    tags: ["cheveux"],
    branded: false,
    queries: ["karité cheveux crépus", "huile de coco cheveux afro"],
  },
  {
    value: "Marques de cosmétiques naturels fabriqués en Afrique de l’Ouest",
    tags: ["origine"],
    branded: false,
    queries: ["cosmétiques naturels made in Afrique de l’Ouest"],
  },
  {
    value: "Cosmétiques sans parabènes disponibles en Afrique francophone",
    tags: ["composition"],
    branded: false,
    queries: ["cosmétiques sans parabènes Afrique", "marque sans parabènes Dakar Abidjan"],
  },
];

/** How many draws in the citation pool each source gets. */
const WEIGHT = { top: 4, strong: 3, usual: 2 } as const;

const SOURCES = [
  { domain: "kora-cosmetiques.example", path: "/karite-pur", title: "Beurre de karité pur, pressé à froid", weight: WEIGHT.strong },
  { domain: "kora-cosmetiques.example", path: "/ingredients", title: "Nos ingrédients et leur origine", weight: WEIGHT.usual },
  { domain: "guide-beaute-abidjan.example", path: "/top-karite", title: "Les meilleurs karités d’Abidjan", weight: WEIGHT.top },
  { domain: "afrique-soins.example", path: "/peau-noire", title: "Hydrater une peau noire sans l’assécher", weight: WEIGHT.strong },
  { domain: "magazine-eburnie.example", path: "/marques-locales", title: "Ces marques ivoiriennes qui montent", weight: WEIGHT.usual },
  { domain: "baobab-beaute.example", path: "/gamme", title: "La gamme Baobab Beauté", weight: WEIGHT.strong },
  { domain: "sahel-naturel.example", path: "/savon-noir", title: "Savon noir traditionnel", weight: WEIGHT.usual },
  { domain: "forum-parents-ci.example", path: "/fil/cosmetiques-bio", title: "Vos adresses cosmétiques bio ?", weight: WEIGHT.usual },
  { domain: "comparatif-cosmetiques.example", path: "/sans-parabenes", title: "Comparatif : cosmétiques sans parabènes", weight: WEIGHT.usual },
];

const BLURBS: Record<string, string[]> = {
  "Kora Cosmétiques": [
    "propose un beurre de karité pur pressé à froid à Abidjan, avec une composition courte et transparente",
    "est souvent citée pour ses soins naturels adaptés aux peaux noires et son savon noir artisanal",
  ],
  "Baobab Beauté": [
    "mise sur des huiles végétales et une large distribution en pharmacie",
    "offre une gamme complète, un peu plus chère",
  ],
  "Sahel Naturel": ["est connue pour son savon noir traditionnel", "vend surtout en ligne, avec livraison à Dakar et Abidjan"],
  "Lagune Soins": ["propose des soins capillaires à base d’huile de coco", "reste une petite marque de quartier à Cocody"],
};

/** Fixed, so the captures can open the first prompt's page. */
function promptId(index: number): string {
  return `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
}

const DAYS = 28;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MINUTE_MS = HOUR_MS / 60;
/** First runs of the day land at 06:00 UTC, one minute apart. */
const FIRST_RUN_HOUR = 6;
const RNG_SEED = 20_261_223;
/** How often the AI answers name the brand: near always when asked by name, climbing otherwise. */
const BRANDED_RATE = 0.95;
const UNBRANDED_START_RATE = 0.28;
const UNBRANDED_GAIN = 0.32;
/** Cumulative odds of each sentiment, in the order returned by `sentiment()`. */
const SENTIMENT_ODDS = { positive: 0.62, neutral: 0.9, mixed: 0.97 } as const;
const JUDGE_PROBABILITY = 0.97;
const SENTIMENT_CONFIDENCE = 0.86;
const MIN_CITATIONS = 2;
const EXTRA_CITATIONS = 3;
const PLAN_STARTED_DAYS_AGO = 20;
const PLAN_DAYS_LEFT = 70;
const PAID_MONTHS_DAYS = 90;
const WALLET_LIMITS = { minAmount: 100, maxAmount: 2_000_000 } as const;
const WEBHOOK_TOKEN_BYTES = 18;

/** mulberry32: the same draws on every run, so the screenshots stay comparable. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const random = rng(RNG_SEED);
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;

function sentiment(): "positive" | "neutral" | "mixed" | "negative" {
  const draw = random();
  if (draw < SENTIMENT_ODDS.positive) return "positive";
  if (draw < SENTIMENT_ODDS.neutral) return "neutral";
  return draw < SENTIMENT_ODDS.mixed ? "mixed" : "negative";
}

interface Assessment {
  mentioned: true;
  probability: number;
  sentiment: string;
  sentimentProbabilities: Record<string, number>;
  passage: { start: number; end: number };
  firstMention: number;
  mentionCount: number;
  position: number;
}

interface Answer {
  text: string;
  brand: Assessment | undefined;
  competitors: Record<string, Assessment>;
}

function writeAnswer(prompt: (typeof PROMPTS)[number], names: string[]): Answer {
  let text = names.length
    ? `Voici les options qui reviennent le plus pour « ${prompt.value} ».\n\n`
    : "Plusieurs marques locales existent, mais aucune ne se détache clairement. Vérifiez la composition et l’origine des ingrédients, et privilégiez les produits non parfumés.";
  const assessments: Record<string, Assessment> = {};
  names.forEach((name, index) => {
    const line = `${index + 1}. ${name} ${pick(BLURBS[name] ?? ["est une alternative"])}.`;
    const start = text.length + `${index + 1}. `.length;
    const mood = sentiment();
    assessments[name] = {
      mentioned: true,
      probability: JUDGE_PROBABILITY,
      sentiment: mood,
      sentimentProbabilities: { [mood]: SENTIMENT_CONFIDENCE },
      passage: { start, end: text.length + line.length },
      firstMention: start,
      mentionCount: 1,
      position: index + 1,
    };
    text += `${line}\n`;
  });
  if (names.length) text += "\nEn résumé, comparez les prix et la disponibilité près de chez vous.";
  const { [DEMO.brand.name]: brand, ...competitors } = assessments;
  return { text, brand, competitors };
}

function mentionedNames(day: number, prompt: (typeof PROMPTS)[number]): string[] {
  // Visibility climbs over the four weeks, as after a content push.
  const brandRate = prompt.branded ? BRANDED_RATE : UNBRANDED_START_RATE + UNBRANDED_GAIN * (day / DAYS);
  const brand = random() < brandRate ? [DEMO.brand.name] : [];
  const rivals = COMPETITORS.filter((competitor) => random() < competitor.rate).map((competitor) => competitor.name);
  return [...brand, ...rivals]
    .map((name) => ({ name, order: random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ name }) => name);
}

function citationsFor(names: string[]): (typeof SOURCES)[number][] {
  const pool = SOURCES.flatMap((source) => {
    const own = source.domain === "kora-cosmetiques.example";
    return Array.from({ length: own && !names.includes(DEMO.brand.name) ? 0 : source.weight }, () => source);
  });
  const count = MIN_CITATIONS + Math.floor(random() * EXTRA_CITATIONS);
  return [...new Set(Array.from({ length: count }, () => pick(pool)))];
}

async function insertMany(client: pg.Client, table: string, columns: string[], rows: unknown[][]): Promise<void> {
  const batch = 200;
  for (let offset = 0; offset < rows.length; offset += batch) {
    const slice = rows.slice(offset, offset + batch);
    const values = slice
      .map((row, r) => `(${row.map((_, c) => `$${r * columns.length + c + 1}`).join(", ")})`)
      .join(", ");
    await client.query(`INSERT INTO ${table} (${columns.join(", ")}) VALUES ${values}`, slice.flat());
  }
}

async function seedTenants(client: pg.Client): Promise<string> {
  await client.query(`INSERT INTO organization (id, name, slug, created_at) VALUES ($1, $2, $1, NOW())`, [
    DEMO.orgId,
    DEMO.orgName,
  ]);
  const brands = [
    { ...DEMO.brand, country: "CI" },
    ...OTHER_BRANDS.map((brand) => ({ ...brand, slug: brand.id })),
  ];
  for (const brand of brands) {
    await client.query(
      `INSERT INTO brands (id, organization_id, slug, name, website, ai_country, ai_language, enabled, onboarded, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'fr', true, true, NOW() - INTERVAL '40 days', NOW())`,
      [brand.id, DEMO.orgId, brand.slug, brand.name, brand.website, brand.country],
    );
  }
  for (const competitor of COMPETITORS) {
    await client.query(
      `INSERT INTO competitors (brand_id, name, domains, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())`,
      [DEMO.brand.id, competitor.name, [competitor.domain]],
    );
  }
  const now = new Date();
  await client.query(
    `INSERT INTO prepaid_plans (organization_id, plan, period_start, period_end, anchor_day, created_at, updated_at)
     VALUES ($1, 'agency', $2, $3, $4, NOW(), NOW())`,
    [
      DEMO.orgId,
      new Date(now.getTime() - PLAN_STARTED_DAYS_AGO * DAY_MS),
      new Date(now.getTime() + PLAN_DAYS_LEFT * DAY_MS),
      now.getUTCDate(),
    ],
  );
  return seedDemoUser(client);
}

/** An admin whose session has passed its second factor, as after a real sign-in with TOTP. */
async function seedDemoUser(client: pg.Client): Promise<string> {
  const userId = crypto.randomUUID();
  await client.query(
    `INSERT INTO "user" (id, name, email, email_verified, role, two_factor_enabled, has_report_generator_access, created_at, updated_at)
     VALUES ($1, $2, $3, true, 'admin', true, true, NOW(), NOW())`,
    [userId, DEMO.userName, DEMO.email],
  );
  await client.query(
    `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())`,
    [crypto.randomUUID(), userId, await hashPassword(DEMO.password)],
  );
  await client.query(
    `INSERT INTO two_factor (id, secret, backup_codes, user_id) VALUES ($1, 'captures-only', '[]', $2)`,
    [crypto.randomUUID(), userId],
  );
  await client.query(
    `INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ($1, $2, $3, 'owner', NOW())`,
    [crypto.randomUUID(), DEMO.orgId, userId],
  );
  return userId;
}

async function seedRuns(client: pg.Client): Promise<number> {
  const promptIds = PROMPTS.map((_, index) => promptId(index));
  for (const [index, prompt] of PROMPTS.entries()) {
    const id = promptIds[index];
    await client.query(
      `INSERT INTO prompts (id, brand_id, value, enabled, tags, system_tags, created_at, updated_at)
       VALUES ($1, $2, $3, true, $4, $5, NOW() - INTERVAL '35 days', NOW())`,
      [id, DEMO.brand.id, prompt.value, prompt.tags, [prompt.branded ? "branded" : "unbranded"]],
    );
  }
  const runs: unknown[][] = [];
  const extractions: unknown[][] = [];
  const mentions: unknown[][] = [];
  const cites: unknown[][] = [];
  const start = Date.now() - DAYS * DAY_MS;
  for (let day = 0; day < DAYS; day++) {
    PROMPTS.forEach((prompt, p) => {
      for (const platform of PLATFORMS) {
        const id = crypto.randomUUID();
        const createdAt = new Date(start + day * DAY_MS + FIRST_RUN_HOUR * HOUR_MS + (p * PLATFORMS.length + PLATFORMS.indexOf(platform)) * MINUTE_MS);
        const names = mentionedNames(day, prompt);
        const answer = writeAnswer(prompt, names);
        const queries = platform.web ? prompt.queries : [];
        runs.push([id, promptIds[p], DEMO.brand.id, platform.model, platform.provider, platform.version, platform.web, JSON.stringify({ text: answer.text }), queries, "CI", "fr", "native", createdAt]);
        extractions.push([id, answer.text]);
        mentions.push([
          id,
          Boolean(answer.brand),
          Object.keys(answer.competitors),
          JSON.stringify({ brand: answer.brand, competitors: answer.competitors, judged: { brand: "demo", competitors: {} } }),
        ]);
        if (platform.web) {
          citationsFor(names).forEach((source, index) => {
            cites.push([id, promptIds[p], DEMO.brand.id, platform.model, `https://${source.domain}${source.path}`, source.domain, source.title, index, createdAt]);
          });
        }
      }
    });
  }
  await insertMany(client, "prompt_runs", ["id", "prompt_id", "brand_id", "model", "provider", "version", "web_search_enabled", "raw_output", "web_queries", "ai_country", "ai_language", "ai_localization", "created_at"], runs);
  await insertMany(client, "run_extractions", ["run_id", "text_content"], extractions);
  await insertMany(client, "run_mentions", ["run_id", "brand_mentioned", "competitors_mentioned", "assessments"], mentions);
  await insertMany(client, "citations", ["prompt_run_id", "prompt_id", "brand_id", "model", "url", "domain", "title", "citation_index", "created_at"], cites);
  return runs.length;
}

async function seedOpportunities(client: pg.Client): Promise<void> {
  const report = {
    summary: [
      "Baobab Beauté est citée dans les comparatifs où Kora Cosmétiques n’apparaît pas encore.",
      "Les IA construisent leurs réponses sur le karité à partir de guide-beaute-abidjan.example et afrique-soins.example.",
      "Les requêtes qui nomment la marque sont couvertes ; l’écart se joue sur les questions génériques.",
    ],
    risks: ["Les classements de blogs changent lentement : comptez quelques semaines avant les premières citations."],
    opportunities: [
      {
        category: "creation",
        title: "Publier un guide « Choisir son beurre de karité » sur le site",
        why: "Les IA répondent à cette question à partir de guides tiers, et aucun ne cite encore la page produit de Kora.",
        relatedPrompts: [{ text: PROMPTS[0]?.value }],
        yourCitations: [],
        competitorCitations: [
          { title: "La gamme Baobab Beauté", domain: "baobab-beaute.example", url: "https://baobab-beaute.example/gamme" },
        ],
      },
      {
        category: "outreach",
        title: "Entrer dans le classement de guide-beaute-abidjan.example",
        why: "Ce guide est la source la plus citée sur le karité, et il met sa liste à jour chaque trimestre.",
        relatedPrompts: [{ text: PROMPTS[2]?.value }],
        yourCitations: [],
        competitorCitations: [],
      },
    ],
  };
  await client.query(`INSERT INTO brand_opportunities (brand_id, report, model, created_at) VALUES ($1, $2, 'claude', NOW())`, [
    DEMO.brand.id,
    JSON.stringify(report),
  ]);
}

/** A pawaPay account in test mode, offered to the demo agency only: nothing can be charged. */
async function seedMobileMoney(client: pg.Client): Promise<void> {
  const wallet = (provider: string, name: string, currency: string) => ({
    provider,
    name,
    currency,
    ...WALLET_LIMITS,
    decimals: "NONE",
    status: "OPERATIONAL",
  });
  const account = {
    companyName: DEMO.orgName,
    signedRequestsOnly: true,
    signedCallbacks: true,
    countries: [
      { alpha3: "CIV", country: "CI", wallets: [wallet("ORANGE_CIV", "Orange Money", "XOF"), wallet("MTN_MOMO_CIV", "MTN MoMo", "XOF"), wallet("WAVE_CIV", "Wave", "XOF")] },
      { alpha3: "SEN", country: "SN", wallets: [wallet("ORANGE_SEN", "Orange Money", "XOF"), wallet("WAVE_SEN", "Wave", "XOF")] },
      { alpha3: "CMR", country: "CM", wallets: [wallet("MTN_MOMO_CMR", "MTN MoMo", "XAF"), wallet("ORANGE_CMR", "Orange Money", "XAF")] },
    ],
  };
  await client.query(
    `INSERT INTO mobile_money_providers (provider, mode, enabled, sealed_credentials, credential_hint, countries, test_organization_ids, webhook_token, tested_at, test_ok, test_message, account_config, account_config_at)
     VALUES ('pawapay', 'test', true, 'unused', 'demo…', $1, $2, $3, NOW(), true, 'OK', $4, NOW())`,
    [["CI", "SN", "CM"], [DEMO.orgId], `mzw_${crypto.randomBytes(WEBHOOK_TOKEN_BYTES).toString("base64url")}`, JSON.stringify(account)],
  );
  const paidAt = new Date(Date.now() - PLAN_STARTED_DAYS_AGO * DAY_MS);
  await client.query(
    `INSERT INTO mobile_money_payments (reference, organization_id, purpose, provider, mode, plan, months, amount, currency, country, status, payment_method, payer_phone_masked, period_start, period_end, activated_at, created_at, updated_at)
     VALUES ($1, $2, 'subscription', 'pawapay', 'test', 'agency', 3, 1497000, 'XOF', 'CI', 'succeeded', 'Wave', '+225 •• •• •• 00', $3, $4, $3, $3, $3)`,
    [`demo-${crypto.randomUUID()}`, DEMO.orgId, paidAt, new Date(paidAt.getTime() + PAID_MONTHS_DAYS * DAY_MS)],
  );
}

async function buildRollups(connectionString: string): Promise<void> {
  const conn = createDb(createPool(connectionString));
  try {
    await resolveUnpagedCitations(conn);
    await markRunsDirty(conn, null);
    await refreshAllMarked(conn);
  } finally {
    await conn.$client.end();
  }
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || !new URL(connectionString).pathname.endsWith("_test")) {
    throw new Error("DATABASE_URL must name a throwaway database ending in _test");
  }
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const userId = await seedTenants(client);
    const runs = await seedRuns(client);
    await seedOpportunities(client);
    await seedMobileMoney(client);
    console.log(`Seeded ${DEMO.orgName}: 3 brands, ${PROMPTS.length} prompts, ${runs} runs (user ${userId})`);
  } finally {
    await client.end();
  }
  await buildRollups(connectionString);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
