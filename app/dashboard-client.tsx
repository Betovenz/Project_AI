"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity, ArrowDown, ArrowRight, ArrowUp, Bell, Check, CirclePause,
  Clapperboard, FilePenLine, FileText, GripVertical, HelpCircle,
  List, LoaderCircle, MoreVertical, Play, Plus, RefreshCcw,
  Settings2, Shuffle, Sparkles, TimerReset, Trash2,
} from "lucide-react";
import { useExtensionBridgeStatus } from "@/lib/client/extension-status";
import { localBridgeFetch } from "@/lib/client/local-bridge";
import { resolveDashboardVideoSummary } from "@/lib/data/dashboard-video-summary.mjs";
import { AppShell, CharacterPortrait, ProviderBadge } from "./ui";
import { ConfirmDeleteModal, VideoModal, VideoPlayButton } from "./shared-modals";
import { DraftsModal } from "./drafts-modal";

type Provider = "google-flow" | "grok";
type VideoModel = "abra_r2v_10s" | "veo_3_1_i2v_lite";
type PersistedVideoModel = VideoModel | "abra_t2v_10s";
type Character = { id: string; name: string; referenceAssetUrl?: string | null };
type Scene = { id: string; sceneNumber: number; durationSeconds: number; status: string };
type Result = {
  id: string; projectId: string; projectTitle?: string; sceneId?: string | null; queueItemId?: string | null;
  outputUrl?: string | null; status: string; createdAt: string; provider: Provider;
  durationSeconds?: number | null;
  metadata?: { sourceImageUrl?: string; stage?: string };
};
type Project = {
  id: string; title: string; career: string; summary: string; status: string; updatedAt: string;
  videoModel?: PersistedVideoModel | null; sceneDurationSec?: number | null; sceneCount?: number | null;
  characters?: Character[]; scenes?: Scene[]; results?: Result[];
  draft?: { content?: { provider?: Provider; videoModel?: PersistedVideoModel | null; sceneDurationSec?: number | null; sceneCount?: number | null } } | null;
};
type Snapshot = { project?: Project; scenes?: Scene[]; characters?: Character[]; videoModel?: PersistedVideoModel | null; sceneDurationSec?: number | null; sceneCount?: number | null };
type QueueItem = {
  id: string; projectId: string; position: number; provider: Provider; status: string;
  startedAt?: string | null; errorMessage?: string | null; snapshot?: Snapshot;
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  const payload = await response.json() as { ok: boolean; data?: T; error?: { message?: string } };
  if (!response.ok || !payload.ok || payload.data === undefined) {
    throw new Error(payload.error?.message || "เชื่อมต่อ Blue Viral API ไม่สำเร็จ");
  }
  return payload.data;
}

const fallbackStage: Record<string, { label: string; short: string; step: number }> = {
  queued: { label: "รอคิว", short: "รอเริ่มงาน", step: 0 },
  processing: { label: "กำลังประมวลผล", short: "Process", step: 1 },
  stopped: { label: "หยุดชั่วคราว", short: "Stopped", step: 0 },
  failed: { label: "เกิดข้อผิดพลาด", short: "Failed", step: 0 },
  completed: { label: "เสร็จแล้ว", short: "Completed", step: 3 },
};

function elapsed(start?: string | null) {
  if (!start) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(start).getTime()) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function runnerStep(item: QueueItem, rows: Result[]) {
  if (item.status === "completed") return 3;
  const stages = rows.filter((result) => result.queueItemId === item.id).map((result) => result.metadata?.stage || "");
  if (stages.some((stage) => stage.startsWith("scene.video"))) return 2;
  return 1;
}

function displayProjectId(id: string) {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return String(100000 + (hash % 900000));
}

function videoDisplay(item: QueueItem | undefined, project: Project | undefined) {
  return resolveDashboardVideoSummary(item, project);
}

function portrait(project: Project | undefined, fallback: number, className = "") {
  const url = project?.characters?.[0]?.referenceAssetUrl;
  return url
    // Local runner assets are dynamic localhost URLs and intentionally bypass image optimization.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className={`bv-character-img ${className}`} src={url} alt={project?.characters?.[0]?.name || "ตัวละครหลัก"} />
    : <CharacterPortrait id={fallback} className={`bv-character-fallback ${className}`} />;
}

