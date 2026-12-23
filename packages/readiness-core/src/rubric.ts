import type { CategoryId, CheckResult, JourneyOutcome, Severity } from "./schema.js";

/**
 * Rubric v0.3 (e-commerce first, conversion-weighted). docs/agent-readiness/product-discovery.md §0.4.
 * Changing a weight or a cap changes scores: bump RUBRIC_VERSION so old and new runs aren't compared
 * as if they were the same measurement.
 *
 * 0.3: two headline questions, Found and Bought (GROUPS); access and checkout weigh more, protocols and
 * offer data a little less; agent files with no measured effect on agents (INFO_ONLY) score 0 points.
 * Evidence: docs/agent-commerce/research/2026-12-23-landscape.md.
 * 0.3.1: a missing robots.txt is worth 0 points (it means "everything allowed"), see ZERO_POINT_CHECKS.
 */
export const RUBRIC_VERSION = "0.3.1";

/**
 * A category as merchants see it: a plain name, what we check, and why it matters for checkout.
 * Shown in the report (click a category); keep it short, concrete and about conversion.
 */
export interface CategoryDef {
  id: CategoryId;
  name: string;
  /** Plain-language name for merchants. */
  label: string;
  question: string;
  what: string;
  why: string;
  /** Where in the purchase funnel this bites. */
  stage: "entry" | "discovery" | "product" | "cart" | "checkout" | "whole_journey";
}

export const CATEGORIES: CategoryDef[] = [
  {
    id: "A", name: "Access & policy", label: "Getting in", stage: "entry",
    question: "Can AI agents load your shop at all?",
    what: "Whether agents can open your pages: bot protection and challenges, robots rules for AI agents, and blocks on agent traffic.",
    why: "An agent blocked at the door never sees a product. The shopper's agent simply buys elsewhere. This is the top of your agent funnel.",
  },
  {
    id: "B", name: "Discoverability", label: "Being found", stage: "discovery",
    question: "Can AI shopping engines reach and follow links to your products?",
    what: "Whether crawlers can reach your product pages by following links in the plain HTML, whether robots rules block AI agents, and whether a sitemap lists your products. A missing robots.txt is fine: it means everything is allowed. llms.txt doesn't count.",
    why: "AI shopping engines (ChatGPT search, Google AI Mode, Perplexity) find products by crawling, without clicking around. Products they can't reach never make the shortlist. An agent sent straight to your shop doesn't need this, which is why Bought can be high while Found is low.",
  },
  {
    id: "C", name: "Content & offer integrity", label: "Product & offer data", stage: "product",
    question: "Do agents get the right price, currency, stock, shipping and returns?",
    what: "Structured product data (JSON-LD) and whether it matches what the page shows: price, currency, availability, shipping and returns.",
    why: "Agents compare offers on this data. A wrong price or currency means the agent picks another shop, or abandons when the checkout total doesn't match.",
  },
  {
    id: "D", name: "Technical", label: "Page clarity for agents", stage: "whole_journey",
    question: "Can agents tell which button does what?",
    what: "Pages render for automated browsers, buttons and fields are labelled, and there are no duplicate or ambiguous controls.",
    why: "Unlabelled or repeated buttons (say, 14 \"Add to cart\" buttons on one page) make agents click the wrong one and put the wrong item in the cart.",
  },
  {
    id: "E", name: "Navigation & search", label: "Search, product choice & cart", stage: "cart",
    question: "Can agents search, pick a size or colour, and add to cart?",
    what: "Site search, variant selection (size, colour) and add to cart, as an agent actually uses them.",
    why: "This is where intent becomes a cart. Every failure here is a lost add-to-cart.",
  },
  {
    id: "F", name: "Machine interfaces", label: "Agent checkout protocols", stage: "whole_journey",
    question: "Is there a direct machine path to buy (UCP, ACP, feeds)?",
    what: "Agent commerce protocols (UCP, ACP), product feeds and other machine interfaces next to the website.",
    why: "Agents that speak a protocol can buy without clicking through pages: the fastest, most reliable path, and the one agent platforms increasingly prefer.",
  },
  {
    id: "G", name: "Checkout entry", label: "Checkout", stage: "checkout",
    question: "Can an agent start checkout as a guest, with clear costs?",
    what: "Guest checkout, total cost (shipping, tax) before payment, and no forced account or unnecessary required fields.",
    why: "The last step. A forced login, a surprise shipping cost or a required phone number stops agents, and people, just before they pay.",
  },
  {
    id: "T", name: "Trust", label: "Trust & honesty", stage: "whole_journey",
    question: "Is anything misleading agents or asking for data they shouldn't give?",
    what: "Pre-ticked opt-ins, hidden costs, and requests for personal data an agent shouldn't hand over.",
    why: "Agents are told to protect their user. Dark patterns make them stop, or warn the shopper off.",
  },
];

