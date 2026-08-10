"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell, GoogleGIcon, GrokLogo } from "../ui";
import { ConfirmDeleteModal } from "../shared-modals";
import { Check, Copy, GripVertical, Info, Minus, Pencil, Plus, Save, Send, Trash2, UserRound, X } from "lucide-react";
import { LEGACY_VIDEO_MODEL, NEW_PROJECT_VIDEO_MODEL, normalizeVideoModelKey, VIDEO_MODEL_DURATIONS } from "@/lib/pipeline/video-models.js";
import { buildCentralPromptPreview, CINEMATIC_MOODS, normalizeCinematicMood, normalizeSceneCount, resizeSceneInputs } from "@/lib/data/create-project-settings.mjs";

type Provider = "google-flow" | "grok";
type GrokImageProvider = "google-flow" | "grok";
type VideoModel = "abra_r2v_10s" | "veo_3_1_i2v_lite";
type PersistedVideoModel = VideoModel | "abra_t2v_10s";
type FormState = { title: string; career: string; gender: "male" | "female"; storyType: string; tone: string; provider: Provider; grokImageProvider: GrokImageProvider; videoModel: VideoModel; sceneInputs: string[]; summary: string; cinematicMood: string; customMood: string };
type LoadedProject = {
  title: string;
  career: string;
  summary?: string;
  videoModel?: PersistedVideoModel | null;
  sceneDurationSec?: number | null;
  sceneCount?: number | null;
  cinematicMood?: string | null;
  customMood?: string | null;
  draft?: { content?: Partial<Omit<FormState, "videoModel">> & { videoModel?: PersistedVideoModel | null } } | null;
  scenes?: Array<{ id: string; narrative?: string }>;
  characters?: Array<{ id: string; name: string; role: string; referenceAssetUrl?: string | null }>;
};
type LibraryCharacter = {
  id: string;
  name: string;
  career: string;
  gender: "male" | "female";
  provider: Provider;
  referenceAssetUrl?: string | null;
};
const initial: FormState = { title: "", career: "", gender: "male", storyType: "ภารกิจในหนึ่งวัน", tone: "สมจริง เข้มข้น และให้กำลังใจ", provider: "google-flow", grokImageProvider: "google-flow", videoModel: NEW_PROJECT_VIDEO_MODEL, sceneInputs: [""], summary: "", cinematicMood: "ดราม่า", customMood: "" };

function videoModelLabel(model: VideoModel) {
  return model === "abra_r2v_10s" ? "Abra R2V 10s" : "Veo 3.1 I2V Lite 8s";
}

function sceneLabel(index: number, total: number) {
  if (index === 0) return "เปิดเรื่อง";
  if (total > 1 && index === total - 1) return "บทสรุป";
  return `ฉาก ${index + 1}`;
}

function savedAgoLabel(date: Date) {
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 5) return "บันทึกล่าสุดเมื่อสักครู่";
  if (seconds < 60) return `บันทึกล่าสุดเมื่อ ${seconds} วินาทีที่แล้ว`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `บันทึกล่าสุดเมื่อ ${minutes} นาทีที่แล้ว`;
  return `บันทึกล่าสุดเมื่อ ${Math.floor(minutes / 60)} ชม. ที่แล้ว`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const payload = await response.json() as { ok: boolean; data?: T; error?: { message: string } };
  if (!response.ok || !payload.ok || !payload.data) throw new Error(payload.error?.message || "ทำรายการไม่สำเร็จ");
  return payload.data;
}

