import { Globe2 } from "lucide-react";
import { OperationsPage } from "../operations-page";

export default function TikTokWebPage() {
  return <OperationsPage active="tiktok-web" title="โพสต์ TikTok Web" description="พื้นที่เตรียมงานเผยแพร่ผ่าน TikTok Web" icon={Globe2} note="หน้านี้เป็น navigation shell เท่านั้น ระบบจะไม่โพสต์ TikTok จริงจนกว่า workflow และสิทธิ์จะได้รับอนุมัติ" actionLabel="โพสต์ TikTok Web (ยังไม่เปิดใช้งาน)" />;
}
