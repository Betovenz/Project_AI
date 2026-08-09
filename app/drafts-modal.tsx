"use client";

import Link from "next/link";
import { FilePenLine, Plus, Trash2 } from "lucide-react";
import { ModalFrame } from "./shared-modals";

export type DraftRow = { id: string; title: string; updatedLabel: string; modelLabel: string };

export function DraftsModal({
  open, onClose, drafts, busy, onQueue, onDelete,
}: {
  open: boolean;
  onClose: () => void;
  drafts: DraftRow[];
  busy: string;
  onQueue: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return <ModalFrame open={open} title="ร่างโปรเจกต์ทั้งหมด" onClose={onClose} className="bv-drafts-modal">
    <div className="bv-drafts-list">
      {drafts.length === 0 && <div className="bv-drafts-empty">ยังไม่มี Draft Project</div>}
      {drafts.map((draft) => <article key={draft.id} className="bv-drafts-row">
        <span className="bv-drafts-icon" aria-hidden="true"><FilePenLine /></span>
        <div className="bv-drafts-body">
          <strong>{draft.title}</strong>
          <small>{draft.updatedLabel}</small>
          <small className="bv-drafts-model">{draft.modelLabel}</small>
        </div>
        <div className="bv-drafts-actions">
          <Link href={`/create-project?id=${draft.id}`}><FilePenLine />แก้ไข</Link>
          <button type="button" disabled={Boolean(busy)} onClick={() => onQueue(draft.id)}>
            <Plus />{busy === `queue-${draft.id}` ? "กำลังเพิ่ม..." : "คิว"}
          </button>
          <button type="button" className="delete" disabled={Boolean(busy)} onClick={() => onDelete(draft.id)}>
            <Trash2 />{busy === `delete-draft-${draft.id}` ? "กำลังลบ..." : "ลบ"}
          </button>
        </div>
      </article>)}
    </div>
  </ModalFrame>;
}
