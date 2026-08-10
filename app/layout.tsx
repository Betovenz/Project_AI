import type { Metadata } from "next";
import "@fontsource/noto-sans-thai/400.css";
import "@fontsource/noto-sans-thai/500.css";
import "@fontsource/noto-sans-thai/600.css";
import "@fontsource/noto-sans-thai/700.css";
import "./globals.css";
import "./dashboard-v2.css";
import "./characters-v2.css";
import "./operations.css";
import "./video-model.css";
import "./sidebar-flow-status.css";
import "./create-project-settings.css";
import "./shared-modals.css";
import "./logs-modal.css";
import "./drafts-modal.css";
import "./characters-drawer.css";
import "./results-cards.css";

export const metadata: Metadata = {
  title: "Blue Viral — Unit 1",
  description: "Blue Viral career-story production pipeline for Google Flow and Grok.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="th"><body>{children}</body></html>;
}
