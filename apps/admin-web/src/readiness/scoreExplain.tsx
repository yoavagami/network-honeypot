import type { Finding, FixItem, GroupScore, Rubric, Score, ScoreItem } from "./api.js";
import { InfoTip } from "./infotip.js";

/**
 * What a headline score (Found, Bought) means, in the merchant's words: a one-line verdict, each part as
 * points earned of points available (so the parts add up to the score), what failed, what wasn't tested,
 * and what would raise it. Opens on hover or click from the score card.
 */

const scoreColor = (n: number | null | undefined) =>
  n == null ? "var(--text-muted)" : n >= 75 ? "var(--low)" : n >= 50 ? "var(--medium)" : n >= 30 ? "var(--high)" : "var(--critical)";

export function verdict(g: Pick<GroupScore, "id" | "score">): string {
  const s = g.score;
  if (s == null) return "Not tested yet.";
  if (g.id === "found") {
    if (s >= 85) return "AI shopping engines can find and read your products well.";
    if (s >= 60) return "AI shopping engines can find your products, with gaps in what they can read.";
    if (s >= 30) return "AI shopping engines can reach your shop, but key product data is missing.";
    return "AI shopping engines can barely find or read your products.";
  }
  if (s >= 85) return "An AI agent can complete a purchase in your shop.";
  if (s >= 60) return "An AI agent can buy, but runs into friction on the way.";
  if (s >= 30) return "AI agents often get stuck before they can pay.";
  return "AI agents can't get through to buy.";
}

const HOW: Record<"found" | "bought", string> = {
  found: "How AI shopping engines (ChatGPT search, Google AI Mode, Perplexity) see your shop when they crawl it on their own, without clicking around.",
  bought: "What happened when our AI agent was sent to your shop and tried to buy, plus checks along the way.",
};

/** Each part's share of the 100 points, among the parts we tested; earned + available add up to the score. */
export function parts(g: GroupScore) {
  const total = g.categories.reduce((n, c) => n + (c.score == null ? 0 : c.weight), 0);
  return g.categories.map((c) => {
    const share = c.score == null || total === 0 ? null : (100 * c.weight) / total;
    return { ...c, share, earned: share == null ? null : (share * (c.score ?? 0)) / 100 };
  });
}

function itemText(it: ScoreItem, findings: Finding[], fixes: FixItem[]) {
  if (it.source === "journey") return "Our agent's purchase attempt";
  const fix = fixes.find((x) => x.finding === Number(it.ref));
  const f = findings[Number(it.ref)];
  return fix?.title ?? f?.actual ?? it.label;
}

