"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import {
  Bot, CalendarClock, CheckCircle2, CircleAlert, FileVideo2, Globe2,
  ListPlus, LoaderCircle, LockKeyhole, Play, RefreshCw, ScrollText, Search,
  ShieldCheck, Square, Trash2, Upload, UserRound, X,
} from "lucide-react";
import { localBridgeFetch } from "@/lib/client/local-bridge";
import { AppShell } from "../ui";
import styles from "./tiktok-web.module.css";

type ResultMetadata = Record<string, unknown>;
type ResultRow = {
  id: string;
  projectTitle: string;
  projectCareer?: string | null;
  projectSummary?: string | null;
  outputUrl?: string | null;
  durationSeconds?: number | null;
  status: string;
  metadata?: ResultMetadata | null;
};

type Clip = {
  id: string;
  label: string;
  mediaUrl: string;
  source: "result" | "upload";
  caption: string;
  suggestedCaption: string;
  suggestedHashtags: string[];
};

type TikTokAccount = {
  installId: string;
  profileLabel: string;
  uniqueId: string;
  nickname: string;
  avatar: string;
  loginState: "signed_in" | "signed_out" | "unknown" | "offline";
  connected: boolean;
  scannedAt: string;
  extensionVersion?: string | null;
};

type DisclosureSettings = {
  aiLabel: boolean;
  disclose: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
};

type PublishMode = "prepare" | "post" | "schedule";
type JobStatus = "queued" | "publishing" | "done" | "failed" | "stopped";

type PostJob = {
  id: string;
  label: string;
  mediaUrl: string;
  caption: string;
  hashtags: string[];
  finalize: PublishMode;
  scheduleAt: string;
  account: TikTokAccount | null;
  settings: DisclosureSettings;
  status: JobStatus;
  error: string;
  result?: { prepared?: boolean; posted?: boolean; scheduled?: boolean; steps?: string[]; note?: string } | null;
};

type TikTokStatus = {
  bridgeConnected: boolean;
  extensionVersion: string | null;
  profileLabel: string | null;
  loginState: "signed_in" | "signed_out" | "unknown" | "offline";
  ready: boolean;
};

type TikTokLog = {
  id: string;
  at: string;
  level: "info" | "warn" | "error";
  stage: string;
  message: string;
  metadata?: Record<string, string>;
};

const JOBS_KEY = "blue-viral.tiktok-web.jobs.v2";
const SETTINGS_KEY = "blue-viral.tiktok-web.settings.v2";
const EMPTY_DISCLOSURE: DisclosureSettings = { aiLabel: false, disclose: false, yourBrand: false, brandedContent: false };

function id(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 9)}`;
}

function errorMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;
  const value = payload as { error?: string | { message?: string }; message?: string };
  if (typeof value.error === "string") return value.error;
  if (value.error && typeof value.error === "object" && typeof value.error.message === "string") return value.error.message;
  return typeof value.message === "string" ? value.message : fallback;
}

function parseHashtags(value: string | string[]) {
  const seen = new Set<string>();
  const values = Array.isArray(value) ? value : value.split(/[\s,]+/);
  return values
    .map((tag) => String(tag || "").replace(/^#/, "").trim().replace(/\s+/g, ""))
    .filter((tag) => {
      const key = tag.toLocaleLowerCase();
      if (!tag || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 30);
}

function metadataText(metadata: ResultMetadata | null | undefined, keys: string[]) {
  for (const key of keys) {
    const value = metadata?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function metadataTags(metadata: ResultMetadata | null | undefined) {
  for (const key of ["tiktokHashtags", "hashtags", "socialHashtags", "tags"]) {
    const value = metadata?.[key];
    if (Array.isArray(value)) return parseHashtags(value.map(String));
    if (typeof value === "string" && value.trim()) return parseHashtags(value);
  }
  return [];
}

function suggestFromResult(result: ResultRow) {
  const explicitCaption = metadataText(result.metadata, ["tiktokCaption", "socialCaption", "caption", "postCaption"]);
  const summary = String(result.projectSummary || "").trim();
  const caption = explicitCaption || summary || result.projectTitle;
  const explicitTags = metadataTags(result.metadata);
  const careerTag = String(result.projectCareer || "").replace(/[^\p{L}\p{N}_]+/gu, "");
  const titleTag = result.projectTitle.replace(/[^\p{L}\p{N}_]+/gu, "").slice(0, 40);
  return {
    caption,
    hashtags: explicitTags.length ? explicitTags : parseHashtags([careerTag, titleTag, "BlueViral"]),
  };
}

function addMinutes(value: string, minutes: number) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const next = new Date(time + minutes * 60_000);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:${pad(next.getMinutes())}`;
}

