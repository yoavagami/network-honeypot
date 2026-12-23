import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A label with an explanation. Opens on click or tap (and Enter/Space); with `hover`, also when the pointer
 * rests on the small (i) icon itself (not the whole label). A click pins it open. Closes on Escape, a click elsewhere, scroll, or leaving it (unless pinned).
 * Unlike a title tooltip it works on touch and keyboard, and it never triggers a row link.
 * Fixed to the viewport, so panels that scroll sideways (tables) don't clip it.
 */
export function InfoTip({ label, children, width = 300, hover = false, block = false, icon = true }: {
  label: ReactNode; children: ReactNode; width?: number; hover?: boolean;
  /** The trigger fills its container (for whole cards). */
  block?: boolean;
  icon?: boolean;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const id = useId();
  const open = pos !== null;
  const w = () => Math.min(width, window.innerWidth - 16);
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    // Prefer below; go above when there is clearly more room there.
    const top = below < 260 && r.top > below ? Math.max(8, r.top - 6) : r.bottom + 6;
    setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - w() - 8)) });
  };
  const close = () => { setPos(null); setPinned(false); };
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: Event) => {
      if (e instanceof KeyboardEvent) { if (e.key === "Escape") { close(); btn.current?.focus(); } return; }
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onDoc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onDoc);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [open]);
  const enter = () => { if (!hover) return; clearTimeout(timer.current); if (!open) timer.current = setTimeout(place, 150); };
  const leave = () => { if (!hover) return; clearTimeout(timer.current); if (!pinned) timer.current = setTimeout(() => setPos(null), 250); };
  // Above the trigger: anchor the bottom edge with a transform so the height doesn't matter.
  const above = pos && btn.current ? pos.top < btn.current.getBoundingClientRect().top : false;
  return (
    <span className={`infotip${block ? " block" : ""}`} ref={ref}>
      <button type="button" ref={btn} className="infotip-trigger" aria-expanded={open} aria-controls={id}
        onClick={(e) => { e.stopPropagation(); if (open && pinned) close(); else { if (!open) place(); setPinned(true); } }}>
        {label}{icon && <span className="infotip-icon" aria-hidden="true" onMouseEnter={enter} onMouseLeave={leave}>i</span>}
      </button>
      {pos && (
        <span id={id} role="note" className="infotip-pop" onMouseEnter={enter} onMouseLeave={leave}
          style={{ width: w(), top: pos.top, left: pos.left, transform: above ? "translateY(-100%)" : undefined, maxHeight: "70vh", overflowY: "auto" }}>
          {children}
        </span>
      )}
    </span>
  );
}
