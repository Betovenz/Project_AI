import { MonitorSmartphone } from "lucide-react";
import { OperationsPage } from "../operations-page";

export default function DeviceManagerPage() {
  return <OperationsPage active="devices" title="Device Manager" description="จัดการอุปกรณ์ที่ใช้กับงานเผยแพร่" icon={MonitorSmartphone} note="ยังไม่มีอุปกรณ์ที่พร้อมใช้งาน ระบบจะเปิดการจัดการเมื่อทีม Pipeline ส่ง device contract ที่อนุมัติแล้ว" actionLabel="เพิ่มอุปกรณ์ (ยังไม่เปิดใช้งาน)" />;
}
