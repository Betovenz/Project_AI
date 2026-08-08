import { Smartphone } from "lucide-react";
import { OperationsPage } from "../operations-page";

export default function TikTokAdbPage() {
  return <OperationsPage active="tiktok-adb" title="โพสต์ TikTok ADB" description="พื้นที่เตรียมงานเผยแพร่ผ่านอุปกรณ์ ADB" icon={Smartphone} note="หน้านี้เป็น navigation shell เท่านั้น ระบบจะไม่โพสต์ TikTok จริงและไม่เรียก runner หรือ extension" actionLabel="โพสต์ TikTok ADB (ยังไม่เปิดใช้งาน)" />;
}
