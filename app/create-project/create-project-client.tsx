"use client";

import { useEffect, useMemo, useState } from "react";
import { AppShell, ProviderBadge } from "../ui";
import { Plus, Save, Send, Trash2, UserRound } from "lucide-react";
import { LEGACY_VIDEO_MODEL, NEW_PROJECT_VIDEO_MODEL, normalizeVideoModelKey, VIDEO_MODEL_DURATIONS } from "@/lib/pipeline/video-models.js";
import { buildCentralPromptPreview, CINEMATIC_MOODS, normalizeCinematicMood, normalizeSceneCount, resizeSceneInputs } from "@/lib/data/create-project-settings.mjs";

type Provider = "google-flow" | "grok";
type VideoModel = "abra_r2v_10s" | "veo_3_1_i2v_lite";
type PersistedVideoModel = VideoModel | "abra_t2v_10s";
type FormState = { title: string; career: string; gender: "male" | "female"; storyType: string; tone: string; provider: Provider; videoModel: VideoModel; sceneInputs: string[]; summary: string; cinematicMood: string; customMood: string };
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
  characters?: Array<{ id: string; name: string; role: string }>;
};
type LibraryCharacter = {
  id: string;
  name: string;
  career: string;
  gender: "male" | "female";
  provider: Provider;
};
const initial: FormState = { title: "", career: "", gender: "male", storyType: "ภารกิจในหนึ่งวัน", tone: "สมจริง เข้มข้น และให้กำลังใจ", provider: "google-flow", videoModel: NEW_PROJECT_VIDEO_MODEL, sceneInputs: [""], summary: "", cinematicMood: "ดราม่า", customMood: "" };

