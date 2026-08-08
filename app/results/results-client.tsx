"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell, ProviderBadge } from "../ui";
import { Play, Trash2 } from "lucide-react";
import { resultPresentation } from "@/lib/client/result-status.mjs";
import { resultVideoModelLabel } from "@/lib/data/result-video-settings.mjs";
import { ConfirmDeleteModal, StatusToast, VideoModal, VideoPlayButton } from "../shared-modals";

type ResultRow = {
  id: string;
  projectId: string;
  projectTitle: string;
  provider: "google-flow" | "grok";
  status: string;
  outputUrl?: string | null;
  durationSeconds?: number | null;
  videoModel?: "abra_r2v_10s" | "veo_3_1_i2v_lite" | null;
  sceneDurationSec?: number | null;
  errorMessage?: string | null;
  queueStatus?: string | null;
  createdAt: string;
  metadata?: { filename?: string | null; sourceImageUrl?: string | null };
};

function formatDuration(seconds?: number | null) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "--:--";
  const total = Math.floor(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function api<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const payload = await response.json() as { ok: boolean; data?: T; error?: { message?: string } };
  if (!response.ok || !payload.ok || !payload.data) throw new Error(payload.error?.message || "โหลดผลลัพธ์ไม่สำเร็จ");
  return payload.data;
}

export default function ResultsClient() {
  const [results, setResults] = useState<ResultRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState("");
  const [deleteCandidate, setDeleteCandidate] = useState<ResultRow | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [selectedVideo, setSelectedVideo] = useState<ResultRow | null>(null);
  const [toast, setToast] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<{ results: ResultRow[] }>("/api/results");
      setResults(data.results);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "โหลดผลลัพธ์ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const remove = (item: ResultRow) => {
    setDeleteError("");
    setDeleteCandidate(item);
  };

  const confirmRemove = async () => {
    if (!deleteCandidate || deletingId) return;
    const candidate = deleteCandidate;
    setDeletingId(candidate.id); setDeleteError("");
    try {
      await api(`/api/results?id=${encodeURIComponent(candidate.id)}`, { method: "DELETE" });
      setDeleteCandidate(null);
      setToast(`ลบวิดีโอ “${candidate.projectTitle}” แล้ว`);
      await load();
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : "ลบผลลัพธ์ไม่สำเร็จ");
    } finally {
      setDeletingId("");
    }
  };

  return <AppShell active="results"><div className="page results-page">
    <header className="page-head"><div><h1>Results</h1><p>วิดีโอที่ได้รับกลับจาก Google Flow</p></div><div className="total-videos"><Play size={18} /> วิดีโอพร้อมใช้&nbsp; {results.filter((item) => resultPresentation(item).playable).length}</div></header>
    {error && <div className="api-notice error"><strong>โหลดผลลัพธ์ไม่สำเร็จ</strong><span>{error}</span><button onClick={() => void load()}>ลองใหม่</button></div>}
    <StatusToast message={toast} onClose={() => setToast("")} />
    {loading && results.length === 0 ? <section className="panel results-empty" aria-live="polite"><Play /><h2>กำลังโหลดผลลัพธ์...</h2></section>
      : results.length === 0 ? <section className="panel results-empty"><Play /><h2>ยังไม่มีวิดีโอผลลัพธ์สุดท้าย</h2><p>วิดีโอจะปรากฏเมื่อ Queue Runner รวม Final ของโปรเจกต์สำเร็จ</p></section>
        : <section className="results-grid">{results.map((item) => {
          const presentation = resultPresentation(item);
          return <article className={`result-card panel result-state-${presentation.tone}`} key={item.id}>
            <div className="real-result-thumb">{presentation.playable
              ? <><video src={item.outputUrl || undefined} poster={item.metadata?.sourceImageUrl || undefined} muted preload="metadata" /><VideoPlayButton label={`เล่นวิดีโอ ${item.projectTitle}`} onClick={() => setSelectedVideo(item)} /></>
              : <div><Play /><span>{presentation.label}</span><small>{presentation.detail}</small></div>}
              <span className="duration">{formatDuration(item.durationSeconds)}</span>
            </div>
            <div className="result-meta"><h3>{item.projectTitle}</h3><p>Project ID: &nbsp;{item.projectId}</p>
              <p className="result-video-model"><strong>{resultVideoModelLabel(item.videoModel, item.provider)}</strong><span>{item.sceneDurationSec ? `${item.sceneDurationSec} วินาทีต่อฉาก` : "ระยะเวลาตามผู้ให้บริการ"}</span></p>
              {presentation.tone !== "completed" && <p className="result-error" role="status">{presentation.detail}</p>}
              <div><ProviderBadge provider={item.provider === "grok" ? "Grok" : "Google Flow"} /><button className="danger-icon" disabled={deletingId === item.id} aria-label={deletingId === item.id ? "กำลังลบผลลัพธ์" : `ลบผลลัพธ์ ${item.projectTitle}`} onClick={() => remove(item)}><Trash2 /></button></div>
              <small>{new Date(item.createdAt).toLocaleString("th-TH")}</small>
            </div>
          </article>;
        })}</section>}
    <ConfirmDeleteModal
      open={Boolean(deleteCandidate)}
      title="ลบวิดีโอ Final"
      itemName={deleteCandidate?.projectTitle || "วิดีโอผลลัพธ์"}
      description={`Project ID ${deleteCandidate?.projectId || "—"} · Project ต้นฉบับจะไม่ถูกลบ`}
      pending={Boolean(deleteCandidate && deletingId === deleteCandidate.id)}
      error={deleteError}
      onCancel={() => { if (!deletingId) { setDeleteCandidate(null); setDeleteError(""); } }}
      onConfirm={() => void confirmRemove()}
    />
    <VideoModal
      open={Boolean(selectedVideo?.outputUrl)}
      source={selectedVideo?.outputUrl || ""}
      poster={selectedVideo?.metadata?.sourceImageUrl || undefined}
      projectTitle={selectedVideo?.projectTitle || "Final Video"}
      projectId={selectedVideo?.projectId || ""}
      onClose={() => setSelectedVideo(null)}
    />
  </div></AppShell>;
}