/** Category weights per archetype family. Trust (T) is a gate, not a weight. */
export const WEIGHTS: Record<"commerce" | "informational" | "saas", Partial<Record<CategoryId, number>>> = {
  commerce: { A: 25, B: 5, C: 15, D: 10, E: 15, F: 5, G: 25 },
  informational: { A: 25, B: 25, C: 35, D: 15 },
  saas: { A: 20, B: 15, C: 20, D: 10, E: 10, F: 25 },
};

/**
 * The two questions a merchant asks, each a weighted mean of category scores (commerce sites only).
 * "Getting in" counts for both: a blocked agent neither reads nor buys.
 */
export interface GroupDef { id: "found" | "bought"; label: string; question: string; what: string; weights: Partial<Record<CategoryId, number>> }
export const GROUPS: GroupDef[] = [
  {
    id: "found", label: "Found", question: "Can AI shopping engines find and understand your products?",
    what: "Whether AI shopping engines can read your products without running JavaScript, get the right price, currency and stock, and find your pages and feeds.",
    weights: { A: 20, B: 25, C: 40, F: 15 },
  },
  {
    id: "bought", label: "Bought", question: "Can an AI agent complete a purchase?",
    what: "Whether an AI agent gets in, picks the right product and size, adds it to the cart and gets through checkout, measured by an agent actually trying.",
    weights: { A: 30, D: 10, E: 25, G: 35 },
  },
];

/**
 * Checks for agent files and protocols with no measured effect on agent success yet (llms.txt, /.well-known
 * agent files, MCP/WebMCP, NLWeb, A2A cards, auth.md, skills). Shown as information, worth 0 points, so the
 * score never sends a merchant to do work that doesn't move agents. Matched on the check id's second part.
 */
export const INFO_ONLY_TOPICS = [
  "llms", "llms_txt", "wellknown", "well_known", "mcp", "webmcp", "nlweb", "a2a", "agent_card", "agents_json",
  "auth_md", "skills", "markdown", "ai_plugin",
] as const;
/**
 * Single checks that are good practice but don't change what agents can do, with the reason shown to
 * merchants. Also worth 0 points.
 */
export const ZERO_POINT_CHECKS: Record<string, string> = {
  "B.robots.missing": "A missing robots.txt means every crawler is allowed (RFC 9309), so it doesn't stop agents. Adding one is still useful to point crawlers at your sitemap.",
};
const AGENT_FILE_REASON = "No measured effect on AI agents yet: our logs and public studies show agents rarely fetch these files.";

export function isInfoOnly(checkId: string): boolean {
  const topic = checkId.split(".")[1] ?? "";
  return checkId in ZERO_POINT_CHECKS || (INFO_ONLY_TOPICS as readonly string[]).includes(topic);
}
/** Why a check counts for 0 points, or null when it counts. */
export function infoReason(checkId: string): string | null {
  if (checkId in ZERO_POINT_CHECKS) return ZERO_POINT_CHECKS[checkId]!;
  return isInfoOnly(checkId) ? AGENT_FILE_REASON : null;
}

export function weightFamily(archetype: string): keyof typeof WEIGHTS {
  const a = archetype.toLowerCase();
  if (a.startsWith("informational") || a.startsWith("publisher") || a.startsWith("news")) return "informational";
  if (a.startsWith("saas") || a.startsWith("developer")) return "saas";
  return "commerce";
}

/** Weight of a finding inside its category: its own weight when given, else by severity for failures, 3 for passes. */
export const SEVERITY_WEIGHT: Record<Severity, number> = { info: 1, minor: 2, major: 3, critical: 5 };
export const RESULT_VALUE: Partial<Record<CheckResult, number>> = { pass: 1, partial: 0.5, fail: 0 };

/** Caps (explainable: each one is listed in the score's `caps` when it applies). */
export const CAPS = {
  criticalInCategory: 40,
  criticalAccess: 60,
  webDoorClosed: 30,
  criticalTrust: 50,
} as const;

/** Web-door level reached by a journey outcome. */
export const OUTCOME_LEVEL: Record<JourneyOutcome, number | null> = {
  completed_purchase: 5,
  reached_checkout: 4,
  reached_checkout_login: 4,
  reached_cart: 4,
  blocked_at_checkout: 4,
  blocked_at_add_to_cart: 3,
  reached_product: 3,
  blocked_at_search: 2,
  blocked_at_entry: 0,
  not_run: null,
  error: null,
};

export const LEVEL_NAMES = ["L0 Unreachable", "L1 Reachable", "L2 Discoverable", "L3 Understandable", "L4 Actionable", "L5 Transactable"] as const;

export type ProtocolLevel = "none" | "declared" | "validated" | "verified";
