import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { SiteAlertBadge } from "./SiteAlertBadge.js";

type NavItem = { to: string; label: string; end?: boolean };
type Area = "detection" | "honeypot" | "admin";

/**
 * Two products share this console:
 * - Agent detection: the merchant-facing product (is a shop visitor an AI agent?). Primary.
 * - Honeypot: the original decoy site and its threat observation. Secondary.
 */
const DETECTION_NAV: NavItem[] = [
  { to: "/", label: "Overview", end: true },
  { to: "/merchants", label: "Merchants" },
  { to: "/merchant-traffic", label: "Traffic & orders" },
  { to: "/test-runs", label: "Test runs" },
  { to: "/training-data", label: "Training data" },
  { to: "/readiness", label: "Agent readiness" },
  // Every admin sees it; only a superadmin can change the switches (the API enforces it).
  { to: "/settings/ml", label: "ML model settings" },
];

const HONEYPOT_NAV: NavItem[] = [
  { to: "/honeypot", label: "Overview", end: true },
  { to: "/honeypot/agents", label: "Agent visits" },
  { to: "/honeypot/live", label: "Live stream" },
  { to: "/honeypot/requests", label: "Requests" },
  { to: "/honeypot/actors", label: "Actors" },
  { to: "/honeypot/detections", label: "Detections" },
  { to: "/honeypot/alerts", label: "Alerts" },
  { to: "/honeypot/canaries", label: "Canaries" },
  { to: "/honeypot/vulnerabilities", label: "Vulnerabilities" },
  { to: "/honeypot/geography", label: "Geography" },
  { to: "/honeypot/first-contact", label: "First contact" },
  { to: "/honeypot/search", label: "Search" },
];

// Only rendered for superadmins. Hiding the link is convenience; the real gate is the API's 404.
const SUPERADMIN_NAV: NavItem[] = [
  { to: "/access-log", label: "Access log" },
  { to: "/accounts", label: "Accounts" },
];

const AREA_INFO: Record<Area, { name: string; blurb: string }> = {
  detection: { name: "Agent detection", blurb: "Is this visitor to a merchant's shop an AI agent?" },
  honeypot: { name: "Honeypot", blurb: "Who is attacking our decoy site?" },
  admin: { name: "Administration", blurb: "Console access and audit." },
};

export function areaOf(pathname: string): Area {
  if (pathname === "/honeypot" || pathname.startsWith("/honeypot/")) return "honeypot";
  if (pathname.startsWith("/access-log") || pathname.startsWith("/accounts")) return "admin";
  return "detection";
}

/** Each group's open/closed state, remembered per browser. (The honeypot key predates the detection one.) */
const COLLAPSE_KEYS = { detection: "uh.nav.detectionCollapsed", honeypot: "uh.nav.honeypotCollapsed" } as const;
type Group = keyof typeof COLLAPSE_KEYS;

function readCollapsed(group: Group): boolean {
  try { return localStorage.getItem(COLLAPSE_KEYS[group]) === "1"; } catch { return false; }
}
function writeCollapsed(group: Group, value: boolean) {
  try { localStorage.setItem(COLLAPSE_KEYS[group], value ? "1" : "0"); } catch { /* private mode: not remembered */ }
}

function GroupHead({ title, open, onToggle }: { title: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="nav-group-head toggle" onClick={onToggle} aria-expanded={open} title={open ? `Collapse ${title}` : `Expand ${title}`}>
      <span className="nav-group-title">{title}</span>
      <span className="chevron" aria-hidden>{open ? "▾" : "▸"}</span>
    </button>
  );
}

function NavGroup({ items, badgeOn }: { items: NavItem[]; badgeOn?: string }) {
  return (
    <nav>
      {items.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? "active" : "")}>
          {item.label}
          {item.to === badgeOn && <SiteAlertBadge />}
        </NavLink>
      ))}
    </nav>
  );
}

export function Layout() {
  const { username, role, logout } = useAuth();
  const { pathname } = useLocation();
  const area = areaOf(pathname);
  const [collapsed, setCollapsed] = useState<Record<Group, boolean>>(() => ({ detection: readCollapsed("detection"), honeypot: readCollapsed("honeypot") }));

  function setGroup(group: Group, value: boolean) {
    setCollapsed((c) => ({ ...c, [group]: value }));
    writeCollapsed(group, value);
  }

  // Moving into an area opens its group once, so the page you're on is visible in the menu.
  // After that the buttons always work: you can collapse the group you're in.
  const lastArea = useRef(area);
  useEffect(() => {
    if (lastArea.current !== area && (area === "detection" || area === "honeypot") && collapsed[area]) setGroup(area, false);
    lastArea.current = area;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">uHoney Console</div>

        <section className="nav-group area-detection">
          <GroupHead title="Agent detection" open={!collapsed.detection} onToggle={() => setGroup("detection", !collapsed.detection)} />
          <div className="nav-group-blurb">{AREA_INFO.detection.blurb}</div>
          {!collapsed.detection && <NavGroup items={DETECTION_NAV} badgeOn="/merchants" />}
        </section>

        <section className="nav-group area-honeypot">
          <GroupHead title="Honeypot" open={!collapsed.honeypot} onToggle={() => setGroup("honeypot", !collapsed.honeypot)} />
          <div className="nav-group-blurb">{AREA_INFO.honeypot.blurb}</div>
          {!collapsed.honeypot && <NavGroup items={HONEYPOT_NAV} />}
        </section>

        {role === "superadmin" && (
          <section className="nav-group area-admin">
            <NavGroup items={SUPERADMIN_NAV} />
          </section>
        )}

        <div className="footer">
          <div style={{ marginBottom: ".5rem" }}>{username}</div>
          <button onClick={() => void logout()}>Sign out</button>
        </div>
      </aside>
      <div className={`main area-${area}`}>
        <div className="area-bar">
          <span className={`area-chip area-${area}`}>{AREA_INFO[area].name}</span>
          <span className="muted small">{AREA_INFO[area].blurb}</span>
        </div>
        <Outlet />
      </div>
    </div>
  );
}
