"use client";

import { useEffect, useState } from "react";
import { ExternalLink, LoaderCircle, RefreshCcw } from "lucide-react";
import { flowAccountPresentation } from "@/lib/client/flow-account-status.mjs";
import { connectFlowProvider, refreshFlowAccountStatus, useFlowAccountStatus } from "@/lib/client/flow-account-status-store";
import { grokAccountPresentation } from "@/lib/client/grok-account-status.mjs";
import { connectGrokProvider, refreshGrokAccountStatus, useGrokAccountStatus } from "@/lib/client/grok-account-status-store";
import { GoogleGIcon } from "./ui";
import { StatusToast } from "./shared-modals";

type BusyAction = "" | "flow-connect" | "flow-refresh" | "grok-connect" | "grok-refresh";

export function FlowAccountSidebarStatus() {
  const flowStatus = useFlowAccountStatus();
  const flow = flowAccountPresentation(flowStatus);
  const grokStatus = useGrokAccountStatus();
  const grok = grokAccountPresentation(grokStatus);
  const creditsMax = 20000;
  const creditsValue = flowStatus.remainingCredits;
  const [busy, setBusy] = useState<BusyAction>("");
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" }>({ message: "", tone: "success" });

  useEffect(() => {
    if (!notice.message) return;
    const timer = window.setTimeout(() => setNotice((current) => ({ ...current, message: "" })), 3600);
    return () => window.clearTimeout(timer);
  }, [notice.message]);

  const connectFlow = async () => {
    if (busy) return;
    setBusy("flow-connect");
    try {
      await connectFlowProvider();
      setNotice({ message: "Google Flow connection was refreshed.", tone: "success" });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Google Flow could not be opened.", tone: "error" });
    } finally {
      setBusy("");
    }
  };

  const refreshFlow = async () => {
    if (busy) return;
    setBusy("flow-refresh");
    await refreshFlowAccountStatus(undefined, true);
    setBusy("");
  };

  const connectGrok = async () => {
    if (busy) return;
    setBusy("grok-connect");
    try {
      await connectGrokProvider();
      setNotice({ message: "Grok connection was refreshed.", tone: "success" });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Grok connection could not be opened.", tone: "error" });
    } finally {
      setBusy("");
    }
  };

  const refreshGrok = async () => {
    if (busy) return;
    setBusy("grok-refresh");
    await refreshGrokAccountStatus(undefined, true);
    setBusy("");
  };

  return <>
    <div
      className={`sidebar-provider-status flow ${busy === "flow-connect" ? "connecting" : flow.tone}`}
      role="status"
      aria-live="polite"
      aria-label={`Google Flow ${busy === "flow-connect" ? "Connecting" : flow.connection}, ${flow.account}, ${flow.credits}`}
    >
      <div className="sidebar-provider-head">
        <span className="sidebar-provider-icon" aria-hidden="true"><GoogleGIcon /></span>
        <strong className="sidebar-provider-title">Google Flow</strong>
        <span className="sidebar-provider-pill">{busy === "flow-connect" ? "Connecting" : flow.connection}</span>
      </div>
      <div className={`sidebar-provider-row${flow.tone === "expired" ? " expired" : ""}`}>
        <small>Account</small>
        <span title={flow.account}>{flow.account}</span>
      </div>
      <div className="sidebar-provider-credits">
        {flow.canConnect ? (
          <button type="button" className="sidebar-provider-connect" disabled={Boolean(busy)} onClick={() => void connectFlow()}>
            {busy === "flow-connect" ? <LoaderCircle className="spin" /> : <ExternalLink />}{busy === "flow-connect" ? "Connecting..." : "Connect / Open Flow"}
          </button>
        ) : (
          <div className="sidebar-provider-row">
            <small>Remaining Credits</small>
            <span>{typeof creditsValue === "number" && creditsValue >= 0 ? `${creditsValue.toLocaleString()} / ${creditsMax.toLocaleString()}` : "—"}</span>
          </div>
        )}
        <button type="button" className="sidebar-provider-refresh" disabled={Boolean(busy)} aria-label="Refresh Google Flow connection" title="Refresh connection" onClick={() => void refreshFlow()}>
          <RefreshCcw className={busy === "flow-refresh" ? "spin" : ""} />
        </button>
      </div>
    </div>

    <div
      className={`sidebar-provider-status grok sidebar-grok-hidden ${busy === "grok-connect" ? "connecting" : grok.tone}`}
      role="status"
      aria-live="polite"
      aria-label={`Grok ${busy === "grok-connect" ? "Connecting" : grok.connection}, ${grok.account}, generation Coming later`}
    >
      <div className="sidebar-provider-head">
        <span className="sidebar-provider-icon grok" aria-hidden="true">G</span>
        <strong className="sidebar-provider-title">Grok</strong>
        <span className="sidebar-provider-pill">{busy === "grok-connect" ? "Connecting" : grok.connection}</span>
      </div>
      <div className="sidebar-provider-row">
        <small>Account</small>
        <span title={grok.account}>{grok.account}</span>
      </div>
      <div className="sidebar-provider-credits">
        {grok.canConnect ? (
          <button type="button" className="sidebar-provider-connect" disabled={Boolean(busy)} onClick={() => void connectGrok()}>
            {busy === "grok-connect" ? <LoaderCircle className="spin" /> : <ExternalLink />}{busy === "grok-connect" ? "Connecting..." : "Connect / Open Grok"}
          </button>
        ) : (
          <div className="sidebar-provider-row">
            <small>Generation</small>
            <span>Coming later</span>
          </div>
        )}
        <button type="button" className="sidebar-provider-refresh" disabled={Boolean(busy)} aria-label="Refresh Grok connection" title="Refresh connection" onClick={() => void refreshGrok()}>
          <RefreshCcw className={busy === "grok-refresh" ? "spin" : ""} />
        </button>
      </div>
    </div>

    <StatusToast message={notice.message} tone={notice.tone} onClose={() => setNotice((current) => ({ ...current, message: "" }))} />
  </>;
}
