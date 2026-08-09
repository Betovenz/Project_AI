"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Info, RefreshCcw } from "lucide-react";
import { ModalFrame } from "./shared-modals";

type LogRow = {
  id: string;
  projectId: string;
  projectTitle: string;
  queueItemId: string;
  sceneId: string | null;
  eventType: string;
  level: "info" | "error";
  step: string | null;
  message: string;
  errorMessage: string | null;
  provider: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
};

async function api<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const payload = await response.json() as { ok: boolean; data?: T; error?: { message?: string } };
  if (!response.ok || !payload.ok || payload.data === undefined) {
    throw new Error(payload.error?.message || "โหลด Logs ไม่สำเร็จ");
  }
  return payload.data;
}

function relativeTime(iso: string) {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "เมื่อสักครู่";
  if (minutes < 60) return `${minutes} นาทีที่แล้ว`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ชม. ที่แล้ว`;
  return `${Math.floor(hours / 24)} วันที่แล้ว`;
}

export function LogsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [mode, setMode] = useState<"general" | "dev">("general");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<{ logs: LogRow[] }>("/api/logs");
      setLogs(data.logs);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "โหลด Logs ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [open, load]);

  return <ModalFrame open={open} title="Logs" onClose={onClose} className="bv-logs-modal">
    <div className="bv-logs-toolbar">
      <div className="bv-logs-toggle">
        <button type="button" className={mode === "general" ? "active" : ""} onClick={() => setMode("general")}>ทั่วไป</button>
        <button type="button" className={mode === "dev" ? "active" : ""} onClick={() => setMode("dev")}>Dev</button>
      </div>
      <button type="button" className="bv-logs-refresh" aria-label="รีเฟรช Logs" disabled={loading} onClick={() => { setLoading(true); void load(); }}>
        <RefreshCcw className={loading ? "spin" : ""} />
      </button>
    </div>
    {error && <div className="bv-modal-error" role="alert">{error}</div>}
    <div className="bv-logs-list">
      {logs.length === 0 && !loading && <div className="bv-logs-empty">ยังไม่มี Logs การเจนวิดีโอ</div>}
      {logs.map((log) => <article key={log.id} className={`bv-logs-row ${log.level}`}>
        <span className="bv-logs-icon" aria-hidden="true">{log.level === "error" ? <AlertCircle /> : <Info />}</span>
        <div className="bv-logs-body">
          <div className="bv-logs-row-head">
            <strong>{log.message}</strong>
            <time dateTime={log.createdAt}>{relativeTime(log.createdAt)}</time>
          </div>
          <small>{log.projectTitle}{log.provider ? ` · ${log.provider === "grok" ? "Grok" : "Google Flow"}` : ""}</small>
          {mode === "dev" && <div className="bv-logs-dev">
            <div><span>Event</span><code>{log.eventType}</code></div>
            {log.step && <div><span>Step</span><code>{log.step}</code></div>}
            {log.errorMessage && <div><span>Error</span><code>{log.errorMessage}</code></div>}
            <pre>{JSON.stringify(log.detail, null, 2)}</pre>
          </div>}
        </div>
      </article>)}
    </div>
  </ModalFrame>;
}
