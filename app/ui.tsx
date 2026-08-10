"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  CirclePlus, Clock3, FileText, LayoutDashboard, List,
  Mars, Music2, PanelsTopLeft, ScrollText, Settings, SquarePlay,
  TimerReset, UserRound, UsersRound, Venus
} from "lucide-react";
import { ExtensionSidebarStatus } from "./extension-sidebar-status";
import { FlowAccountSidebarStatus } from "./flow-account-sidebar-status";
import { LogsModal } from "./logs-modal";

const nav = [
  { key: "dashboard", icon: LayoutDashboard, label: "Dashboard", href: "/" },
  { key: "create", icon: CirclePlus, label: "Create Project", href: "/create-project" },
  { key: "characters", icon: UserRound, label: "Characters", href: "/characters" },
  { key: "results", icon: SquarePlay, label: "Results", href: "/results" },
  { key: "devices", icon: PanelsTopLeft, label: "Device Manager", href: "/device-manager" },
  { key: "tiktok-web", icon: Music2, label: "โพสต์ TikTok Web", href: "/tiktok-web" },
  { key: "tiktok-adb", icon: Music2, label: "โพสต์ TikTok ADB", href: "/tiktok-adb" },
  { key: "history", icon: Clock3, label: "History", href: "/history", dividerBefore: true },
  { key: "settings", icon: Settings, label: "Settings", href: "/settings" },
];

export function AppShell({ active, children }: { active: string; children: ReactNode }) {
  const [logsOpen, setLogsOpen] = useState(false);
  return <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand" aria-label="Blue Viral Dashboard"><span className="brand-sprite" aria-hidden="true"></span></Link>
      <nav>
        {nav.map((item) => { const Icon = item.icon; return <Link key={item.key} href={item.href} className={`${active === item.key ? "active" : ""} ${item.dividerBefore ? "nav-spacer" : ""}`}><b><Icon size={20} strokeWidth={1.8}/></b><span>{item.label}</span></Link>})}
        <button type="button" onClick={() => setLogsOpen(true)}><b><ScrollText size={20} strokeWidth={1.8}/></b><span>Logs</span></button>
      </nav>
      <div className="sidebar-status-stack">
        <FlowAccountSidebarStatus />
        <ExtensionSidebarStatus />
      </div>
      <footer className="sidebar-footer"><small>© 2025 Blue Viral</small><small>v2.1.0</small></footer>
    </aside>
    <main>{children}</main>
    <LogsModal open={logsOpen} onClose={() => setLogsOpen(false)} />
  </div>;
}

export function StatCard({ tone, icon, label, value }: { tone: string; icon: ReactNode; label: string; value: string }) {
  return <div className="stat-card"><span className={`stat-icon ${tone}`}>{icon}</span><span><small>{label}</small><strong>{value}</strong></span></div>;
}

export const UiIcons = { FileText, List, TimerReset, UsersRound, Mars, Venus };

export function GoogleGIcon({ className = "" }: { className?: string }) {
  return <svg className={`google-g-icon ${className}`} viewBox="0 0 18 18" aria-hidden="true">
    <path fill="#4285F4" d="M17.64 9.205c0-.638-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.797 2.716v2.259h2.909c1.703-1.568 2.684-3.879 2.684-6.615Z" />
    <path fill="#34A853" d="M9 18c2.43 0 4.468-.806 5.956-2.18l-2.909-2.259c-.806.54-1.835.859-3.047.859-2.344 0-4.328-1.585-5.037-3.714H.956v2.333A9 9 0 0 0 9 18Z" />
    <path fill="#FBBC05" d="M3.963 10.706A5.42 5.42 0 0 1 3.682 9c0-.592.102-1.168.281-1.706V4.961H.956A9 9 0 0 0 0 9c0 1.452.347 2.827.956 4.039l3.007-2.333Z" />
    <path fill="#EA4335" d="M9 3.58c1.321 0 2.507.454 3.441 1.346l2.581-2.581C13.464.892 11.426 0 9 0A9 9 0 0 0 .956 4.961l3.007 2.333C4.672 5.165 6.656 3.58 9 3.58Z" />
  </svg>;
}

export function GrokLogo({ className = "" }: { className?: string }) {
  // This runtime serves public assets directly but does not provide Next's image optimizer route.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={`grok-logo ${className}`} src="/assets/grok-logo.png" width={28} height={28} alt="" aria-hidden="true" />;
}

export function ProviderBadge({ provider, large = false }: { provider: string; large?: boolean }) {
  const flow = provider === "Flow" || provider === "Google Flow";
  return <span className={`provider ${flow ? "flow" : "grok"} ${large ? "large" : ""}`}>{flow ? <><GoogleGIcon />{large || provider === "Google Flow" ? "Google Flow" : "Flow"}</> : <><GrokLogo />Grok</>}</span>;
}

export function CharacterPortrait({ id, className = "" }: { id: number; className?: string }) {
  return <span className={`portrait portrait-${id} ${className}`} aria-hidden="true"></span>;
}

export function ResultThumb({ id }: { id: number }) {
  return <div className={`result-thumb result-thumb-${id}`}><span className="select-box"></span><span className="play">▶</span></div>;
}