export default function CreateProjectClient() {
  const [form, setForm] = useState<FormState>(initial);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [character, setCharacter] = useState<{ id: string; name: string; role: string; referenceAssetUrl?: string | null } | null>(null);
  const [libraryCharacterId, setLibraryCharacterId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [savingDefault, setSavingDefault] = useState(false);
  const [preferenceMessage, setPreferenceMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [, setTick] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [draggedScene, setDraggedScene] = useState<number | null>(null);
  const [dragOverScene, setDragOverScene] = useState<number | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const sceneDurationSec = form.provider === "grok" ? 10 : VIDEO_MODEL_DURATIONS[form.videoModel];
  const effectiveSceneCount = form.sceneInputs.length;
  const totalSeconds = effectiveSceneCount * sceneDurationSec;
  const centralPromptPreview = buildCentralPromptPreview(form.tone, form.cinematicMood, form.customMood);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("id")) return;
    request<{ preferences: { defaultSceneCount?: number } }>("/api/preferences/create-project")
      .then(({ preferences }) => {
        const count = normalizeSceneCount(preferences.defaultSceneCount, 1);
        setForm((current) => ({ ...current, sceneInputs: resizeSceneInputs(current.sceneInputs, count).sceneInputs }));
      })
      .catch(() => { /* New-project fallback remains one scene. */ });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    const selectedCharacterId = params.get("characterId");
    if (!id && selectedCharacterId) {
      // The selected library character is external URL state synchronized once on mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBusy(true);
      request<{ character: LibraryCharacter }>(`/api/characters/${selectedCharacterId}`).then(({ character: selected }) => {
        setLibraryCharacterId(selected.id);
        setCharacter({ id: selected.id, name: selected.name, role: selected.career, referenceAssetUrl: selected.referenceAssetUrl });
        setForm((current) => ({
          ...current,
          career: current.career || selected.career,
          gender: selected.gender,
          provider: "google-flow",
        }));
      }).catch((reason) => setError(reason.message)).finally(() => setBusy(false));
      return;
    }
    if (!id) return;
    setProjectId(id); setBusy(true);
    request<{ project: LoadedProject }>(`/api/projects/${id}`).then(({ project }) => {
      const setup = project.draft?.content || {};
      const savedSceneInputs = Array.isArray(setup.sceneInputs)
        ? setup.sceneInputs
        : (project.scenes || []).map((scene) => scene.narrative || "");
      const savedSceneCount = normalizeSceneCount(setup.sceneCount ?? project.sceneCount, savedSceneInputs.length || 1);
      const normalizedSavedVideoModel = normalizeVideoModelKey(setup.videoModel ?? project.videoModel ?? LEGACY_VIDEO_MODEL);
      const savedVideoModel: VideoModel = normalizedSavedVideoModel === "abra_r2v_10s" || normalizedSavedVideoModel === "veo_3_1_i2v_lite"
        ? normalizedSavedVideoModel
        : LEGACY_VIDEO_MODEL;
      setForm({ title: project.title, career: project.career, summary: project.summary || "", gender: setup.gender === "female" ? "female" : "male", storyType: setup.storyType || initial.storyType, tone: setup.tone || initial.tone, provider: setup.provider === "grok" ? "grok" : "google-flow", grokImageProvider: setup.grokImageProvider === "grok" ? "grok" : "google-flow", videoModel: savedVideoModel, sceneInputs: resizeSceneInputs(savedSceneInputs, savedSceneCount).sceneInputs, cinematicMood: normalizeCinematicMood(setup.cinematicMood ?? project.cinematicMood), customMood: typeof setup.customMood === "string" ? setup.customMood : typeof project.customMood === "string" ? project.customMood : "" });
      setCharacter(project.characters?.[0] || null);
    }).catch((reason) => setError(reason.message)).finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (!lastSavedAt) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 5000);
    return () => window.clearInterval(timer);
  }, [lastSavedAt]);

  const valid = useMemo(() => form.title.trim() && form.career.trim(), [form.title, form.career]);
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));

  function changeSceneCount(nextCount: number) {
    const resized = resizeSceneInputs(form.sceneInputs, nextCount);
    if (resized.requiresConfirmation && !window.confirm("การลดจำนวนฉากจะลบ Prompt ที่กรอกไว้ในฉากท้ายๆ ต้องการดำเนินการต่อหรือไม่?")) return;
    update("sceneInputs", resized.sceneInputs);
  }

  function removeScene(index: number) {
    if (form.sceneInputs.length <= 1) return;
    if (form.sceneInputs[index]?.trim() && !window.confirm(`ฉาก ${index + 1} มี Prompt อยู่ ต้องการลบหรือไม่?`)) return;
    update("sceneInputs", form.sceneInputs.filter((_, sceneIndex) => sceneIndex !== index));
  }

  function duplicateScene(index: number) {
    if (form.sceneInputs.length >= 10) return;
    const next = [...form.sceneInputs];
    next.splice(index + 1, 0, form.sceneInputs[index]);
    update("sceneInputs", next.slice(0, 10));
  }

  function reorderScene(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= form.sceneInputs.length || to >= form.sceneInputs.length) return;
    const next = [...form.sceneInputs];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    update("sceneInputs", next);
  }

  async function setDefaultSceneCount() {
    setSavingDefault(true); setPreferenceMessage(""); setError("");
    try {
      await request("/api/preferences/create-project", { method: "PATCH", body: JSON.stringify({ defaultSceneCount: effectiveSceneCount }) });
      setPreferenceMessage(`ตั้งค่าเริ่มต้นเป็น ${effectiveSceneCount} ฉากแล้ว`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "บันทึกค่าเริ่มต้นไม่สำเร็จ");
    } finally {
      setSavingDefault(false);
    }
  }

  async function save() {
    if (!valid) throw new Error("กรุณากรอกชื่อ Project และอาชีพ");
    const payload = {
      ...form,
      videoModel: form.provider === "google-flow" ? form.videoModel : null,
      sceneDurationSec,
      sceneCount: form.sceneInputs.length,
      characterId: projectId ? undefined : libraryCharacterId || undefined,
    };
    if (projectId) {
      await request(`/api/projects/${projectId}`, { method: "PATCH", body: JSON.stringify(payload) });
      return projectId;
    }
    const { project } = await request<{ project: { id: string } }>("/api/projects", { method: "POST", body: JSON.stringify(payload) });
    setProjectId(project.id);
    window.history.replaceState({}, "", `/create-project?id=${project.id}`);
    return project.id;
  }

  async function perform(queueAfterSave: boolean) {
    setBusy(true); setError(""); setMessage("");
    try {
      const id = await save();
      setLastSavedAt(new Date());
      if (queueAfterSave) {
        await request("/api/queue", { method: "POST", body: JSON.stringify({ projectId: id, provider: form.provider }) });
        window.location.href = "/";
      } else setMessage("บันทึกร่างแล้ว");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "ทำรายการไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function copyProjectId() {
    if (!projectId) return;
    try {
      await navigator.clipboard.writeText(projectId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* Clipboard permission unavailable; nothing to recover. */ }
  }

  async function confirmDeleteProject() {
    if (!projectId || deleteBusy) return;
    setDeleteBusy(true); setDeleteError("");
    try {
      await request(`/api/projects/${projectId}`, { method: "DELETE" });
      window.location.href = "/";
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : "ลบ Project ไม่สำเร็จ");
      setDeleteBusy(false);
    }
  }

  const focusTitleField = () => {
    titleInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    titleInputRef.current?.focus();
  };

  const unselectCharacter = () => {
    setCharacter(null);
    setLibraryCharacterId(null);
  };

  return <AppShell active="create"><div className="cp-page">
    <header className="cp-head">
      <div className="cp-head-left">
        <h1>Create Project</h1>
        <div className="cp-title-row">
          <strong>{form.title || "โปรเจกต์ใหม่"}</strong>
          <button type="button" className="cp-edit-title" aria-label="แก้ไขชื่อ Project" onClick={focusTitleField}><Pencil /></button>
          <div className="cp-meta-row">
            <span className="cp-id">Project ID: <code>{projectId || "สร้างเมื่อบันทึก"}</code>
              {projectId && <button type="button" aria-label="คัดลอก Project ID" onClick={() => void copyProjectId()}>{copied ? <Check /> : <Copy />}</button>}
            </span>
            <span className="cp-draft-pill">Draft</span>
            {busy ? <span className="cp-saving">กำลังบันทึก…</span>
              : message ? <span className="cp-saved"><Check />{message}</span>
                : lastSavedAt ? <span className="cp-saved"><Check />{savedAgoLabel(lastSavedAt)}</span> : null}
          </div>
        </div>
      </div>
    </header>

    {error && <div className="api-notice error"><strong>ทำรายการไม่สำเร็จ</strong><span>{error}</span><button onClick={() => setError("")}>ปิด</button></div>}

    <div className="cp-layout cp-layout-3">
      <div className="cp-col">
        <section className="panel cp-card">
          <h2>1. ตัวละครหลัก</h2>
          {character ? (
            <div className="cp-character-ready">
              <span className="cp-character-avatar">
                {character.referenceAssetUrl
                  // User-selected character portrait; intentionally bypasses image optimization.
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={character.referenceAssetUrl} alt={character.name} />
                  : <UserRound />}
                <button type="button" className="cp-character-unselect" aria-label="ยกเลิกตัวละครที่เลือก" onClick={unselectCharacter}><X /></button>
              </span>
              <div className="cp-character-body">
                <strong>{character.name}</strong>
                <span>{character.role || form.career}</span>
                <small>Character ID: {character.id} · ใช้ตัวเดิมกับทุกฉาก</small>
              </div>
            </div>
          ) : (
            <div className="cp-character-empty">
              <a className="cp-character-avatar cp-character-avatar-link" href="/characters" aria-label="เลือกจาก Characters"><UserRound /><i className="cp-character-plus"><Plus /></i></a>
              <div className="cp-character-body">
                <strong>ยังไม่ได้เลือกตัวละคร</strong>
                <span>ระบบจะสร้างตัวละคร{form.gender === "female" ? "หญิง" : "ชาย"}สำหรับอาชีพ {form.career || "ที่ระบุ"} อัตโนมัติ</span>
              </div>
            </div>
          )}
        </section>

        <section className="panel cp-card cp-story-card">
          <h2>2. ข้อมูลเรื่อง</h2>
          <div className="cp-field">
            <label htmlFor="cp-title">ชื่อ Project</label>
            <input id="cp-title" ref={titleInputRef} value={form.title} onChange={(e) => update("title", e.target.value)} placeholder="เช่น ภารกิจนักดับเพลิง EP.01" />
          </div>
          <div className="cp-field">
            <label htmlFor="cp-career">อาชีพ (แนวเรื่องหลัก)</label>
            <input id="cp-career" value={form.career} onChange={(e) => update("career", e.target.value)} placeholder="เช่น นักดับเพลิง" />
          </div>
          <div className="cp-field">
            <label>เพศตัวละครหลัก</label>
            <div className="segmented">
              <button type="button" className={form.gender === "male" ? "selected" : ""} onClick={() => update("gender", "male")}>ชาย</button>
              <button type="button" className={form.gender === "female" ? "selected pink-select" : ""} onClick={() => update("gender", "female")}>หญิง</button>
            </div>
          </div>
        </section>
      </div>

      <div className="cp-col">
        <section className="panel cp-card">
          <h2>อารมณ์ &amp; Prompt กลาง</h2>
          <div className="cp-field">
            <label htmlFor="cinematic-mood">อารมณ์ภาพยนตร์</label>
            <select id="cinematic-mood" value={form.cinematicMood} onChange={(event) => update("cinematicMood", event.target.value)}>
              {CINEMATIC_MOODS.map((mood) => <option key={mood} value={mood}>{mood}</option>)}
            </select>
          </div>
          {form.cinematicMood === "อื่นๆ" && <div className="cp-field">
            <label htmlFor="custom-mood">อารมณ์ภาพยนตร์ (กำหนดเอง)</label>
            <input id="custom-mood" value={form.customMood} maxLength={120} onChange={(event) => update("customMood", event.target.value)} placeholder="ระบุอารมณ์ภาพยนตร์ที่ต้องการ" />
          </div>}
          <div className="cp-field">
            <label htmlFor="cp-tone">Prompt กลาง / ข้อกำหนดเรื่อง</label>
            <textarea id="cp-tone" value={form.tone} onChange={(e) => update("tone", e.target.value)} />
          </div>
          <div className="cp-preview-box"><small>Preview Prompt</small><p>{centralPromptPreview}</p></div>
          <div className="cp-field">
            <label htmlFor="cp-story-type">รูปแบบเนื้อเรื่อง</label>
            <input id="cp-story-type" value={form.storyType} onChange={(e) => update("storyType", e.target.value)} />
          </div>

          <div className="cp-field">
            <label className="cp-label-info" htmlFor="video-model">Video Model <Info aria-hidden="true" size={13} /></label>
            {form.provider === "grok"
              ? <select id="video-model" value="grok_imagine_10s" disabled><option value="grok_imagine_10s">Grok Imagine · Image → Video · 10s</option></select>
              : <select id="video-model" value={form.videoModel} onChange={(event) => update("videoModel", event.target.value as VideoModel)}>
                  <option value="abra_r2v_10s">Abra R2V 10s — Reference-to-Video</option>
                  <option value="veo_3_1_i2v_lite">Veo 3.1 I2V Lite 8s — Legacy</option>
                </select>}
          </div>

          <div className="cp-field">
            <label>ระบบหลักสำหรับสร้างวิดีโอ</label>
            <div className="cp-provider-seg">
              <button type="button" className={form.provider === "google-flow" ? "on" : ""} onClick={() => update("provider", "google-flow")}><GoogleGIcon />Google Flow</button>
              <button type="button" className={form.provider === "grok" ? "on grok-on" : ""} onClick={() => update("provider", "grok")}><GrokLogo />Grok</button>
            </div>
          </div>
          {form.provider === "grok" && <div className="cp-field cp-grok-image-provider">
            <label htmlFor="grok-image-provider">แหล่งสร้างภาพเริ่มต้น</label>
            <select id="grok-image-provider" value={form.grokImageProvider} onChange={(event) => update("grokImageProvider", event.target.value as GrokImageProvider)}>
              <option value="google-flow">Google Flow — ฟรี</option>
              <option value="grok">Grok</option>
            </select>
            <small className="cp-hint">Google Flow เจนภาพฟรี</small>
          </div>}
        </section>
      </div>

      <div className="cp-col">
        <section className="panel cp-card cp-scenes">
          <h2>โครงเรื่อง / ฉาก (Storyboard &amp; Prompt รายฉาก)</h2>

          <div className="cp-field">
            <label htmlFor="scene-count">จำนวนฉาก</label>
            <div className="cp-stepper">
              <button type="button" aria-label="ลดจำนวนฉาก" disabled={effectiveSceneCount <= 1} onClick={() => changeSceneCount(effectiveSceneCount - 1)}><Minus /></button>
              <strong id="scene-count">{effectiveSceneCount}</strong>
              <button type="button" aria-label="เพิ่มจำนวนฉาก" disabled={effectiveSceneCount >= 10} onClick={() => changeSceneCount(effectiveSceneCount + 1)}><Plus /></button>
              <button type="button" className="outline-btn compact" disabled={savingDefault} onClick={() => void setDefaultSceneCount()}>{savingDefault ? "กำลังบันทึก…" : "ตั้งเป็นค่าเริ่มต้น"}</button>
            </div>
            <small className="cp-hint">{preferenceMessage || `รวม ${totalSeconds} วินาทีด้วย ${form.provider === "grok" ? "Grok Imagine 10s" : videoModelLabel(form.videoModel)}`}</small>
          </div>

          <div className="cp-field-row">
            <div className="cp-field">
              <label>ความยาวต่อฉาก (ประมาณ)</label>
              <div className="cp-readout">{sceneDurationSec} วินาที</div>
            </div>
            <div className="cp-field">
              <label>ความยาวรวมโดยประมาณ</label>
              <div className="cp-readout">~{Math.floor(totalSeconds / 60)}:{String(totalSeconds % 60).padStart(2, "0")} นาที</div>
            </div>
          </div>

          <div className="cp-field">
            <label htmlFor="cp-summary">สรุปเรื่อง (สำหรับอ้างอิง)</label>
            <textarea id="cp-summary" value={form.summary} maxLength={300} onChange={(e) => update("summary", e.target.value)} placeholder="สรุปเรื่องสั้นๆ สำหรับอ้างอิงภายใน" />
            <small className="cp-hint">{form.summary.length} / 300</small>
          </div>

          <div className="cp-scene-list">
            {form.sceneInputs.map((scene, index) => <div
              key={index}
              className={`cp-scene-card ${draggedScene === index ? "dragging" : ""} ${dragOverScene === index ? "drag-over" : ""}`}
              draggable
              onDragStart={(event) => { setDraggedScene(index); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(index)); }}
              onDragOver={(event) => { event.preventDefault(); setDragOverScene(index); event.dataTransfer.dropEffect = "move"; }}
              onDrop={(event) => {
                event.preventDefault();
                const source = event.dataTransfer.getData("text/plain");
                const from = source !== "" ? Number(source) : draggedScene;
                if (from !== null && !Number.isNaN(from)) reorderScene(from, index);
                setDraggedScene(null); setDragOverScene(null);
              }}
              onDragEnd={() => { setDraggedScene(null); setDragOverScene(null); }}
            >
              <button type="button" className="cp-scene-drag" aria-label={`ลากเพื่อย้ายฉาก ${index + 1}`}><GripVertical /></button>
              <div className="cp-scene-body">
                <div className="cp-scene-head">
                  <div className="cp-scene-head-label"><strong>ฉาก {index + 1}</strong><small>{sceneLabel(index, form.sceneInputs.length)}</small></div>
                  <div className="cp-scene-actions">
                    <button type="button" aria-label={`ทำสำเนาฉาก ${index + 1}`} disabled={form.sceneInputs.length >= 10} onClick={() => duplicateScene(index)}><Copy /></button>
                    <button type="button" className="delete" aria-label={`ลบฉาก ${index + 1}`} disabled={form.sceneInputs.length <= 1} onClick={() => removeScene(index)}><Trash2 /></button>
                  </div>
                </div>
                <textarea value={scene} onChange={(event) => update("sceneInputs", form.sceneInputs.map((value, sceneIndex) => sceneIndex === index ? event.target.value : value))} placeholder="เว้นว่างได้ — ระบบจะสุ่มเรื่องราวจาก Prompt กลางและอารมณ์ภาพยนตร์" />
                <div className="cp-scene-foot"><strong>{scene.trim() ? "กำหนดเอง" : "สุ่มจาก Prompt กลาง"}</strong><span>{scene.length} / 500</span></div>
              </div>
            </div>)}
            <button type="button" className="cp-add-scene" disabled={form.sceneInputs.length >= 10} onClick={() => changeSceneCount(form.sceneInputs.length + 1)}><Plus /><span>เพิ่มฉาก</span></button>
          </div>
        </section>
      </div>
    </div>

    <footer className="cp-footer">
      <button type="button" className="danger" disabled={!projectId || busy} onClick={() => setDeleteOpen(true)}><Trash2 /> Delete Project</button>
      <div className="cp-footer-actions">
        <button type="button" className="outline-btn footer-btn" disabled={busy} onClick={() => void perform(false)}><Save /> Save Draft</button>
        <button type="button" className="primary footer-btn" disabled={busy || !valid} onClick={() => void perform(true)}><Send /> Queue Project / Start</button>
      </div>
    </footer>

    <ConfirmDeleteModal
      open={deleteOpen}
      title="ลบ Project"
      itemName={form.title || "โปรเจกต์นี้"}
      description="การลบนี้ถาวรและไม่สามารถกู้คืนได้ ข้อมูลโปรเจกต์ทั้งหมดจะถูกลบออกจากระบบ"
      pending={deleteBusy}
      error={deleteError}
      onCancel={() => { if (!deleteBusy) { setDeleteOpen(false); setDeleteError(""); } }}
      onConfirm={() => void confirmDeleteProject()}
    />
  </div></AppShell>;
}