function videoModelLabel(model: VideoModel) {
  return model === "abra_r2v_10s" ? "Abra R2V 10s" : "Veo 3.1 I2V Lite 8s";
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
  const [character, setCharacter] = useState<{ id: string; name: string; role: string } | null>(null);
  const [libraryCharacterId, setLibraryCharacterId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [savingDefault, setSavingDefault] = useState(false);
  const [preferenceMessage, setPreferenceMessage] = useState("");
  const sceneDurationSec = VIDEO_MODEL_DURATIONS[form.videoModel];
  const effectiveSceneCount = form.sceneInputs.length;
  const totalSeconds = effectiveSceneCount * sceneDurationSec;
  const customSceneCount = form.sceneInputs.filter((scene) => scene.trim()).length;
  const randomSceneCount = effectiveSceneCount - customSceneCount;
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
        setCharacter({ id: selected.id, name: selected.name, role: selected.career });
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
      setForm({ title: project.title, career: project.career, summary: project.summary || "", gender: setup.gender === "female" ? "female" : "male", storyType: setup.storyType || initial.storyType, tone: setup.tone || initial.tone, provider: setup.provider === "grok" ? "grok" : "google-flow", videoModel: savedVideoModel, sceneInputs: resizeSceneInputs(savedSceneInputs, savedSceneCount).sceneInputs, cinematicMood: normalizeCinematicMood(setup.cinematicMood ?? project.cinematicMood), customMood: typeof setup.customMood === "string" ? setup.customMood : typeof project.customMood === "string" ? project.customMood : "" });
      setCharacter(project.characters?.[0] || null);
    }).catch((reason) => setError(reason.message)).finally(() => setBusy(false));
  }, []);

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
      sceneDurationSec: form.provider === "google-flow" ? sceneDurationSec : null,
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
      if (queueAfterSave) {
        await request("/api/queue", { method: "POST", body: JSON.stringify({ projectId: id, provider: form.provider }) });
        window.location.href = "/";
      } else setMessage("บันทึกร่างแล้ว");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "ทำรายการไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  return <AppShell active="create"><div className="create-page">
    <header className="create-head"><h1>Create Project</h1><div className="project-name">{form.title || "โปรเจกต์ใหม่"}</div><div className="project-id">Project ID&nbsp; {projectId || "สร้างเมื่อบันทึก"}</div><span className="saved">{message || (busy ? "กำลังบันทึก…" : "Draft")}</span></header>
    {error && <div className="api-notice error"><strong>ทำรายการไม่สำเร็จ</strong><span>{error}</span></div>}
    <div className="create-layout"><div className="create-main">
      <section className="panel create-section"><div className="section-title"><h2>1. ตัวละครหลัก</h2><span>ถ้ายังไม่เลือก ระบบจะสร้างและบันทึก Character ก่อนทำ Storyboard</span></div>
        {character ? <div className="auto-character-ready"><UserRound /><div><strong>{character.name}</strong><span>{character.role || form.career}</span><small>Character ID: {character.id} · ใช้ตัวเดิมกับทุกฉาก</small></div></div> : <div className="auto-character-empty"><UserRound /><div><strong>ยังไม่ได้เลือกตัวละคร</strong><span>ระบบจะสร้างตัวละคร{form.gender === "female" ? "หญิง" : "ชาย"}สำหรับอาชีพ {form.career || "ที่ระบุ"} อัตโนมัติ</span></div><a className="outline-blue inline-button" href="/characters">เลือกจาก Characters</a></div>}
      </section>

      <section className="panel create-section story-form">
        <h2>2. ข้อมูลเรื่อง</h2>
        <div className="form-columns">
          <div className="form-col story-content-column">
            <label>ชื่อ Project</label>
            <input value={form.title} onChange={(e) => update("title", e.target.value)} placeholder="เช่น ภารกิจนักดับเพลิง EP.01" />
            <label>อาชีพ</label>
            <input value={form.career} onChange={(e) => update("career", e.target.value)} placeholder="เช่น นักดับเพลิง" />
            <label>เพศตัวละครหลัก</label>
            <div className="segmented">
              <button className={form.gender === "male" ? "selected" : ""} onClick={() => update("gender", "male")}>ชาย</button>
              <button className={form.gender === "female" ? "selected pink-select" : ""} onClick={() => update("gender", "female")}>หญิง</button>
            </div>
            <label htmlFor="cinematic-mood">อารมณ์ภาพยนตร์</label>
            <select id="cinematic-mood" value={form.cinematicMood} onChange={(event) => update("cinematicMood", event.target.value)}>
              {CINEMATIC_MOODS.map((mood) => <option key={mood} value={mood}>{mood}</option>)}
            </select>
            {form.cinematicMood === "อื่นๆ" && <input className="custom-mood-input" value={form.customMood} maxLength={120} onChange={(event) => update("customMood", event.target.value)} placeholder="ระบุอารมณ์ภาพยนตร์ที่ต้องการ" />}
            <label>Prompt กลาง / ข้อกำหนดเรื่อง</label>
            <textarea value={form.tone} onChange={(e) => update("tone", e.target.value)} />
            <div className="central-prompt-preview"><small>Prompt กลางพร้อม Mood guidance</small><p>{centralPromptPreview}</p></div>
          </div>

          <div className="form-col video-settings-column">
            <label>รูปแบบเนื้อเรื่อง</label>
            <input value={form.storyType} onChange={(e) => update("storyType", e.target.value)} />
            <label>ระบบหลักสำหรับสร้างวิดีโอ</label>
            <div className="provider-choice provider-buttons">
              <button type="button" className={form.provider === "google-flow" ? "active-provider" : ""} onClick={() => update("provider", "google-flow")}><ProviderBadge provider="Google Flow" large /></button>
              <button type="button" className="provider-unavailable" disabled aria-disabled="true" title="Grok ยังไม่เปิดใช้งานใน Unit 1"><ProviderBadge provider="Grok" large /><small>ยังไม่เปิดใช้งาน · Coming later</small></button>
            </div>
            <div className={`video-model-field ${form.provider === "grok" ? "disabled" : ""}`}>
              <label htmlFor="video-model">Video Model</label>
              <select id="video-model" value={form.videoModel} disabled={form.provider !== "google-flow"} onChange={(event) => update("videoModel", event.target.value as VideoModel)}>
                <option value="abra_r2v_10s">Abra R2V 10s — Reference-to-Video · 10 วินาทีต่อฉาก</option>
                <option value="veo_3_1_i2v_lite">Veo 3.1 I2V Lite 8s — Legacy · 8 วินาทีต่อฉาก</option>
              </select>
              <small>{form.provider === "google-flow" ? `เลือก ${videoModelLabel(form.videoModel)} · ${sceneDurationSec} วินาทีต่อฉาก` : "Grok ยังไม่เปิดใช้งานใน Unit 1"}</small>
            </div>
            <div className="scene-count-setting">
              <label htmlFor="scene-count">จำนวนฉาก</label>
              <div>
                <select id="scene-count" value={effectiveSceneCount} onChange={(event) => changeSceneCount(Number(event.target.value))}>
                  {Array.from({ length: 10 }, (_, index) => index + 1).map((count) => <option value={count} key={count}>{count} ฉาก</option>)}
                </select>
                <button type="button" disabled={savingDefault} onClick={() => void setDefaultSceneCount()}>{savingDefault ? "กำลังบันทึก…" : "ตั้งเป็นค่าเริ่มต้น"}</button>
              </div>
              <small>{preferenceMessage || `รวม ${totalSeconds} วินาทีด้วย ${videoModelLabel(form.videoModel)}`}</small>
            </div>
          </div>
        </div>
      </section>

      <section className="panel create-section scenes-section"><div className="section-title"><h2>3. Storyboard — กำหนดเองหรือสุ่มจาก Prompt กลาง</h2><span>ใส่ข้อความเฉพาะฉากเมื่อมีรายละเอียดชัดเจน หรือเว้นว่างให้ระบบสร้างจาก Prompt กลางและอารมณ์ภาพยนตร์</span><strong>{effectiveSceneCount} ฉาก · {totalSeconds} วินาที</strong></div>
        <div className="scene-grid dynamic-scenes">{form.sceneInputs.map((scene, index) => <div className="scene-card scene-input-card" key={index}><div><strong>ฉาก {index + 1}</strong><button type="button" disabled={form.sceneInputs.length <= 1} aria-label={`ลบฉาก ${index + 1}`} onClick={() => removeScene(index)}><Trash2 /></button></div><textarea value={scene} onChange={(event) => update("sceneInputs", form.sceneInputs.map((value, sceneIndex) => sceneIndex === index ? event.target.value : value))} placeholder="เว้นว่างได้ — ระบบจะสุ่มเรื่องราวจาก Prompt กลางและอารมณ์ภาพยนตร์" /><small><strong>{scene.trim() ? "กำหนดเอง" : "สุ่มจาก Prompt กลาง"}</strong> · เว้นว่างได้ — ระบบจะสุ่มเรื่องราวจาก Prompt กลางและอารมณ์ภาพยนตร์</small></div>)}<button type="button" className="add-scene" disabled={form.sceneInputs.length >= 10} onClick={() => changeSceneCount(form.sceneInputs.length + 1)}><Plus /><span>เพิ่มฉาก</span><small>เพิ่มฉากว่างสำหรับสุ่มหรือกำหนดเอง</small></button></div>
      </section>

      <footer className="create-footer"><span>ส่งไป Dashboard &gt; Queue Story — จะยังไม่เจนวิดีโอในหน้านี้</span><div><button className="outline-btn footer-btn" disabled={busy} onClick={() => void perform(false)}><Save /> บันทึกร่าง</button><button className="primary footer-btn" disabled={busy || !valid} onClick={() => void perform(true)}><Send /> สร้างวิดีโอและโปรเจกต์</button></div></footer>
    </div>

    <aside className="project-summary panel"><div className="summary-title"><h2>สรุปโปรเจกต์</h2><span>{valid ? "พร้อมเตรียมคิว" : "กรอกข้อมูล"}</span><b>{valid ? "100%" : "40%"}</b></div><div className="summary-project"><small>PROJECT</small><strong>{form.title || "ยังไม่ได้ตั้งชื่อ"}</strong><span>ID {projectId || "—"}</span></div><div className="summary-character auto-summary"><UserRound /><span><strong>{character?.name || "สร้างอัตโนมัติ"}</strong><small>{form.career || "รอระบุอาชีพ"}</small><i><b>{form.gender === "female" ? "หญิง" : "ชาย"}</b></i></span></div><label className="summary-label">ระบบหลัก</label><ProviderBadge provider="Google Flow" large /><div className="summary-video-model"><small>VIDEO MODEL</small><strong>{videoModelLabel(form.videoModel)}</strong><span>{sceneDurationSec} วินาทีต่อฉาก</span></div><div className="summary-mood"><small>อารมณ์ภาพยนตร์</small><strong>{form.cinematicMood === "อื่นๆ" ? form.customMood.trim() || "อื่นๆ" : form.cinematicMood}</strong></div><div className="summary-metrics"><div><b>▣</b><strong>{effectiveSceneCount}</strong><span>ฉาก</span></div><div><b>◷</b><strong>{totalSeconds}</strong><span>วินาทีเมื่อเข้าคิว</span></div></div><div className="summary-scene-sources"><span><strong>{customSceneCount}</strong> กำหนดเอง</span><span><strong>{randomSceneCount}</strong> สุ่มจาก Prompt กลาง</span></div><div className="readiness"><div><span>Pipeline</span><b>3 ขั้นตอน</b></div><p>✓ Character พร้อมก่อน Storyboard</p><p>✓ ฉากที่กรอกใช้ข้อความนั้นเป็น source of truth</p><p>✓ ฉากว่างสุ่มจาก Prompt กลาง + Mood</p></div></aside>
    </div>
  </div></AppShell>;
}
