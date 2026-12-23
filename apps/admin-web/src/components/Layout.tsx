import { useState } from "react";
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

const COLLAPSE_KEY = "uh.nav.honeypotCollapsed";

function readCollapsed(): boolean {
  try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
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
  const [collapsed, setCollapsed] = useState(readCollapsed);
  // An open honeypot page always shows its group, whatever the remembered state.
  const honeypotOpen = !collapsed || area === "honeypot";

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0"); } catch { /* private mode: not remembered */ }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">uHoney Console</div>

        <section className="nav-group area-detection">
          <div className="nav-group-head">
            <span className="nav-group-title">Agent detection</span>
          </div>
          <div className="nav-group-blurb">{AREA_INFO.detection.blurb}</div>
          <NavGroup items={DETECTION_NAV} badgeOn="/merchants" />
        </section>

        <section className="nav-group area-honeypot">
          <button type="button" className="nav-group-head toggle" onClick={toggle} aria-expanded={honeypotOpen} disabled={area === "honeypot"}>
            <span className="nav-group-title">Honeypot</span>
            <span className="chevron" aria-hidden>{honeypotOpen ? "▾" : "▸"}</span>
          </button>
          <div className="nav-group-blurb">{AREA_INFO.honeypot.blurb}</div>
          {honeypotOpen && <NavGroup items={HONEYPOT_NAV} />}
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