function modeLabel(mode: PublishMode) {
  if (mode === "post") return "โพสต์ทันที";
  if (mode === "schedule") return "ตั้งเวลา";
  return "เตรียมไว้ตรวจสอบ";
}

function statusLabel(status: JobStatus) {
  return ({ queued: "รอทำ", publishing: "กำลังทำ", done: "สำเร็จ", failed: "ไม่สำเร็จ", stopped: "หยุดแล้ว" })[status];
}

function accountLabel(account: TikTokAccount | null) {
  if (!account) return "รอเลือกบัญชีก่อน Run";
  return account.uniqueId ? `@${account.uniqueId}` : account.nickname || account.profileLabel;
}

export default function TikTokWebClient() {
  const [results, setResults] = useState<ResultRow[]>([]);
  const [jobs, setJobs] = useState<PostJob[]>([]);
  const [accounts, setAccounts] = useState<TikTokAccount[]>([]);
  const [selectedInstallId, setSelectedInstallId] = useState("");
  const [accountSearch, setAccountSearch] = useState("");
  const [mode, setMode] = useState<PublishMode>("prepare");
  const [autoThink, setAutoThink] = useState(true);
  const [hashtags, setHashtags] = useState("");
  const [defaultCaption, setDefaultCaption] = useState("");
  const [scheduleAt, setScheduleAt] = useState("");
  const [scheduleGap, setScheduleGap] = useState(60);
  const [disclosure, setDisclosure] = useState<DisclosureSettings>(EMPTY_DISCLOSURE);
  const [status, setStatus] = useState<TikTokStatus | null>(null);
  const [logs, setLogs] = useState<TikTokLog[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loadingResults, setLoadingResults] = useState(true);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [running, setRunning] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const stopRequested = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const selectedAccount = useMemo(
    () => accounts.find((account) => account.installId === selectedInstallId) || null,
    [accounts, selectedInstallId],
  );
  const filteredAccounts = useMemo(() => {
    const query = accountSearch.trim().toLocaleLowerCase();
    if (!query) return accounts;
    return accounts.filter((account) => [account.uniqueId, account.nickname, account.profileLabel]
      .some((value) => value.toLocaleLowerCase().includes(query)));
  }, [accountSearch, accounts]);

  const loadResults = useCallback(async () => {
    setLoadingResults(true);
    try {
      const response = await fetch("/api/results", { cache: "no-store" });
      const payload = await response.json() as { ok?: boolean; data?: { results?: ResultRow[] } };
      if (!response.ok || !payload.ok) throw new Error("โหลด Results ไม่สำเร็จ");
      setResults((payload.data?.results || []).filter((row) => row.status === "completed" && row.outputUrl));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "โหลด Results ไม่สำเร็จ");
    } finally {
      setLoadingResults(false);
    }
  }, []);

  const loadAccounts = useCallback(async (refresh = false) => {
    setLoadingAccounts(true);
    try {
      const response = await localBridgeFetch(`/api/tiktok/accounts${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const payload = await response.json() as { ok?: boolean; error?: unknown; data?: { accounts?: TikTokAccount[] } };
      const rows = payload.data?.accounts || [];
      setAccounts(rows);
      setSelectedInstallId((current) => rows.some((row) => row.installId === current)
        ? current
        : rows.find((row) => row.connected && row.loginState === "signed_in")?.installId || "");
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload, "โหลดบัญชี TikTok ไม่สำเร็จ"));
      if (refresh) setNotice(`สแกนพบ ${rows.length} บัญชี/โปรไฟล์ TikTok`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "โหลดบัญชี TikTok ไม่สำเร็จ");
    } finally {
      setLoadingAccounts(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const response = await localBridgeFetch("/api/tiktok/post-web/status", { cache: "no-store" });
      const payload = await response.json() as { ok?: boolean; data?: TikTokStatus };
      if (!response.ok || !payload.ok || !payload.data) throw new Error("อ่านสถานะ TikTok ไม่สำเร็จ");
      setStatus(payload.data);
    } catch {
      setStatus({ bridgeConnected: false, extensionVersion: null, profileLabel: null, loginState: "offline", ready: false });
    }
  }, []);

  const loadLogs = useCallback(async () => {
    try {
      const response = await localBridgeFetch("/api/tiktok/post-web/logs?limit=200", { cache: "no-store" });
      const payload = await response.json() as { ok?: boolean; data?: { logs?: TikTokLog[] } };
      if (response.ok && payload.ok) setLogs(payload.data?.logs || []);
    } catch {
      // The connection banner already communicates Bridge availability.
    }
  }, []);

  useEffect(() => {
    try {
      const savedJobs = JSON.parse(localStorage.getItem(JOBS_KEY) || "[]");
      const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      /* eslint-disable react-hooks/set-state-in-effect */
      if (Array.isArray(savedJobs)) setJobs(savedJobs.map((job) => job.status === "publishing" ? { ...job, status: "stopped" } : job));
      if (["prepare", "post", "schedule"].includes(settings.mode)) setMode(settings.mode);
      if (typeof settings.autoThink === "boolean") setAutoThink(settings.autoThink);
      if (typeof settings.hashtags === "string") setHashtags(settings.hashtags);
      if (typeof settings.defaultCaption === "string") setDefaultCaption(settings.defaultCaption);
      if (typeof settings.scheduleAt === "string") setScheduleAt(settings.scheduleAt);
      if (Number.isFinite(Number(settings.scheduleGap))) setScheduleGap(Number(settings.scheduleGap));
      if (settings.disclosure && typeof settings.disclosure === "object") setDisclosure({ ...EMPTY_DISCLOSURE, ...settings.disclosure });
      if (typeof settings.selectedInstallId === "string") setSelectedInstallId(settings.selectedInstallId);
      setHydrated(true);
      /* eslint-enable react-hooks/set-state-in-effect */
    } catch {
      setHydrated(true);
    }
    void loadResults();
    void loadAccounts(false);
    void refreshStatus();
  }, [loadAccounts, loadResults, refreshStatus]);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(JOBS_KEY, JSON.stringify(jobs));
  }, [jobs, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      mode, autoThink, hashtags, defaultCaption, scheduleAt, scheduleGap, disclosure, selectedInstallId,
    }));
  }, [autoThink, defaultCaption, disclosure, hashtags, hydrated, mode, scheduleAt, scheduleGap, selectedInstallId]);
  useEffect(() => {
    if (!showLogs && !running) return;
    const initial = window.setTimeout(() => void loadLogs(), 0);
    const timer = window.setInterval(() => void loadLogs(), 2_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [loadLogs, running, showLogs]);

  const counts = useMemo(() => ({
    total: jobs.length,
    done: jobs.filter((job) => job.status === "done").length,
    failed: jobs.filter((job) => ["failed", "stopped"].includes(job.status)).length,
  }), [jobs]);

  function addResult(result: ResultRow, queuedAt: number) {
    if (!result.outputUrl) return;
    const suggestion = suggestFromResult(result);
    enqueueClips([{
      id: id("result"),
      label: result.projectTitle,
      mediaUrl: result.outputUrl || "",
      source: "result",
      caption: "",
      suggestedCaption: suggestion.caption,
      suggestedHashtags: suggestion.hashtags,
    }], queuedAt);
  }

  async function uploadFiles(files: FileList | null, queuedAt: number) {
    if (!files?.length || uploading) return;
    if (!queueSettingsValid(files.length, queuedAt)) return;
    setUploading(true); setError(""); setNotice("");
    try {
      const uploaded: Clip[] = [];
      for (const file of Array.from(files)) {
        if (!file.type.startsWith("video/") && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) {
          throw new Error(`ไฟล์ “${file.name}” ไม่ใช่วิดีโอที่รองรับ`);
        }
        const response = await localBridgeFetch("/api/tiktok/upload", {
          method: "POST",
          headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
          body: file,
        });
        const payload = await response.json() as { ok?: boolean; data?: { mediaUrl?: string } };
        if (!response.ok || !payload.ok || !payload.data?.mediaUrl) throw new Error(errorMessage(payload, `อัปโหลด “${file.name}” ไม่สำเร็จ`));
        uploaded.push({
          id: id("upload"), label: file.name, mediaUrl: payload.data?.mediaUrl || "", source: "upload",
          caption: "", suggestedCaption: file.name.replace(/\.[^.]+$/, ""), suggestedHashtags: ["BlueViral"],
        });
      }
      enqueueClips(uploaded, queuedAt);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "อัปโหลดวิดีโอไม่สำเร็จ");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function refreshOneAccount(installId: string) {
    setLoadingAccounts(true); setError("");
    try {
      const response = await localBridgeFetch("/api/tiktok/accounts/profile", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ installId }),
      });
      const payload = await response.json() as { ok?: boolean; data?: { accounts?: TikTokAccount[] } };
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload, "รีเฟรชบัญชี TikTok ไม่สำเร็จ"));
      setAccounts(payload.data?.accounts || []);
      setNotice("รีเฟรชบัญชี TikTok แล้ว");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "รีเฟรชบัญชี TikTok ไม่สำเร็จ");
    } finally {
      setLoadingAccounts(false);
    }
  }

  async function removeAccount(account: TikTokAccount) {
    if (!window.confirm(`ลบบัญชี ${accountLabel(account)} ออกจากรายการในเครื่องหรือไม่?`)) return;
    setLoadingAccounts(true); setError("");
    try {
      const response = await localBridgeFetch("/api/tiktok/accounts/delete", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account }),
      });
      const payload = await response.json() as { ok?: boolean; data?: { accounts?: TikTokAccount[] } };
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload, "ลบบัญชี TikTok ไม่สำเร็จ"));
      const rows = payload.data?.accounts || [];
      setAccounts(rows);
      if (selectedInstallId === account.installId) setSelectedInstallId("");
      setNotice("ลบบัญชีออกจาก cache แล้ว สามารถสแกนใหม่ได้ภายหลัง");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ลบบัญชี TikTok ไม่สำเร็จ");
    } finally {
      setLoadingAccounts(false);
    }
  }

  function queueSettingsValid(clipCount: number, now: number) {
    if (disclosure.disclose && !disclosure.yourBrand && !disclosure.brandedContent) {
      setError("Content disclosure ต้องเลือก Your brand หรือ Branded content อย่างน้อยหนึ่งรายการ");
      return false;
    }
    if (mode === "schedule") {
      const first = Date.parse(scheduleAt);
      const existingScheduled = jobs.filter((job) => job.finalize === "schedule").length;
      const last = first + Math.max(0, existingScheduled + clipCount - 1) * scheduleGap * 60_000;
      if (!Number.isFinite(first) || first < now + 20 * 60_000 || last > now + 10 * 24 * 60 * 60_000) {
        setError("เวลาตั้งโพสต์ต้องล่วงหน้าอย่างน้อย 20 นาที และไม่เกิน 10 วัน");
        return false;
      }
    }
    return true;
  }

  function enqueueClips(queuedClips: Clip[], queuedAt: number) {
    if (!queuedClips.length || !queueSettingsValid(queuedClips.length, queuedAt)) return;
    const defaultTags = parseHashtags(hashtags);
    const scheduleOffset = jobs.filter((job) => job.finalize === "schedule").length;
    const next = queuedClips.map((clip, index): PostJob => ({
      id: id("tiktok"),
      label: clip.label,
      mediaUrl: clip.mediaUrl,
      caption: (clip.caption || (autoThink ? clip.suggestedCaption : "") || defaultCaption).trim(),
      hashtags: parseHashtags([...(autoThink ? clip.suggestedHashtags : []), ...defaultTags]),
      finalize: mode,
      scheduleAt: mode === "schedule" ? addMinutes(scheduleAt, scheduleGap * (scheduleOffset + index)) : "",
      account: selectedAccount ? { ...selectedAccount } : null,
      settings: { ...disclosure },
      status: "queued",
      error: "",
      result: null,
    }));
    setJobs((current) => [...current, ...next]);
    setError("");
    setNotice(selectedAccount
      ? `เพิ่ม ${next.length} งานเข้า Queue Post แล้ว และล็อกไว้ที่ ${accountLabel(selectedAccount)}`
      : `เพิ่ม ${next.length} งานเข้า Queue Post แล้ว · เลือกบัญชีก่อนกด Run`);
  }

  function patchJob(jobId: string, patch: Partial<PostJob>) {
    setJobs((current) => current.map((job) => job.id === jobId ? { ...job, ...patch } : job));
  }

  async function runQueue() {
    const pending = jobs.filter((job) => ["queued", "failed", "stopped"].includes(job.status));
    if (!pending.length || running) return;
    if (pending.some((job) => !job.account?.installId) && !selectedReady) {
      return setError("Queue ยังไม่ได้ผูกบัญชี กรุณาเชื่อมต่อและเลือกบัญชี TikTok ก่อนกด Run");
    }
    const runnable = pending.map((job) => job.account?.installId
      ? job
      : { ...job, account: selectedAccount ? { ...selectedAccount } : null });
    const liveCount = runnable.filter((job) => job.finalize !== "prepare").length;
    const accountNames = [...new Set(runnable.map((job) => accountLabel(job.account)))].join(", ");
    const prompt = liveCount
      ? `ยืนยันส่ง ${pending.length} งานไป ${accountNames} โดยมี ${liveCount} งานที่จะโพสต์/ตั้งเวลาจริงหรือไม่?`
      : `ยืนยันเตรียม ${pending.length} คลิปใน TikTok Studio ของ ${accountNames} โดยยังไม่กด Post หรือไม่?`;
    if (!window.confirm(prompt)) return;
    for (const job of runnable) {
      if (!jobs.find((item) => item.id === job.id)?.account?.installId && job.account) patchJob(job.id, { account: job.account });
    }
    setRunning(true); stopRequested.current = false; setError(""); setNotice(""); setShowLogs(true);
    try {
      for (const job of runnable) {
        if (stopRequested.current) {
          patchJob(job.id, { status: "stopped" });
          continue;
        }
        patchJob(job.id, { status: "publishing", error: "" });
        try {
          const response = await localBridgeFetch("/api/tiktok/post-web/publish", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jobId: job.id,
              mediaUrl: job.mediaUrl,
              caption: job.caption,
              hashtags: job.hashtags,
              finalize: job.finalize,
              scheduleAt: job.scheduleAt,
              account: job.account,
              settings: job.settings,
              basketDisabled: true,
            }),
          });
          const payload = await response.json() as { ok?: boolean; data?: PostJob["result"] };
          if (!response.ok || !payload.ok) throw new Error(errorMessage(payload, "TikTok Web ทำงานไม่สำเร็จ"));
          patchJob(job.id, { status: "done", result: payload.data || null, error: "" });
        } catch (reason) {
          patchJob(job.id, { status: stopRequested.current ? "stopped" : "failed", error: reason instanceof Error ? reason.message : "TikTok Web ทำงานไม่สำเร็จ" });
          if (!stopRequested.current) break;
        }
      }
      setNotice(stopRequested.current ? "หยุด Queue หลังงานปัจจุบันแล้ว" : "Queue ทำงานถึงจุดสิ้นสุดแล้ว");
    } finally {
      setRunning(false);
      void refreshStatus();
      void loadAccounts(false);
      void loadLogs();
    }
  }

  function retryFailed() {
    if (running) return;
    setJobs((current) => current.map((job) => ["failed", "stopped"].includes(job.status)
      ? { ...job, status: "queued", error: "", result: null }
      : job));
  }

  function setDisclosureValue(key: keyof DisclosureSettings, value: boolean) {
    setDisclosure((current) => {
      const next = { ...current, [key]: value };
      if (key === "disclose" && value && !current.yourBrand && !current.brandedContent) next.yourBrand = true;
      if (key === "disclose" && !value) {
        next.yourBrand = false;
        next.brandedContent = false;
      }
      return next;
    });
  }

  const selectedReady = Boolean(selectedAccount?.connected && selectedAccount.loginState === "signed_in");

  return <AppShell active="tiktok-web"><div className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>Unit 1 · TikTok Web</p><h1><Globe2 />โพสต์ TikTok Web</h1><span>เลือกบัญชีให้ชัดเจนก่อนสร้าง Queue ระบบจะล็อกทุกงานไว้กับ Extension/Profile นั้น</span></div>
      <div className={`${styles.connection} ${status?.bridgeConnected ? styles.ready : styles.offline}`}>
        <i />
        <div><strong>{status?.bridgeConnected ? "Bridge และ Extension เชื่อมต่อแล้ว" : "Extension ยังไม่พร้อม"}</strong><small>{selectedAccount ? `${accountLabel(selectedAccount)} · ${selectedAccount.profileLabel}` : status?.bridgeConnected ? "เลือกบัญชี TikTok ด้านล่าง" : "เปิด Bridge และ Reconnect Extension"}</small></div>
        <button type="button" onClick={() => { void refreshStatus(); void loadAccounts(false); }} aria-label="ตรวจสถานะอีกครั้ง"><RefreshCw /></button>
      </div>
    </header>

    {(error || notice) && <div className={`${styles.notice} ${error ? styles.noticeError : ""}`} role="status">
      {error ? <CircleAlert /> : <CheckCircle2 />}<span>{error || notice}</span><button type="button" onClick={() => { setError(""); setNotice(""); }}>×</button>
    </div>}

    <div className={styles.layout}>
      <div className={styles.mainColumn}>
        <section className={styles.panel}>
          <div className={styles.sectionHead}><div><h2><FileVideo2 />Completed Finals</h2><p>กดเพิ่มเพื่อส่ง Final เข้า Queue Post ทันทีด้วยบัญชีและ Settings ปัจจุบัน</p></div><b>{results.length} Final</b></div>
          <div className={styles.resultPicker}>
            <div className={styles.subHead}><strong>Final ที่พร้อมใช้</strong><button type="button" onClick={() => void loadResults()}><RefreshCw />โหลดใหม่</button></div>
            {loadingResults ? <div className={styles.empty}><LoaderCircle className={styles.spin} />กำลังโหลด Results...</div>
              : results.length ? <div className={styles.resultGrid}>{results.map((result) => <article key={result.id}>
                <video src={result.outputUrl || undefined} muted preload="metadata" />
                <div><strong>{result.projectTitle}</strong><small>{typeof result.durationSeconds === "number" ? `${result.durationSeconds.toFixed(3)} วินาที` : "Final video"}</small></div>
                <button type="button" onClick={() => addResult(result, Date.now())}><ListPlus />เพิ่มเข้า Queue</button>
              </article>)}</div>
                : <div className={styles.empty}>ยังไม่มี Final ที่พร้อมโพสต์</div>}
          </div>

          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={uploading} onClick={() => fileInput.current?.click()}>{uploading ? <LoaderCircle className={styles.spin} /> : <Upload />}{uploading ? "กำลังอัปโหลด..." : "อัปโหลดเข้า Queue Post"}</button>
            <input ref={fileInput} type="file" accept="video/mp4,video/webm,video/quicktime,.m4v" multiple hidden onChange={(event) => void uploadFiles(event.target.files, Date.now())} />
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHead}><div><h2><Play />Queue Post</h2><p>เพิ่ม Queue ได้แม้ Offline; งานที่ยังไม่ผูกบัญชีจะล็อกบัญชีที่เลือกตอนกด Run</p></div><button className={styles.logButton} type="button" onClick={() => setShowLogs((current) => !current)}><ScrollText />{showLogs ? "ซ่อน Logs" : "Open Logs"}</button></div>
          <div className={styles.stats}><article><strong>{counts.total}</strong><span>ทั้งหมด</span></article><article className={styles.success}><strong>{counts.done}</strong><span>สำเร็จ</span></article><article className={styles.danger}><strong>{counts.failed}</strong><span>ต้องตรวจ</span></article></div>
          <div className={styles.jobList}>{jobs.map((job) => <article key={job.id}>
            <span className={`${styles.jobStatus} ${styles[job.status]}`}>{statusLabel(job.status)}</span>
            <div><strong>{job.label}</strong><small>{modeLabel(job.finalize)} · {accountLabel(job.account)} · ตะกร้าปิดถาวร{job.scheduleAt ? ` · ${job.scheduleAt.replace("T", " ")}` : ""}</small>{job.error && <p>{job.error}</p>}{job.result?.note && <em>{job.result.note}</em>}</div>
            {!running && <button className={styles.iconButton} type="button" onClick={() => setJobs((current) => current.filter((item) => item.id !== job.id))} aria-label={`ลบงาน ${job.label}`}><Trash2 /></button>}
          </article>)}{!jobs.length && <div className={styles.empty}>ยังไม่มีงานใน Queue</div>}</div>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={running || !jobs.some((job) => ["queued", "failed", "stopped"].includes(job.status))} onClick={() => void runQueue()}>{running ? <LoaderCircle className={styles.spin} /> : <Play />}Run Queue</button>
            <button type="button" disabled={!running} onClick={() => { stopRequested.current = true; }}><Square />หยุดหลังงานปัจจุบัน</button>
            <button type="button" disabled={running || !counts.failed} onClick={retryFailed}><RefreshCw />Retry failed</button>
            <button type="button" disabled={running || !jobs.length} onClick={() => setJobs([])}><Trash2 />ล้าง Queue</button>
          </div>
          {showLogs && <div className={styles.liveLogs}>
            <div className={styles.liveLogsHead}><div><strong><ScrollText />Live Log</strong><small>อัปเดตทุก 2 วินาที</small></div><button type="button" onClick={() => void loadLogs()}><RefreshCw />Refresh</button></div>
            <div className={styles.logRows}>{logs.map((log) => <article key={log.id} className={styles[log.level]}><time>{new Date(log.at).toLocaleTimeString("th-TH")}</time><div><strong>{log.stage}</strong><span>{log.message}</span>{log.metadata && Object.keys(log.metadata).length > 0 && <small>{Object.entries(log.metadata).map(([key, value]) => `${key}: ${value}`).join(" · ")}</small>}</div></article>)}{!logs.length && <div className={styles.empty}>ยังไม่มี TikTok Post Log</div>}</div>
          </div>}
        </section>
      </div>

      <aside className={styles.sideColumn}>
        <section className={styles.panel}>
          <div className={styles.sectionHead}><div><h2><UserRound />TikTok Account</h2><p>เลือกบัญชีก่อนสร้าง Queue</p></div><button className={styles.refreshAll} type="button" disabled={loadingAccounts} onClick={() => void loadAccounts(true)}>{loadingAccounts ? <LoaderCircle className={styles.spin} /> : <RefreshCw />}สแกน/รีเฟรช</button></div>
          <label className={styles.accountSearch}><Search /><input value={accountSearch} onChange={(event) => setAccountSearch(event.target.value)} placeholder="ค้นหา @บัญชี หรือชื่อ Profile" />{accountSearch && <button type="button" onClick={() => setAccountSearch("")} aria-label="ล้างคำค้น"><X /></button>}</label>
          <div className={styles.accountList}>{filteredAccounts.map((account) => <article className={selectedInstallId === account.installId ? styles.selectedAccount : ""} key={account.installId}>
            <button className={styles.accountMain} type="button" disabled={!account.connected || account.loginState !== "signed_in"} onClick={() => setSelectedInstallId(account.installId)}>
              {account.avatar ? <Image src={account.avatar} alt="" width={38} height={38} unoptimized /> : <span className={styles.avatarFallback}>{(account.nickname || account.profileLabel).slice(0, 1).toUpperCase()}</span>}
              <span><strong>{accountLabel(account)}</strong><small>{account.nickname !== account.uniqueId ? `${account.nickname} · ` : ""}{account.profileLabel}</small><em className={account.connected && account.loginState === "signed_in" ? styles.online : styles.accountOffline}>{account.connected ? account.loginState : "extension offline"}</em></span>
              {selectedInstallId === account.installId && <CheckCircle2 />}
            </button>
            <div className={styles.accountTools}><button type="button" title="รีเฟรชบัญชีนี้" onClick={() => void refreshOneAccount(account.installId)}><RefreshCw /></button><button type="button" title="ลบบัญชีออกจาก cache" onClick={() => void removeAccount(account)}><Trash2 /></button></div>
          </article>)}{!filteredAccounts.length && <div className={styles.empty}>{loadingAccounts ? "กำลังสแกน TikTok Profiles..." : "ไม่พบบัญชี กดสแกน/รีเฟรช"}</div>}</div>
          <div className={`${styles.accountLock} ${selectedReady ? styles.lockReady : ""}`}><LockKeyhole /><div><strong>{selectedReady ? `Queue ใหม่จะล็อกที่ ${accountLabel(selectedAccount)}` : "เพิ่ม Queue ได้ แต่ยัง Run ไม่ได้"}</strong><small>{selectedReady ? selectedAccount?.profileLabel : "เชื่อม Extension และเลือกบัญชีก่อนกด Run"}</small></div></div>
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHead}><div><h2>Post Settings</h2><p>ค่าจะถูกคัดลอกและล็อกเข้าแต่ละงาน</p></div></div>
          <div className={styles.modeGroup} role="radiogroup" aria-label="วิธีลงคลิป">
            {(["prepare", "post", "schedule"] as PublishMode[]).map((value) => <button type="button" role="radio" aria-checked={mode === value} className={mode === value ? styles.activeMode : ""} onClick={() => setMode(value)} key={value}>{value === "schedule" ? <CalendarClock /> : value === "post" ? <Play /> : <FileVideo2 />}<span><strong>{modeLabel(value)}</strong><small>{value === "prepare" ? "อัปโหลดและใส่แคปชัน แต่ไม่กด Post" : value === "post" ? "กด Post หลังวิดีโอพร้อม" : "ตั้งวันเวลาใน TikTok Studio"}</small></span></button>)}
          </div>
          {mode !== "prepare" && <div className={styles.risk}><CircleAlert /><span>{mode === "post" ? "โหมดนี้จะเผยแพร่จริงเมื่อกด Run Queue และยืนยัน" : "โหมดนี้จะสร้างโพสต์แบบตั้งเวลาจริงเมื่อกด Run Queue และยืนยัน"}</span></div>}
          {mode === "schedule" && <div className={styles.scheduleFields}><label><span>เวลาโพสต์แรก</span><input type="datetime-local" value={scheduleAt} onChange={(event) => setScheduleAt(event.target.value)} /></label><label><span>ระยะห่างต่อคลิป (นาที)</span><input type="number" min="5" step="5" value={scheduleGap} onChange={(event) => setScheduleGap(Math.max(5, Number(event.target.value) || 60))} /></label></div>}

          <div className={styles.settingSwitches}>
            <label><input type="checkbox" checked={autoThink} onChange={(event) => setAutoThink(event.target.checked)} /><Bot /><span><strong>ให้ AI คิดให้</strong><small>ใช้ caption/hashtags จาก metadata และข้อมูล Project ของคลิป</small></span></label>
            <div className={styles.lockedSetting}><ShieldCheck /><span><strong>ปิดตะกร้าถาวร</strong><small>ไม่มีตัวเลือกเปิดตะกร้า และไม่ส่งข้อมูลสินค้าไป Extension</small></span><b>Default</b></div>
          </div>

          <label className={styles.field}><span>Default caption</span><textarea rows={4} maxLength={2200} value={defaultCaption} onChange={(event) => setDefaultCaption(event.target.value)} placeholder="ใช้เมื่อคลิปไม่มีแคปชันหรือ metadata" /><small>{defaultCaption.length}/2200</small></label>
          <label className={styles.field}><span>Hashtags</span><input value={hashtags} onChange={(event) => setHashtags(event.target.value)} placeholder="#blueviral #careerstory" /><small>จะรวมกับ hashtags จากข้อมูลคลิป · สูงสุด 30 แท็ก</small></label>

          <div className={styles.disclosureBox}>
            <div><strong>AI label / Content disclosure</strong><small>ระบบจะหยุดก่อน Post หากตัวเลือกที่เปิดไว้ตั้งค่าใน TikTok ไม่สำเร็จ</small></div>
            <label><input type="checkbox" checked={disclosure.aiLabel} onChange={(event) => setDisclosureValue("aiLabel", event.target.checked)} /><span>AI-generated content</span></label>
            <label><input type="checkbox" checked={disclosure.disclose} onChange={(event) => setDisclosureValue("disclose", event.target.checked)} /><span>Content disclosure</span></label>
            <div className={styles.brandChoices}>
              <label><input type="checkbox" disabled={!disclosure.disclose} checked={disclosure.yourBrand} onChange={(event) => setDisclosureValue("yourBrand", event.target.checked)} /><span>Your brand</span></label>
              <label><input type="checkbox" disabled={!disclosure.disclose} checked={disclosure.brandedContent} onChange={(event) => setDisclosureValue("brandedContent", event.target.checked)} /><span>Branded content</span></label>
            </div>
          </div>
        </section>
      </aside>
    </div>
  </div></AppShell>;
}
