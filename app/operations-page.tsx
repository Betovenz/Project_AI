import type { LucideIcon } from "lucide-react";
import { Clock3 } from "lucide-react";
import { AppShell } from "./ui";

type OperationsPageProps = {
  active: string;
  title: string;
  description: string;
  icon: LucideIcon;
  note: string;
  actionLabel: string;
};

export function OperationsPage({ active, title, description, icon: Icon, note, actionLabel }: OperationsPageProps) {
  return <AppShell active={active}>
    <div className="page operations-page">
      <header className="page-head">
        <div><h1>{title}</h1><p>{description}</p></div>
        <span className="operations-status"><Clock3 /> รอเปิดใช้งาน</span>
      </header>
      <section className="panel operations-shell" aria-labelledby={`${active}-title`}>
        <span className="operations-icon"><Icon /></span>
        <div>
          <h2 id={`${active}-title`}>ส่วนงานนี้ยังไม่เปิดใช้งาน</h2>
          <p>{note}</p>
        </div>
        <button type="button" className="primary" disabled aria-disabled="true">{actionLabel}</button>
      </section>
    </div>
  </AppShell>;
}