export function GroupExplainer({ g, score, rubric, findings, fixes }: { g: GroupScore; score: Score; rubric?: Rubric; findings: Finding[]; fixes: FixItem[] }) {
  const label = (id: string) => rubric?.categories.find((c) => c.id === id)?.label ?? id;
  const ps = parts(g);
  const tested = ps.filter((p) => p.share != null);
  const untested = ps.filter((p) => p.share == null);
  const items = (id: string) => score.categories.find((c) => c.id === id)?.items ?? [];
  const evidenceCount = tested.reduce((n, p) => n + items(p.id).length, 0);
  const gainOf = (x: FixItem) => (g.id === "found" ? x.found_gain : x.bought_gain);
  const raise = fixes.filter((x) => x.kind !== "info" && gainOf(x) > 0).sort((a, b) => gainOf(b) - gainOf(a)).slice(0, 3);
  const other = g.id === "found" ? score.bought : score.found;
  const round = (n: number) => Math.round(n);

  return (
    <span style={{ display: "block" }}>
      <span style={{ display: "block", fontSize: ".95rem" }}>
        <strong>{g.label}: {g.score ?? "–"}/100.</strong> {verdict(g)}
      </span>
      <span className="muted" style={{ display: "block", margin: ".3rem 0 .6rem" }}>{HOW[g.id]}</span>

      <span style={{ display: "block", fontWeight: 600, marginBottom: ".25rem" }}>Where the {g.score ?? 0} points come from</span>
      {tested.map((p) => {
        const fails = items(p.id).filter((it) => it.result !== "pass");
        return (
          <span key={p.id} style={{ display: "block", padding: ".3rem 0", borderTop: "1px solid var(--border)" }}>
            <span style={{ display: "flex", gap: ".5rem", alignItems: "baseline" }}>
              <span aria-hidden="true" style={{ color: scoreColor(p.score) }}>{p.score === 100 ? "✓" : p.score === 0 ? "✗" : "◐"}</span>
              <span style={{ flex: 1 }}>{label(p.id)}</span>
              <strong style={{ color: scoreColor(p.score) }}>{round(p.earned!)}</strong><span className="muted">of {round(p.share!)}</span>
            </span>
            {fails.map((it, i) => (
              <span key={i} className="muted" style={{ display: "block", paddingLeft: "1.2rem" }}>
                {it.result === "fail" ? "Failed" : "Partly"}: {itemText(it, findings, fixes)}
              </span>
            ))}
            {fails.length === 0 && items(p.id).length > 0 && (
              <span className="muted" style={{ display: "block", paddingLeft: "1.2rem" }}>Passed: {items(p.id).map((it) => itemText(it, findings, fixes)).join(", ")}</span>
            )}
          </span>
        );
      })}
      {untested.length > 0 && (
        <span className="muted" style={{ display: "block", padding: ".3rem 0", borderTop: "1px solid var(--border)" }}>
          Not tested, so not counted: {untested.map((p) => label(p.id)).join(", ")}.
        </span>
      )}
      {g.caps.length > 0 && <span style={{ display: "block", color: "var(--high)", marginTop: ".3rem" }}>Capped: {g.caps.join(" · ")}</span>}
      {evidenceCount > 0 && evidenceCount < 3 && (
        <span style={{ display: "block", color: "var(--medium)", marginTop: ".4rem" }}>
          Based on only {evidenceCount} {evidenceCount === 1 ? "check" : "checks"}, so treat it as a first reading: a fuller scan can move it a lot.
        </span>
      )}

      {raise.length > 0 && (
        <>
          <span style={{ display: "block", fontWeight: 600, margin: ".7rem 0 .25rem" }}>What would raise it</span>
          {raise.map((x) => (
            <span key={x.finding} style={{ display: "flex", gap: ".5rem" }}>
              <span style={{ flex: 1 }}>{x.title}</span><span style={{ color: "var(--low)" }}>+{gainOf(x)}</span>
            </span>
          ))}
          {g.potential != null && g.score != null && g.potential > g.score && (
            <span className="muted" style={{ display: "block", marginTop: ".25rem" }}>Fixing everything here: {g.score} → {g.potential}. Select these in Fix with AI below.</span>
          )}
        </>
      )}

      {other?.score != null && g.score != null && Math.abs(other.score - g.score) >= 30 && (
        <span className="muted" style={{ display: "block", marginTop: ".7rem", paddingTop: ".5rem", borderTop: "1px solid var(--border)" }}>
          Why {g.label} and {other.label} differ: Bought is an agent sent to your shop, clicking through it. Found is whether AI engines discover
          and read your products by themselves. A shop can be easy to buy from and still hard to discover, or the other way round.
        </span>
      )}
    </span>
  );
}

/** A headline score card; hovering or clicking it opens the explanation. */
export function HeadlineCard({ g, score, rubric, findings, fixes }: { g: GroupScore; score: Score; rubric?: Rubric; findings: Finding[]; fixes: FixItem[] }) {
  return (
    <div className="stat-card" style={{ padding: 0 }}>
      <InfoTip hover block icon={false} width={420}
        label={
          <span style={{ display: "block", padding: "1rem" }}>
            <span className="label" style={{ display: "block" }}>{g.label}</span>
            <span className="value" style={{ display: "block" }}>
              <span style={{ fontSize: "1.6rem", fontWeight: 700, color: scoreColor(g.score) }}>{g.score ?? "–"}</span><span className="muted small"> / 100</span>
            </span>
            <span className="small" style={{ display: "block", marginTop: ".25rem" }}>{verdict(g)}</span>
            <span className="small muted" style={{ display: "block", marginTop: ".15rem" }}>{g.question}</span>
            <span className="small" style={{ display: "inline-flex", alignItems: "center", gap: ".3rem", marginTop: ".45rem", color: "var(--accent)" }}>
              What does {g.score ?? "this"} mean? <span className="infotip-icon" aria-hidden="true">i</span>
            </span>
          </span>
        }>
        <GroupExplainer g={g} score={score} rubric={rubric} findings={findings} fixes={fixes} />
      </InfoTip>
    </div>
  );
}
