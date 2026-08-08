import { Settings } from "lucide-react";
import { OperationsPage } from "../operations-page";

export default function SettingsPage() {
  return <OperationsPage active="settings" title="Settings" description="ตั้งค่าการทำงานของ Blue Viral" icon={Settings} note="การตั้งค่าจะเปิดเมื่อมี persisted settings contract ที่อนุมัติแล้ว ขณะนี้ไม่มีการบันทึกค่าจำลอง" actionLabel="บันทึกการตั้งค่า (ยังไม่เปิดใช้งาน)" />;
}
