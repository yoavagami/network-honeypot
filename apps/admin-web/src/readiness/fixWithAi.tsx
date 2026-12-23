import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CategoryGuide, Entitlements, EvidenceRow, Finding, FixEvent, FixItem, FixKind, FixPrompt, Rubric, Score } from "./api.js";
import { FindingCard } from "./explain.js";
import { InfoTip } from "./infotip.js";
import { GroupExplainer } from "./scoreExplain.js";
import type { GroupScore } from "./api.js";

/**
 * "Fix with AI": pick gaps (top five by impact pre-selected), see how much there is to paste, copy it into an AI coding
 * assistant. Fixes outside the code (bot protection, shop settings, programs) go into a separate checklist.
 * The prompt is built on the server, within the viewer's plan; this view only mirrors the plan.
 */

export const can = (e: Entitlements | undefined, key: string) => (e ? e[key] === true : true);
const limitOf = (e: Entitlements | undefined, key: string) => (e && typeof e[key] === "number" ? (e[key] as number) : null);

/** Shows a feature when the plan includes it, else a short note. Everything is on during the beta. */
export function Gate({ entitlements, feature, children, note }: { entitlements?: Entitlements; feature: string; children: ReactNode; note?: string }) {
  if (can(entitlements, feature)) return <>{children}</>;
  return <div className="panel small muted">{note ?? "Available on paid plans."}</div>;
}

const KIND: Record<FixKind, { label: string; cls: string; title: string }> = {
  code: { label: "Code", cls: "info", title: "Goes into the prompt for your AI coding assistant" },
  settings: { label: "Settings", cls: "medium", title: "Outside the code: bot protection, CDN or shop admin. In the checklist." },
  program: { label: "Program", cls: "medium", title: "Sign-up with an AI shopping program (feeds, UCP). In the checklist." },
  info: { label: "Optional", cls: "", title: "No measured effect on AI agents yet; 0 points" },
};

