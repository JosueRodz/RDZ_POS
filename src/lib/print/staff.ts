import { pos } from "@/lib/tauri";

/**
 * Resolve a staff id to the roster name for printing. Returns "Staff" when the
 * id is missing or unknown - ids are long and never printed.
 */
export async function resolveStaffName(staffId: string | null | undefined): Promise<string> {
  if (!staffId) return "Staff";
  try {
    const staff = await pos.listStaff();
    return staff.find((member) => member.id === staffId)?.name ?? "Staff";
  } catch {
    return "Staff";
  }
}
