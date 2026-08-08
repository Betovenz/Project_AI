import { History } from "lucide-react";
import { OperationsPage } from "../operations-page";

export default function HistoryPage() {
  return <OperationsPage active="history" title="History" description="ประวัติการทำงานของ Blue Viral" icon={History} note="ยังไม่มี history contract ที่อนุมัติ หน้านี้จึงไม่สร้างรายการสำเร็จจำลองและจะรออ่านข้อมูลจริงจาก backend" actionLabel="ส่งออกประวัติ (ยังไม่เปิดใช้งาน)" />;
}