/** How much text the merchant will paste, in words a merchant reads: ~0.75 words per token, ~500 words a page. */
export function pasteSize(tokens: number): string {
  const pages = (tokens * 0.75) / 500;
  if (pages < 0.4) return "less than half a page to paste";
  if (pages < 1.2) return "about 1 page to paste";
  return `about ${Math.round(pages)} pages to paste`;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function GapRow({ it, f, checked, disabled, onToggle, guide, evidence, url }: {
  it: FixItem; f: Finding | undefined; checked: boolean; disabled: boolean; onToggle: () => void;
  guide?: CategoryGuide; evidence: EvidenceRow[]; url: (id: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const k = KIND[it.kind];
  const pts = it.goal === "found" ? it.found_gain : it.bought_gain;
  return (
    <div style={{ borderTop: "1px solid var(--border)" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1.4rem 1fr auto auto", gap: ".6rem", alignItems: "center", padding: ".5rem 0" }}>
        <input type="checkbox" checked={checked} disabled={disabled && !checked} onChange={onToggle} aria-label={`Include: ${it.title}`} />
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ all: "unset", cursor: "pointer" }}>
          {it.title}
          <span className="muted small"> {open ? "▾" : "▸"} {it.severity}{it.result === "partial" ? " · partly passes" : ""}</span>
        </button>
        <span className={`badge ${k.cls}`} title={k.title}>{k.label}</span>
        <span className="small" style={{ minWidth: 56, textAlign: "right", color: pts > 0 ? "var(--low)" : "var(--text-muted)" }} title={`Points this adds to ${it.goal === "found" ? "Found" : "Bought"} if fixed (overall +${it.gain})`}>
          {it.kind === "info" ? "0 pts" : pts > 0 ? `+${pts} pts` : "–"}
        </span>
      </div>
      {open && f && <div style={{ paddingLeft: "2rem" }}><FindingCard f={f} guide={guide} evidence={evidence} url={url} /></div>}
    </div>
  );
}

export function FixWithAI({ fixes, findings, score, rubric, evidence, url, build, entitlements, site }: {
  fixes: FixItem[]; findings: Finding[]; score: Score; rubric?: Rubric; evidence: EvidenceRow[]; url: (id: string) => string;
  build: (findings: number[], event: FixEvent) => Promise<FixPrompt>; entitlements?: Entitlements; site: string;
}) {
  const max = limitOf(entitlements, "fix_max_selected");
  const [selected, setSelected] = useState<Set<number>>(() => new Set(fixes.filter((x) => x.preselected).slice(0, max ?? Infinity).map((x) => x.finding)));
  const [out, setOut] = useState<FixPrompt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"prompt" | "checklist" | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [showOptional, setShowOptional] = useState(false);
  const seq = useRef(0);
  const guide = (id: string) => rubric?.categories.find((c) => c.id === id);
  const key = [...selected].sort((a, b) => a - b).join(",");

  // Rebuild (not logged) shortly after the selection changes, for the token count and the preview.
  useEffect(() => {
    const n = ++seq.current;
    if (!selected.size) { setOut(null); return; }
    const t = setTimeout(() => {
      build([...selected], "preview").then((r) => n === seq.current && (setOut(r), setError(null))).catch((e) => n === seq.current && setError(e instanceof Error ? e.message : String(e)));
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const toggle = (i: number) => setSelected((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const atLimit = max !== null && selected.size >= max;
  const groups = useMemo(() => {
    const main = fixes.filter((x) => x.kind !== "info");
    return {
      bought: main.filter((x) => x.goal === "bought"),
      found: main.filter((x) => x.goal === "found"),
      optional: fixes.filter((x) => x.kind === "info"),
    };
  }, [fixes]);

  const copy = async (what: "prompt" | "checklist") => {
    if (!out) return;
    const text = what === "prompt" ? out.prompt : out.checklist;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
      build([...selected], "copy").catch(() => undefined);
    } catch {
      setTab(what); // clipboard blocked: show the text to copy by hand
    }
  };
  const save = () => {
    if (!out) return;
    download(`agent-fixes-${site}.md`, [out.prompt, out.checklist].filter(Boolean).join("\n\n---\n\n"));
    build([...selected], "download").catch(() => undefined);
  };

  const section = (title: string, question: string, g: GroupScore | null | undefined, items: FixItem[]) => items.length > 0 && (
    <div style={{ marginTop: "1rem" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: ".6rem" }}>
        <strong>{title}</strong>
        {g?.score != null && (
          <span className="small"><InfoTip hover width={420} label={<span className="muted">{g.score}/100</span>}>
            <GroupExplainer g={g} score={score} rubric={rubric} findings={findings} fixes={fixes} />
          </InfoTip></span>
        )}
        <span className="muted small" style={{ marginLeft: "auto" }}>{items.filter((x) => selected.has(x.finding)).length}/{items.length} selected</span>
      </div>
      <div className="small muted" style={{ marginBottom: ".25rem" }}>{question}</div>
      {items.map((it) => (
        <GapRow key={it.finding} it={it} f={findings[it.finding]} checked={selected.has(it.finding)} disabled={atLimit}
          onToggle={() => toggle(it.finding)} guide={guide(it.category)} evidence={evidence} url={url} />
      ))}
    </div>
  );

  if (!fixes.length) {
    return <div className="panel"><h2 style={{ marginBottom: ".25rem" }}>Fix with AI</h2><p className="small muted" style={{ margin: 0 }}>Nothing to fix: every tested check passed.</p></div>;
  }

  const outside = out ? out.counts.settings + out.counts.program : 0;
  return (
    <div className="panel">
      <h2 style={{ marginBottom: ".25rem" }}>Fix with AI</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        The top {Math.min(5, max ?? 5)} gaps by impact are pre-selected. Adjust, then copy the prompt into your AI coding assistant
        (Claude Code, Cursor, Copilot). Fixes outside the code go into a separate checklist. Each fix ends with a test, and a new scan confirms it.
      </p>
      {section("Bought", score.bought?.question ?? "Can an AI agent complete a purchase?", score.bought, groups.bought)}
      {section("Found", score.found?.question ?? "Can AI shopping engines find and understand your products?", score.found, groups.found)}
      {groups.optional.length > 0 && (
        <div style={{ marginTop: "1rem" }}>
          <button type="button" className="ghost small" onClick={() => setShowOptional(!showOptional)} aria-expanded={showOptional}>
            {showOptional ? "▾" : "▸"} Optional, 0 points ({groups.optional.length})
          </button>
          {showOptional && (
            <>
              <p className="small muted">Good practice that doesn't change what agents can do today, so worth 0 points: for example llms.txt and /.well-known agent files (agents rarely fetch them), or a robots.txt when none exists (no file means everything is allowed). Open one to see why.</p>
              {groups.optional.map((it) => (
                <GapRow key={it.finding} it={it} f={findings[it.finding]} checked={selected.has(it.finding)} disabled={atLimit}
                  onToggle={() => toggle(it.finding)} guide={guide(it.category)} evidence={evidence} url={url} />
              ))}
            </>
          )}
        </div>
      )}

      <div style={{ position: "sticky", bottom: 0, background: "var(--bg-elevated)", borderTop: "1px solid var(--border)", marginTop: "1rem", paddingTop: ".75rem", display: "flex", gap: ".5rem", alignItems: "center", flexWrap: "wrap" }}>
        <span className="small muted" style={{ marginRight: "auto" }}>
          {selected.size} of {fixes.length} {fixes.length === 1 ? "fix" : "fixes"} selected{out && selected.size > 0 ? <> · {pasteSize(out.tokens)}{outside ? ` · ${outside} in the checklist` : ""}</> : null}
          {atLimit && <> · your plan allows {max} per prompt</>}
        </span>
        <button type="button" className="ghost" disabled={!out} onClick={() => setTab(tab ? null : out?.prompt ? "prompt" : "checklist")}>{tab ? "Hide preview" : "Preview"}</button>
        <button type="button" className="primary" disabled={!out?.prompt} onClick={() => copy("prompt")}>{copied === "prompt" ? "Copied" : "Copy prompt"}</button>
        {can(entitlements, "fix_checklist") && <button type="button" className="ghost" disabled={!out?.checklist} onClick={() => copy("checklist")}>{copied === "checklist" ? "Copied" : "Copy checklist"}</button>}
        <button type="button" className="ghost" disabled={!out} onClick={save}>Download .md</button>
      </div>
      {error && <div className="banner error" style={{ marginTop: ".75rem" }}>{error}</div>}
      {tab && out && (
        <div style={{ marginTop: ".75rem" }}>
          <div className="pill-row" style={{ marginBottom: ".5rem" }}>
            <button type="button" className={`badge ${tab === "prompt" ? "low" : "info"}`} onClick={() => setTab("prompt")}>Prompt for your AI coder ({out.counts.code + out.counts.info})</button>
            {can(entitlements, "fix_checklist") && <button type="button" className={`badge ${tab === "checklist" ? "low" : "info"}`} onClick={() => setTab("checklist")}>Checklist: settings and programs ({outside})</button>}
          </div>
          <textarea readOnly value={(tab === "prompt" ? out.prompt : out.checklist) || "Nothing selected for this part."}
            style={{ width: "100%", minHeight: 320, fontFamily: "ui-monospace, monospace", fontSize: ".8rem", background: "var(--bg)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, padding: ".6rem" }} />
          <p className="small muted" style={{ margin: ".35rem 0 0" }}>
            About {out.tokens.toLocaleString()} tokens for prompt and checklist together (estimated from length). Any AI coding assistant takes this easily.
          </p>
        </div>
      )}
    </div>
  );
}
