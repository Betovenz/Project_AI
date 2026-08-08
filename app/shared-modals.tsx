"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, LoaderCircle, Play, Trash2, X } from "lucide-react";

const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

type ModalFrameProps = {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  closeDisabled?: boolean;
  className?: string;
};

export function ModalFrame({ open, title, children, onClose, closeDisabled = false, className = "" }: ModalFrameProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  useEffect(() => {
    closeRef.current = onClose;
    closeDisabledRef.current = closeDisabled;
  }, [closeDisabled, onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      const first = dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE);
      (first || dialogRef.current)?.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !closeDisabledRef.current) {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) || []);
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="bv-modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !closeDisabled) closeRef.current();
    }}>
      <div ref={dialogRef} className={`bv-modal-card ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className="bv-modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="bv-modal-close" aria-label="ปิดหน้าต่าง" disabled={closeDisabled} onClick={() => closeRef.current()}><X /></button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

type ConfirmDeleteModalProps = {
  open: boolean;
  title: string;
  itemName: string;
  description: string;
  pending: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmDeleteModal({ open, title, itemName, description, pending, error = "", onCancel, onConfirm }: ConfirmDeleteModalProps) {
  const confirmGuardRef = useRef(false);
  useEffect(() => {
    if (!open || !pending) confirmGuardRef.current = false;
  }, [open, pending]);
  const confirmOnce = () => {
    if (pending || confirmGuardRef.current) return;
    confirmGuardRef.current = true;
    onConfirm();
  };

  return <ModalFrame open={open} title={title} onClose={onCancel} closeDisabled={pending} className="bv-confirm-modal">
    <div className="bv-confirm-body">
      <span className="bv-confirm-icon"><AlertTriangle /></span>
      <div><strong>{itemName}</strong><p>{description}</p></div>
    </div>
    {error && <div className="bv-modal-error" role="alert">{error}</div>}
    <footer className="bv-modal-actions">
      <button type="button" className="bv-modal-cancel" disabled={pending} onClick={onCancel}>Cancel</button>
      <button type="button" className="bv-modal-delete" disabled={pending} onClick={confirmOnce}>
        {pending ? <LoaderCircle className="spin" /> : <Trash2 />}{pending ? "กำลังลบ..." : "Delete"}
      </button>
    </footer>
  </ModalFrame>;
}

type VideoModalProps = {
  open: boolean;
  source: string;
  poster?: string;
  projectTitle: string;
  projectId: string;
  onClose: () => void;
};

export function VideoModal({ open, source, poster, projectTitle, projectId, onClose }: VideoModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!open) return;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = 0;
      video.load();
    }
    return () => {
      if (video && !video.paused) video.pause();
      if (video) video.currentTime = 0;
    };
  }, [open, source]);

  return <ModalFrame open={open} title={projectTitle} onClose={onClose} className="bv-video-modal">
    <div className="bv-video-project"><span>Project ID</span><strong>{projectId}</strong></div>
    <div className="bv-video-stage">
      <video ref={videoRef} src={source} poster={poster} controls autoPlay playsInline preload="metadata" />
    </div>
    <footer className="bv-video-actions"><button type="button" onClick={onClose}><X />ปิดวิดีโอ</button></footer>
  </ModalFrame>;
}

export function StatusToast({ message, tone = "success", onClose }: { message: string; tone?: "success" | "error"; onClose: () => void }) {
  if (!message) return null;
  return <div className={`bv-status-toast ${tone}`} role="status">
    {tone === "success" ? <Check /> : <AlertTriangle />}<span>{message}</span>
    <button type="button" aria-label="ปิดข้อความ" onClick={onClose}><X /></button>
  </div>;
}

export function VideoPlayButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="bv-video-open" aria-label={label} onClick={onClick}><Play /></button>;
}
