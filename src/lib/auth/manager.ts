import { pos } from "@/lib/tauri";

/** Any active manager's local PIN authorizes a cashier action. */
export async function verifyManagerPin(pin: string): Promise<boolean> {
  return (await verifyManagerIdentity(pin)) !== null;
}

/** Like verifyManagerPin, but returns the approving manager's staff id for audit. */
export async function verifyManagerIdentity(pin: string): Promise<{ id: string; name: string } | null> {
  if (pin.length < 4) return null;
  const staff = await pos.listStaff();
  for (const member of staff) {
    if (!member.active || member.role !== "manager") continue;
    if (await pos.verifyPin(member.id, pin)) return { id: member.id, name: member.name };
  }
  return null;
}
