import { pos } from "@/lib/tauri";

/** Any active manager's local PIN authorizes a cashier action. */
export async function verifyManagerPin(pin: string): Promise<boolean> {
  if (pin.length < 4) return false;
  const staff = await pos.listStaff();
  for (const member of staff) {
    if (!member.active || member.role !== "manager") continue;
    if (await pos.verifyPin(member.id, pin)) return true;
  }
  return false;
}
