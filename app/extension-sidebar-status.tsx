"use client";

import { PlugZap } from "lucide-react";
import { useExtensionBridgeStatus } from "@/lib/client/extension-status";

export function ExtensionSidebarStatus() {
  const status = useExtensionBridgeStatus();
  const label = status.state === "loading"
    ? "Checking Extension"
    : status.connected
      ? "Extension Connected"
      : "Extension Offline";

  return <div
    className={`sidebar-extension-status ${status.state}`}
    role="status"
    aria-live="polite"
    aria-label={label}
  >
    <span className="sidebar-extension-icon" aria-hidden="true"><PlugZap /></span>
    <span className="sidebar-extension-copy">
      <strong>{label}</strong>
      <small>{status.connected ? "Bridge พร้อมใช้งาน" : status.state === "loading" ? "กำลังตรวจสอบ Bridge" : "เปิด Bridge และ Extension"}</small>
    </span>
    <i aria-hidden="true" />
  </div>;
}
