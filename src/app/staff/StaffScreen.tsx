import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  Edit2,
  Plus,
  Power,
  RefreshCw,
  Search,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { pos } from "@/lib/tauri";
import { useSession } from "@/store/session";
import type { StaffRecord, StaffRole } from "@/lib/types";

type Filter = "all" | "active" | "inactive";
type Sort = "name" | "role" | "status";

interface StaffForm {
  id?: string;
  name: string;
  role: StaffRole;
  active: boolean;
  pin: string;
}

const EMPTY_FORM: StaffForm = {
  name: "",
  role: "cashier",
  active: true,
  pin: "",
};

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";

function roleLabel(role: StaffRole): string {
  return role === "manager" ? "Manager" : "Cashier";
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const source = parts.length > 0 ? parts : ["N", "S"];
  return source
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function roleClasses(role: StaffRole): string {
  return role === "manager"
    ? "inline-flex items-center px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold border border-blue-100 shadow-sm"
    : "inline-flex items-center px-2.5 py-1 rounded-full bg-orange-50 text-orange-700 text-xs font-bold border border-orange-100 shadow-sm";
}

function statusClasses(active: boolean): string {
  return active
    ? "inline-flex items-center px-2.5 py-1 rounded-full bg-green-50 text-green-700 text-xs font-bold border border-green-100 shadow-sm"
    : "inline-flex items-center px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold border border-red-100 shadow-sm";
}

function validatePin(pin: string): string | null {
  if (pin.length === 0) return null;
  if (!/^\d+$/.test(pin)) return "PIN must contain digits only";
  if (pin.length < 4) return "PIN must be at least 4 digits";
  if (pin.length > 8) return "PIN must be at most 8 digits";
  return null;
}

export function StaffScreen() {
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("name");
  const [form, setForm] = useState<StaffForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<{
    staff: StaffRecord;
    active: boolean;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const session = useSession((state) => state.session);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStaff(await pos.listStaff());
    } catch {
      setStaff([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const currentStaff =
    staff.find((member) => member.id === session?.staffId) ?? staff[0];
  const currentName =
    session?.staffName || currentStaff?.name || session?.companyName || "RDZ POS";
  const currentRole = currentStaff ? roleLabel(currentStaff.role) : "Cashier";

  const visibleStaff = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = staff.filter((member) => {
      if (filter === "active" && !member.active) return false;
      if (filter === "inactive" && member.active) return false;
      if (!needle) return true;
      return (
        member.name.toLowerCase().includes(needle) ||
        member.id.toLowerCase().includes(needle)
      );
    });
    return filtered.sort((a, b) => {
      if (sort === "role") return a.role.localeCompare(b.role);
      if (sort === "status") return Number(b.active) - Number(a.active);
      return a.name.localeCompare(b.name);
    });
  }, [staff, query, filter, sort]);

  function openAdd() {
    setFormError(null);
    setForm({ ...EMPTY_FORM });
  }

  function openEdit(member: StaffRecord) {
    setFormError(null);
    setForm({
      id: member.id,
      name: member.name,
      role: member.role,
      active: member.active,
      pin: "",
    });
  }

  async function submitForm(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const name = form.name.trim();
    if (!name) {
      setFormError("Name is required");
      return;
    }
    const pinError = validatePin(form.pin);
    if (pinError) {
      setFormError(pinError);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await pos.upsertStaff({
        id: form.id ?? null,
        name,
        role: form.role,
        active: form.active,
        pin: form.pin.length > 0 ? form.pin : null,
      });
      toast.success(form.id ? "Staff updated" : "Staff added");
      setForm(null);
      await load();
    } catch (err) {
      setFormError(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function submitStatusChange() {
    if (!confirm) return;
    if (confirm.staff.id === session?.staffId && !confirm.active) {
      toast.error("You cannot deactivate your own profile");
      setConfirm(null);
      return;
    }
    setConfirming(true);
    try {
      await pos.upsertStaff({
        id: confirm.staff.id,
        name: confirm.staff.name,
        role: confirm.staff.role,
        active: confirm.active,
        pin: null,
      });
      toast.success(confirm.active ? "Staff reactivated" : "Staff deactivated");
      setConfirm(null);
      await load();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <header className="h-20 flex items-center justify-between px-4 shrink-0 bg-white border-b border-gray-200">
        <div className="relative flex flex-1 shrink items-center max-w-2xl">
          <Search className="absolute left-3 w-4 h-4 text-gray-400" />
          <Input
            type="search"
            placeholder="Search staff..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-gray-100 border rounded-lg text-gray-500 focus:bg-white focus:border-orange-300 transition-all outline-none"
          />
        </div>

        <div className="flex items-center gap-4 ml-4">
          <Button
            variant="ghost"
            title="Refresh"
            className="p-2 hover:bg-gray-100 rounded-full"
            onClick={() => void load()}
          >
            <RefreshCw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </Button>

          <div className="flex items-center gap-3 bg-white px-4 py-2 border border-gray-100 rounded-xl shadow-sm">
            <span className="w-10 h-10 rounded-full bg-orange-500 text-white text-sm font-bold flex items-center justify-center">
              {initialsOf(currentName)}
            </span>
            <div className="flex flex-col">
              <span className="text-sm font-bold leading-none">{currentName}</span>
              <span className="text-[10px] text-gray-400 uppercase">{currentRole}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-hidden flex">
        <div className="flex-1 p-6 bg-white overflow-y-auto">
          <div className="flex justify-between items-center mb-4">
            <h1 className="text-xl font-bold text-gray-900">Staff Management</h1>
            <Button
              className="bg-orange-500 hover:bg-orange-600 text-white px-3 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-md"
              onClick={openAdd}
            >
              <Plus className="w-4 h-4" /> Add Staff
            </Button>
          </div>

          <div className="flex justify-between items-center mb-6 flex-wrap gap-3">
            <div className="flex gap-2 flex-wrap">
              {(["all", "active", "inactive"] as const).map((value) => (
                <Button
                  key={value}
                  onClick={() => setFilter(value)}
                  className={
                    filter === value
                      ? "px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                      : "px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                  }
                >
                  {value === "all"
                    ? "All Staff"
                    : value === "active"
                      ? "Active"
                      : "Inactive"}
                </Button>
              ))}
            </div>

            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
              className="px-3 py-2 bg-gray-50 border rounded-lg text-sm focus:border-orange-300 outline-none cursor-pointer"
            >
              <option value="name">Sort by: Name (A-Z)</option>
              <option value="role">Sort by: Role</option>
              <option value="status">Sort by: Status</option>
            </select>
          </div>

          <div className="border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left">
                <thead>
                  <tr className="bg-gray-50 text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                    <th className="text-left py-3 pl-4 pr-4 whitespace-nowrap">Name</th>
                    <th className="text-center py-3 px-4 whitespace-nowrap">Role</th>
                    <th className="text-left py-3 px-4 whitespace-nowrap">PIN</th>
                    <th className="text-right py-3 px-4 whitespace-nowrap">Status</th>
                    <th className="text-right py-3 pl-4 pr-4 whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-sm">
                  {visibleStaff.map((member) => (
                    <tr
                      key={member.id}
                      className="hover:bg-orange-50/30 transition-colors"
                    >
                      <td className="py-3 pl-4 pr-4">
                        <div className="flex items-center gap-3">
                          <span className="w-9 h-9 shrink-0 rounded-full bg-gray-100 text-gray-600 text-xs font-bold flex items-center justify-center uppercase">
                            {initialsOf(member.name)}
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-gray-900 truncate">
                              {member.name}
                            </div>
                            <div className="text-xs text-gray-400 mt-0.5 truncate">
                              ID: {member.id}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="text-center py-3 px-4">
                        <span className={roleClasses(member.role)}>
                          {roleLabel(member.role)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={
                            member.pinSet
                              ? "text-xs font-bold text-green-700"
                              : "text-xs font-bold text-amber-600"
                          }
                        >
                          {member.pinSet ? "Set" : "Not set"}
                        </span>
                      </td>
                      <td className="text-right py-3 px-4">
                        <span className={statusClasses(member.active)}>
                          {member.active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="text-right py-3 pl-4 pr-4">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            title="Edit"
                            onClick={() => openEdit(member)}
                            className="p-1.5 hover:bg-orange-100 rounded text-gray-600 hover:text-orange-600 transition"
                          >
                            <Edit2 className="w-4 h-4" />
                          </Button>
                          {member.active ? (
                            <Button
                              variant="ghost"
                              title={
                                member.id === session?.staffId
                                  ? "You cannot deactivate your own profile"
                                  : "Deactivate"
                              }
                              disabled={member.id === session?.staffId}
                              onClick={() => setConfirm({ staff: member, active: false })}
                              className="p-1.5 hover:bg-red-100 rounded text-gray-600 hover:text-red-600 transition disabled:opacity-30"
                            >
                              <Power className="w-4 h-4" />
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              title="Reactivate"
                              onClick={() => setConfirm({ staff: member, active: true })}
                              className="p-1.5 hover:bg-green-100 rounded text-gray-600 hover:text-green-600 transition"
                            >
                              <UserCheck className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {visibleStaff.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-sm text-gray-400">
                        {loading ? "Loading staff." : "No staff match this view."}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <Dialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setForm(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{form?.id ? "Edit Staff" : "Add New Staff"}</DialogTitle>
            <DialogDescription>
              {form?.id
                ? "Update the roster entry. Leave PIN blank to keep the current one."
                : "Create a roster entry. The PIN can be assigned now or on first login."}
            </DialogDescription>
          </DialogHeader>
          {form ? (
            <form onSubmit={(event) => void submitForm(event)} className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>Name</label>
                <input
                  autoFocus
                  type="text"
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                  className={FIELD_CLASS}
                  placeholder="Full name"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Role</label>
                  <select
                    value={form.role}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        role: event.target.value as StaffRole,
                      })
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="cashier">Cashier</option>
                    <option value="manager">Manager</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>
                    {form.id ? "New PIN (optional)" : "PIN (optional)"}
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={form.pin}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        pin: event.target.value.replace(/\D/g, "").slice(0, 8),
                      })
                    }
                    className={FIELD_CLASS}
                    placeholder="4-8 digits"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(event) =>
                    setForm({ ...form, active: event.target.checked })
                  }
                  className="h-4 w-4 rounded accent-orange-500"
                />
                Active (can sign in)
              </label>
              {formError ? (
                <p className="text-sm font-medium text-destructive">{formError}</p>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => setForm(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving." : form.id ? "Save Changes" : "Add Staff"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.active ? "Reactivate staff" : "Deactivate staff"}
        description={
          confirm
            ? confirm.active
              ? `${confirm.staff.name} will be able to sign in again.`
              : `${confirm.staff.name} will no longer appear on the login screen.`
            : undefined
        }
        confirmLabel={confirm?.active ? "Reactivate" : "Deactivate"}
        destructive={!confirm?.active}
        pending={confirming}
        onOpenChange={(open) => {
          if (!open && !confirming) setConfirm(null);
        }}
        onConfirm={() => void submitStatusChange()}
      />
    </div>
  );
}