function formatDuration(seconds?: number | null) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "--:--";
  const total = Math.floor(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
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

function itemProgress(item: QueueItem, rows: Result[], sceneCount: number) {
  const completedScenes = rows.filter((result) => result.queueItemId === item.id && result.sceneId && result.status === "completed").length;
  if (item.status === "completed") return 100;
  return Math.min(95, Math.round((completedScenes / Math.max(sceneCount, 1)) * 90));
}

function queueTimeLabel(item: QueueItem, index: number, processingItem: QueueItem | undefined) {
  if (item.status === "processing") {
    const started = item.startedAt ? new Date(item.startedAt) : null;
    const clock = started ? `${String(started.getHours()).padStart(2, "0")}:${String(started.getMinutes()).padStart(2, "0")}` : "";
    return <><strong>{elapsed(item.startedAt)}</strong>{clock && <small>เริ่มเมื่อ {clock}</small>}</>;
  }
  if (item.status === "stopped" || item.status === "failed") return <strong>—</strong>;
  const queuePosition = processingItem ? index : index + 1;
  const estimateSec = Math.max(18, queuePosition * 18);
  return <><strong>คิวที่ {queuePosition}</strong><small>โดยประมาณ {formatDuration(estimateSec)}</small></>;
}

function TablePipelineSteps({ step, status }: { step: number; status: string }) {
  const steps = [
    { n: 1, label: "Storyboard Image" },
    { n: 2, label: "Scene Video" },
    { n: 3, label: "Finalize" },
  ];
  const currentStep = status === "queued" ? 1 : Math.min(3, Math.max(1, step));
  const currentLabel = steps[currentStep - 1].label;
  const labelTone = status === "completed" ? "done" : ["stopped", "failed"].includes(status) ? "interrupted" : "active";
  return <div className="bv-table-pipeline" aria-label={`ขั้นตอน ${currentStep}/3 ${currentLabel}`}>
    <span className={`bv-table-pipeline-label ${labelTone}`}>{currentLabel} <b>({currentStep}/3)</b></span>
    <div className="bv-table-pipeline-nodes">
      {steps.map(({ n, label }) => {
        const done = status === "completed" || currentStep > n;
        const active = (status === "processing" || status === "queued") && currentStep === n;
        const interrupted = ["stopped", "failed"].includes(status) && currentStep === n;
        return <div key={n} className={done ? "done" : active ? "active" : interrupted ? "interrupted" : "pending"} title={label}>
          <b>{done ? <Check /> : null}</b>
        </div>;
      })}
    </div>
  </div>;
}

function StatusBadge({ item, progress }: { item: QueueItem; progress: number }) {
  if (item.status === "processing") {
    return <span className="bv2-status-stack">
      <span className="bv2-status-badge processing"><LoaderCircle className="spin" />Processing</span>
      <small>{progress}%</small>
    </span>;
  }
  if (item.status === "queued") return <span className="bv2-status-badge queued">Queued</span>;
  if (item.status === "stopped") return <span className="bv2-status-badge stopped">Stopped</span>;
  if (item.status === "failed") return <span className="bv2-status-badge failed">Failed</span>;
  return <span className="bv2-status-badge completed">Completed</span>;
}

export default function DashboardClient() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const extensionStatus = useExtensionBridgeStatus();
  const extensionConnected = extensionStatus.connected;
  const [autoProvider] = useState<Provider>("google-flow");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [manageMode, setManageMode] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<QueueItem | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [selectedVideo, setSelectedVideo] = useState<Result | null>(null);
  const [draftsModalOpen, setDraftsModalOpen] = useState(false);
  const [draftDeleteCandidate, setDraftDeleteCandidate] = useState<Project | null>(null);
  const [draftDeleteError, setDraftDeleteError] = useState("");

  const load = useCallback(async () => {
    try {
      const [{ projects: rows }, { queueItems }, { results: resultRows }] = await Promise.all([
        api<{ projects: Project[] }>("/api/projects"),
        api<{ queueItems: QueueItem[] }>("/api/queue"),
        api<{ results: Result[] }>("/api/results"),
      ]);
      const wanted = rows.filter((project) => project.status === "draft" || queueItems.some((item) => item.projectId === project.id));
      const details = await Promise.all(wanted.map(async (project) => (await api<{ project: Project }>(`/api/projects/${project.id}`)).project));
      setProjects(details);
      setQueue(queueItems);
      setResults(resultRows);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "โหลดข้อมูล Dashboard ไม่สำเร็จ");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!draggedId) void load(); }, 2500);
    return () => window.clearInterval(timer);
  }, [load, draggedId]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const close = () => setMenuOpen(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, []);

  const projectMap = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const activeQueue = queue.filter((item) => ["queued", "processing", "stopped", "failed"].includes(item.status));
  const processingItem = queue.find((item) => item.status === "processing");
  const retryableQueue = queue.filter((item) => item.status === "stopped" || item.status === "failed");
  const allDrafts = projects.filter((project) => project.status === "draft");
  const drafts = allDrafts.slice(0, 4);
  const draftRows = allDrafts.map((project) => {
    const video = videoDisplay(undefined, project);
    return {
      id: project.id,
      title: project.title,
      updatedLabel: `อัปเดต ${relativeTime(project.updatedAt)} · 9:16`,
      modelLabel: `${video.label}${video.durationSec ? ` · ${video.sceneCount} ฉาก` : ""}`,
    };
  });
  const visibleResults = results.filter((result) => result.status === "completed" && result.outputUrl).slice(0, 4);
  const draftCount = projects.filter((project) => project.status === "draft").length;
  const completedCount = results.filter((result) => result.status === "completed" && result.outputUrl).length;

  const perform = async (key: string, action: () => Promise<void>, success?: string) => {
    setBusy(key); setError("");
    try {
      await action();
      if (success) setToast(success);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ทำรายการไม่สำเร็จ");
    } finally {
      setBusy("");
    }
  };

  const addDraftToQueue = async (project: Project) => {
    const provider = project.draft?.content?.provider === "grok" ? "grok" : "google-flow";
    await api("/api/queue", { method: "POST", body: JSON.stringify({ projectId: project.id, provider }) });
  };

  const queueDraftById = (id: string) => {
    const project = allDrafts.find((candidate) => candidate.id === id);
    if (project) void perform(`queue-${id}`, () => addDraftToQueue(project), "เพิ่ม Draft เข้า Queue แล้ว");
  };

  const requestDeleteDraft = (id: string) => {
    const project = allDrafts.find((candidate) => candidate.id === id);
    if (!project) return;
    setDraftDeleteError("");
    setDraftDeleteCandidate(project);
  };

  const confirmDeleteDraft = async () => {
    if (!draftDeleteCandidate || busy) return;
    const candidate = draftDeleteCandidate;
    setBusy(`delete-draft-${candidate.id}`);
    setDraftDeleteError("");
    try {
      await api(`/api/projects/${candidate.id}`, { method: "DELETE" });
      setDraftDeleteCandidate(null);
      setToast("ลบ Draft Project แล้ว");
      await load();
    } catch (reason) {
      setDraftDeleteError(reason instanceof Error ? reason.message : "ลบ Draft Project ไม่สำเร็จ");
    } finally {
      setBusy("");
    }
  };

  const persistOrder = async (items: QueueItem[]) => {
    const orderedIds = items.filter((item) => ["queued", "processing", "stopped", "failed"].includes(item.status)).map((item) => item.id);
    await api("/api/queue", { method: "PATCH", body: JSON.stringify({ orderedIds }) });
  };

  const moveQueue = async (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const current = [...activeQueue];
    const from = current.findIndex((item) => item.id === sourceId);
    const to = current.findIndex((item) => item.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = current.splice(from, 1);
    current.splice(to, 0, moved);
    const reordered = current.map((item, index) => ({ ...item, position: index + 1 }));
    setQueue((rows) => [...reordered, ...rows.filter((item) => !activeQueue.some((active) => active.id === item.id))]);
    try {
      await persistOrder(reordered);
      setToast("บันทึกลำดับ Queue ใหม่แล้ว");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "บันทึกลำดับ Queue ไม่สำเร็จ");
      await load();
    }
  };

  const moveBy = (id: string, direction: -1 | 1) => {
    const index = activeQueue.findIndex((item) => item.id === id);
    const target = activeQueue[index + direction];
    if (target) void moveQueue(id, target.id);
    setMenuOpen(null);
  };

  const removeFromQueue = (item: QueueItem) => {
    setMenuOpen(null);
    if (item.status === "processing") {
      setError("ต้องหยุด Project นี้ก่อนจึงจะลบออกจาก Queue ได้");
      return;
    }
    setDeleteError("");
    setDeleteCandidate(item);
  };

  const confirmRemoveFromQueue = async () => {
    if (!deleteCandidate || busy) return;
    const candidate = deleteCandidate;
    setBusy(`delete-${candidate.id}`);
    setDeleteError("");
    try {
      await api(`/api/queue?id=${encodeURIComponent(candidate.id)}`, { method: "DELETE" });
      setDeleteCandidate(null);
      setToast("นำ Project ออกจาก Queue แล้ว");
      await load();
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : "นำ Project ออกจาก Queue ไม่สำเร็จ");
    } finally {
      setBusy("");
    }
  };

  const autoPlay = async () => {
    await api("/api/autoplay", { method: "POST", body: JSON.stringify({ provider: autoProvider }) });
  };

  const runNext = async () => {
    if (!extensionConnected) throw new Error("Extension is not connected to Local Bridge");
    const preflightResponse = await localBridgeFetch("/api/runner/preflight", { method: "POST" });
    const preflight = await preflightResponse.json() as { ok?: boolean; data?: { ready?: boolean }; error?: string };
    if (!preflightResponse.ok || preflight.ok !== true || preflight.data?.ready !== true) {
      throw new Error(preflight.error || "Flow account/Extension preflight failed");
    }
    const { queueItem } = await api<{ queueItem: QueueItem }>("/api/queue/run", { method: "POST" });
    try {
      const response = await localBridgeFetch("/api/runner/start", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ queueItemId: queueItem.id }),
      });
      const payload = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || payload.ok !== true) throw new Error(payload.error || "Local Bridge could not start the queue runner");
    } catch (reason) {
      await api("/api/queue/events", {
        method: "POST", body: JSON.stringify({
          queueItemId: queueItem.id, type: "queue.failed",
          error: reason instanceof Error ? reason.message : "Local Bridge start failed",
        }),
      }).catch(() => undefined);
      throw reason;
    }
  };

  const stopProcessing = async () => {
    if (!processingItem) throw new Error("ไม่มี Project ที่กำลังประมวลผลให้หยุด");
    const response = await localBridgeFetch("/api/runner/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queueItemId: processingItem.id }),
    });
    const payload = await response.json() as { ok?: boolean; error?: string | { message?: string } };
    if (!response.ok || payload.ok !== true) {
      const message = typeof payload.error === "string" ? payload.error : payload.error?.message;
      throw new Error(message || "Local Bridge ไม่สามารถหยุด Queue Runner ได้");
    }
  };

  const retryAll = async () => {
    const data = await api<{ retriedCount: number }>("/api/queue/retry", { method: "POST" });
    if (data.retriedCount === 0) throw new Error("ไม่มี Project ที่หยุดหรือล้มเหลวให้ Retry");
    setToast(`ส่ง ${data.retriedCount} Project กลับเข้าคิวแล้ว`);
  };

  return <AppShell active="dashboard">
    <div className="page bv2-dashboard">
      <header className="bv2-page-head">
        <div className="bv2-title">
          <h1>Dashboard</h1>
          <p>ภาพรวมการทำงานและสถานะโปรเจกต์</p>
        </div>
        <Link className="primary big bv2-create-btn" href="/create-project"><Plus />สร้าง Project ใหม่</Link>
        <div className="bv2-topbar-actions">
          <button type="button" className="bv2-icon-btn" aria-label="การแจ้งเตือน"><Bell /><span className="bv2-badge">3</span></button>
          <button type="button" className="bv2-icon-btn" aria-label="ช่วยเหลือ"><HelpCircle /></button>
          <button type="button" className="bv2-profile-btn" aria-label="โปรไฟล์ผู้ใช้"><span>BV</span><span><strong>Blue Viral Team</strong><small>Owner</small></span></button>
        </div>
      </header>

      {error && <div className="api-notice error"><strong>ดำเนินการไม่สำเร็จ</strong><span>{error}</span><button onClick={() => setError("")}>ปิด</button></div>}
      {toast && <div className="bv2-toast"><Check />{toast}</div>}

      <div className="bv2-body-layout">
        <div className="bv2-main-column">
          <section id="queue" className={`panel bv2-queue-panel ${manageMode ? "manage" : ""}`}>
            <div className="bv2-queue-head">
              <h2>คิวงานที่กำลังดำเนินการ</h2>
              <div className="bv2-queue-actions">
                <button type="button" className="primary" disabled={Boolean(busy) || !extensionConnected || !queue.some((item) => item.status === "queued") || Boolean(processingItem)} onClick={() => void perform("run", runNext, "เริ่มประมวลผล Project แรกใน Queue แล้ว")}><Play />{busy === "run" ? "กำลังเริ่ม..." : "Run"}</button>
                {processingItem && <button type="button" className="stop" disabled={Boolean(busy)} onClick={() => void perform("stop", stopProcessing, "ส่งคำสั่งหยุด Queue Runner แล้ว")}><CirclePause />{busy === "stop" ? "กำลังหยุด..." : "Stop"}</button>}
                {retryableQueue.length > 0 && <button type="button" className="retry" disabled={Boolean(busy)} onClick={() => void perform("retry-all", retryAll)}><RefreshCcw />{busy === "retry-all" ? "กำลัง Retry..." : <>Retry All <b>{retryableQueue.length}</b></>}</button>}
                <button type="button" className="bv2-autoplay" disabled={Boolean(busy)} title={`Auto Play ด้วย ${autoProvider === "grok" ? "Grok" : "Flow"}`} onClick={() => void perform("autoplay", autoPlay, `สร้าง Project อัตโนมัติด้วย ${autoProvider === "grok" ? "Grok" : "Flow"} แล้ว`)}><Shuffle />Auto Play</button>
                <button type="button" className={manageMode ? "manage active" : "manage"} disabled={Boolean(busy)} onClick={() => setManageMode((value) => !value)}><Settings2 />จัดการคิว</button>
              </div>
            </div>
            <div className="bv2-queue-table">
              <div className="bv2-queue-columns"><span>#</span><span>Story / Project</span><span>Provider</span><span>ขั้นตอนปัจจุบัน</span><span>เวลา</span><span>สถานะ</span><span>การดำเนินการ</span></div>
              {activeQueue.length === 0 && <div className="bv2-empty-row">ยังไม่มี Project ในคิวงาน</div>}
              {activeQueue.map((item, index) => {
                const project = projectMap.get(item.projectId) || item.snapshot?.project;
                const baseInfo = fallbackStage[item.status] || fallbackStage.queued;
                const info = { ...baseInfo, step: runnerStep(item, results) };
                const canReorder = item.status !== "processing" && !busy;
                const video = videoDisplay(item, project);
                const progress = itemProgress(item, results, video.sceneCount);
                const creator = project?.characters?.[0]?.name || project?.career || "Blue Viral";
                return <div
                  className={`bv2-queue-row ${draggedId === item.id ? "dragging" : ""} ${dragOverId === item.id ? "drag-over" : ""}`}
                  key={item.id}
                  draggable={canReorder}
                  onDragStart={(event) => { if (!canReorder) { event.preventDefault(); return; } setDraggedId(item.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", item.id); }}
                  onDragOver={(event) => { if (!canReorder) return; event.preventDefault(); setDragOverId(item.id); event.dataTransfer.dropEffect = "move"; }}
                  onDrop={(event) => { event.preventDefault(); const source = event.dataTransfer.getData("text/plain") || draggedId; if (source) void moveQueue(source, item.id); setDraggedId(null); setDragOverId(null); }}
                  onDragEnd={() => { setDraggedId(null); setDragOverId(null); }}
                >
                  <span className="bv2-drag" title="ลากเพื่อเปลี่ยนลำดับ"><GripVertical />{index + 1}</span>
                  <div className="bv2-queue-story">
                    {portrait(project, (index % 6) + 1, "queue-photo")}
                    <span>
                      <strong>{project?.title || "Untitled Project"}</strong>
                      <small>{creator}</small>
                      <span className="bv2-queue-tags"><i>Long Video</i><i>9:16</i></span>
                    </span>
                  </div>
                  <ProviderBadge provider={item.provider === "grok" ? "Grok" : "Google Flow"} />
                  <TablePipelineSteps step={info.step} status={item.status} />
                  <span className="bv2-time">{queueTimeLabel(item, index, processingItem)}</span>
                  <StatusBadge item={item} progress={progress} />
                  <div className="bv2-row-menu" onPointerDown={(event) => event.stopPropagation()}>
                    <button type="button" aria-label="เมนู Queue" aria-expanded={menuOpen === item.id} disabled={Boolean(busy)} onClick={() => setMenuOpen((value) => value === item.id ? null : item.id)}><MoreVertical /></button>
                    {menuOpen === item.id && <div className="bv2-popover">
                      <button type="button" disabled={!canReorder || index === 0} onClick={() => moveBy(item.id, -1)}><ArrowUp />เลื่อนขึ้น</button>
                      <button type="button" disabled={!canReorder || index === activeQueue.length - 1} onClick={() => moveBy(item.id, 1)}><ArrowDown />เลื่อนลง</button>
                      <i />
                      <button type="button" className="delete" disabled={item.status === "processing" || busy === `delete-${item.id}`} onClick={() => removeFromQueue(item)}><Trash2 />{busy === `delete-${item.id}` ? "กำลังลบ..." : "ลบออกจากคิว"}</button>
                      {item.status === "processing" && <small>หยุดงานก่อนจึงจะลบได้</small>}
                    </div>}
                  </div>
                </div>;
              })}
            </div>
            <div className="bv2-queue-foot"><span>{activeQueue.length} Projects · ลาก <GripVertical /> เพื่อจัดลำดับ</span>{manageMode && <b><Sparkles />โหมดจัดการคิวเปิดอยู่</b>}</div>
          </section>
        </div>

        <aside className="bv2-right-rail">
          <section className="panel bv2-status-overview">
            <div className="bv2-side-head"><h2><Activity />ภาพรวมสถานะ</h2></div>
            <div className="bv2-stats-grid">
              <article className="bv2-stat-card blue">
                <FileText /><strong>{draftCount}</strong><small>ร่างโปรเจกต์</small>
                <Link href="/create-project">ดูทั้งหมด <ArrowRight /></Link>
              </article>
              <article className="bv2-stat-card violet">
                <List /><strong>{activeQueue.length}</strong><small>ในคิวงาน</small>
                <a href="#queue">ดูทั้งหมด <ArrowRight /></a>
              </article>
              <article className="bv2-stat-card green">
                <TimerReset /><strong>{completedCount}</strong><small>ผลลัพธ์เสร็จสิ้น</small>
                <Link href="/results">ดูทั้งหมด <ArrowRight /></Link>
              </article>
            </div>
          </section>

          <section className="panel bv2-drafts">
            <div className="bv2-side-head"><h2>ร่างโปรเจกต์ (Drafts)</h2><button type="button" onClick={() => setDraftsModalOpen(true)}>ดูทั้งหมด</button></div>
            <div className="bv2-draft-list">
              {drafts.length === 0 && <div className="bv2-empty-row">ยังไม่มี Draft Project</div>}
              {drafts.map((project) => {
                const video = videoDisplay(undefined, project);
                return <article key={project.id}>
                  <span className="bv2-doc"><FilePenLine /></span>
                  <div>
                    <strong>{project.title}</strong>
                    <small>อัปเดต {relativeTime(project.updatedAt)} · 9:16</small>
                    <small className="bv2-draft-model">{video.label}{video.durationSec ? ` · ${video.sceneCount} ฉาก` : ""}</small>
                  </div>
                  <div className="bv2-draft-actions">
                    <Link href={`/create-project?id=${project.id}`}><FilePenLine />แก้ไข</Link>
                    <button disabled={Boolean(busy)} onClick={() => void perform(`queue-${project.id}`, () => addDraftToQueue(project), "เพิ่ม Draft เข้า Queue แล้ว")}><Plus />คิว</button>
                  </div>
                </article>;
              })}
            </div>
          </section>

          <section className="panel bv2-results">
            <div className="bv2-side-head"><h2>ผลลัพธ์ล่าสุด</h2><Link href="/results">ดูทั้งหมด <ArrowRight /></Link></div>
            <div className="bv2-result-grid">
              {visibleResults.length === 0 && <div className="bv2-empty-results"><Clapperboard /><span>วิดีโอที่สร้างเสร็จจะแสดงที่นี่</span></div>}
              {visibleResults.map((result, index) => {
                const project = projectMap.get(result.projectId);
                return <article key={result.id}>
                  <div className="bv2-result-media">
                    {result.outputUrl
                      ? <video src={result.outputUrl} poster={result.metadata?.sourceImageUrl} preload="metadata" muted />
                      : portrait(project, (index % 6) + 1)}
                    {result.outputUrl && <VideoPlayButton label={`เล่นวิดีโอ ${result.projectTitle || project?.title || "Project"}`} onClick={() => setSelectedVideo(result)} />}
                    <small>{formatDuration(result.durationSeconds)}</small>
                  </div>
                  <div className="bv2-result-meta">
                    <strong>{result.projectTitle || project?.title || "Untitled Project"}</strong>
                    <span className="bv2-completed-badge"><Check />Completed</span>
                  </div>
                </article>;
              })}
            </div>
          </section>
        </aside>
      </div>
      <ConfirmDeleteModal
        open={Boolean(deleteCandidate)}
        title="นำ Project ออกจาก Queue"
        itemName={deleteCandidate ? projectMap.get(deleteCandidate.projectId)?.title || deleteCandidate.snapshot?.project?.title || `Project ${displayProjectId(deleteCandidate.projectId)}` : ""}
        description="Project จะกลับไปอยู่ใน Draft และข้อมูลต้นฉบับจะไม่ถูกลบ"
        pending={Boolean(deleteCandidate && busy === `delete-${deleteCandidate.id}`)}
        error={deleteError}
        onCancel={() => { if (!busy) { setDeleteCandidate(null); setDeleteError(""); } }}
        onConfirm={() => void confirmRemoveFromQueue()}
      />
      <VideoModal
        open={Boolean(selectedVideo?.outputUrl)}
        source={selectedVideo?.outputUrl || ""}
        poster={selectedVideo?.metadata?.sourceImageUrl}
        projectTitle={selectedVideo?.projectTitle || projectMap.get(selectedVideo?.projectId || "")?.title || "Final Video"}
        projectId={selectedVideo?.projectId || ""}
        onClose={() => setSelectedVideo(null)}
      />
      <DraftsModal
        open={draftsModalOpen}
        onClose={() => setDraftsModalOpen(false)}
        drafts={draftRows}
        busy={busy}
        onQueue={queueDraftById}
        onDelete={requestDeleteDraft}
      />
      <ConfirmDeleteModal
        open={Boolean(draftDeleteCandidate)}
        title="ลบ Draft Project"
        itemName={draftDeleteCandidate?.title || ""}
        description="การลบนี้ถาวรและไม่สามารถกู้คืนได้ ข้อมูลร่างโปรเจกต์ทั้งหมดจะถูกลบออกจากระบบ"
        pending={Boolean(draftDeleteCandidate && busy === `delete-draft-${draftDeleteCandidate.id}`)}
        error={draftDeleteError}
        onCancel={() => { if (!busy) { setDraftDeleteCandidate(null); setDraftDeleteError(""); } }}
        onConfirm={() => void confirmDeleteDraft()}
      />
    </div>
  </AppShell>;
}
