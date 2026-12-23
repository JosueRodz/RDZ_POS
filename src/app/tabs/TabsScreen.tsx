import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Ban,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  Clock,
  GitMerge,
  Pencil,
  Plus,
  RefreshCw,
  Table as TableIcon,
  User,
  Users,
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
import { ManagerPinPrompt } from "@/components/ManagerPinPrompt";
import { useI18n, type DictKey } from "@/lib/i18n";
import { DEFAULT_IVU_RATES, calcTaxes, formatMoney, subtotalCents } from "@/lib/money";
import {
  cancelTab,
  groupTabsByTable,
  isOpenTab,
  mergePreview,
  mergeTabs,
  openTab,
  sameTabScope,
  siblingOpenTabs,
  tabTotalCents,
  voidTab,
} from "@/lib/register/tabs";
import { MergeTabsDialog, type SiblingTabRow } from "@/app/register/TabActionsDialogs";
import { pos } from "@/lib/tauri";
import { isReservationOverdue } from "@/lib/reservations/status";
import { useSession } from "@/store/session";
import type { ReservationRecord, TabRecord } from "@/lib/types";

type TableFilter = "all" | "occupied" | "free" | "reserved";

interface NewTabDraft {
  tableNumber: number | null;
  guestName: string;
  guestCount: string;
}

interface ReservationDraft {
  id?: string;
  guestName: string;
  partySize: string;
  reservedAt: string;
  tableNumber: string;
  notes: string;
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIso(local: string): string | null {
  if (!local) return null;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function formatReservationTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "--";
  return date.toLocaleString(locale === "es" ? "es" : "en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const CONFLICT_WINDOW_MS = 2 * 60 * 60 * 1000;

function formatTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "--";
  return date.toLocaleTimeString(locale === "es" ? "es" : "en", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";

export function TabsScreen() {
  const locale = useI18n((s) => s.locale);
  const t = useI18n((s) => s.t);
  const session = useSession((s) => s.session);
  const navigate = useNavigate();
  const money = (cents: number) => formatMoney(cents, locale);

  const [tabs, setTabs] = useState<TabRecord[]>([]);
  const [reservations, setReservations] = useState<ReservationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [filter, setFilter] = useState<TableFilter>("all");

  const [pickerTabs, setPickerTabs] = useState<TabRecord[] | null>(null);
  const [pickerTable, setPickerTable] = useState<number | null>(null);
  const [newTabDraft, setNewTabDraft] = useState<NewTabDraft | null>(null);
  const [creating, setCreating] = useState(false);

  const [voidTarget, setVoidTarget] = useState<TabRecord | null>(null);
  const [pendingVoidTab, setPendingVoidTab] = useState<TabRecord | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);
  const [managerPromptOpen, setManagerPromptOpen] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<TabRecord | null>(null);
  const [discardBusy, setDiscardBusy] = useState(false);
  const [mergeSource, setMergeSource] = useState<TabRecord | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);

  const [reservationDraft, setReservationDraft] = useState<ReservationDraft | null>(null);
  const [reservationConflict, setReservationConflict] = useState<string | null>(null);
  const [savingReservation, setSavingReservation] = useState(false);
  const [seatWarning, setSeatWarning] = useState<ReservationRecord | null>(null);
  const [seating, setSeating] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    try {
      const [allTabs, booked] = await Promise.all([
        pos.listTabs("open"),
        pos.listReservations("booked"),
      ]);
      setTabs(allTabs.filter((tab) => isOpenTab(tab) && sameTabScope(tab, session)));
      setReservations(booked);
      setUpdatedAt(new Date());
    } catch {
      setTabs([]);
      setReservations([]);
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  const tableCount = session?.tableCount ?? 0;
  const groups = useMemo(() => groupTabsByTable(tabs), [tabs]);
  const reservationsByTable = useMemo(() => {
    const map = new Map<number, ReservationRecord[]>();
    for (const reservation of reservations) {
      const list = map.get(reservation.tableNumber) ?? [];
      list.push(reservation);
      map.set(reservation.tableNumber, list);
    }
    return map;
  }, [reservations]);

  const tableRows = useMemo(() => {
    return Array.from({ length: tableCount }, (_, index) => {
      const number = index + 1;
      const openTabs = groups.byTable.get(number) ?? [];
      const reserved = reservationsByTable.get(number) ?? [];
      return { number, openTabs, reserved };
    }).filter(({ number, openTabs, reserved }) => {
      if (filter === "occupied") return openTabs.length > 0;
      if (filter === "free") return openTabs.length === 0;
      if (filter === "reserved") return reserved.length > 0;
      void number;
      return true;
    });
  }, [tableCount, groups, reservationsByTable, filter]);

  const occupiedCount = tableRows.filter((row) => row.openTabs.length > 0).length;
  const freeCount = tableRows.filter((row) => row.openTabs.length === 0).length;
  const reservedCount = tableRows.filter((row) => row.reserved.length > 0).length;

  function openRegister(tab: TabRecord) {
    setPickerTabs(null);
    setPickerTable(null);
    navigate("/register", { state: { tabId: tab.id } });
  }

  function startNewTab(tableNumber: number | null) {
    setPickerTabs(null);
    setPickerTable(null);
    setNewTabDraft({ tableNumber, guestName: "", guestCount: "" });
  }

  async function createTab() {
    if (!newTabDraft || !session) return;
    const guestName = newTabDraft.guestName.trim();
    if (!guestName) {
      toast.error(t("tabs.guestNameRequired"));
      return;
    }
    setCreating(true);
    try {
      const tab = await openTab({
        session,
        tabType: newTabDraft.tableNumber === null ? "takeout" : "dine_in",
        tableNumber: newTabDraft.tableNumber,
        guestName,
        guestCount: newTabDraft.guestCount ? Number(newTabDraft.guestCount) : null,
      });
      setNewTabDraft(null);
      navigate("/register", { state: { tabId: tab.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  }

  function voidAmountCents(tab: TabRecord): number {
    const rates = session?.taxes?.length ? session.taxes : DEFAULT_IVU_RATES;
    const tax = calcTaxes(tab.lines, rates).reduce((sum, t) => sum + t.amountCents, 0);
    return subtotalCents(tab.lines) + tax;
  }

  function requestVoid(tab: TabRecord) {
    setPickerTabs(null);
    setPickerTable(null);
    setVoidReason("");
    if (session?.staffRole === "manager") {
      setVoidTarget(tab);
      return;
    }
    setPendingVoidTab(tab);
    setManagerPromptOpen(true);
  }

  async function confirmVoid() {
    if (!voidTarget || !session?.staffId) return;
    const reason = voidReason.trim();
    if (!reason) {
      toast.error(t("tabs.voidReasonRequired"));
      return;
    }
    setVoidBusy(true);
    try {
      await voidTab(voidTarget, voidAmountCents(voidTarget), reason, session.staffId);
      toast.success(t("tabs.tabVoided", { label: voidTarget.label }));
      setVoidTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setVoidBusy(false);
    }
  }

  const mergeRows: SiblingTabRow[] = useMemo(() => {
    if (!mergeSource) return [];
    const rates = session?.taxes?.length ? session.taxes : DEFAULT_IVU_RATES;
    return siblingOpenTabs(tabs, mergeSource).map((tab) => {
      const preview = mergePreview(mergeSource, tab, rates);
      return {
        tab,
        label: tab.label,
        guestLabel: tab.guestName ?? tab.customerName ?? tab.label,
        totalCents: tabTotalCents(tab),
        hasOrderDiscount: !!tab.orderDiscount,
        previewTotalCents: preview.totalCents,
        droppedCents: preview.droppedCents,
      };
    });
  }, [mergeSource, tabs, session]);

  async function confirmMerge(destinationTabId: string) {
    if (!mergeSource || !session?.staffId || mergeBusy) return;
    setMergeBusy(true);
    try {
      const result = await mergeTabs({
        sourceTabId: mergeSource.id,
        destinationTabId,
        staffId: session.staffId,
      });
      toast.success(t("tabs.mergedInto", { label: result.destination.label }));
      setMergeSource(null);
      setPickerTabs(null);
      setPickerTable(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMergeBusy(false);
    }
  }

  async function confirmDiscard() {
    if (!discardTarget) return;
    setDiscardBusy(true);
    try {
      await cancelTab(discardTarget);
      toast.success(t("tabs.emptyTabDiscarded"));
      setDiscardTarget(null);
      setPickerTabs(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscardBusy(false);
    }
  }

  function reservationDraftFrom(reservation?: ReservationRecord, tableNumber?: number): ReservationDraft {
    return {
      id: reservation?.id,
      guestName: reservation?.guestName ?? "",
      partySize: reservation ? String(reservation.partySize) : "",
      reservedAt: reservation
        ? toLocalInput(reservation.reservedAt)
        : toLocalInput(new Date(Date.now() + 30 * 60 * 1000).toISOString()).slice(0, 16),
      tableNumber: String(reservation?.tableNumber ?? tableNumber ?? 1),
      notes: reservation?.notes ?? "",
    };
  }

  function reservationConflictMessage(draft: ReservationDraft): string | null {
    const tableNumber = Math.trunc(Number(draft.tableNumber));
    const iso = toIso(draft.reservedAt);
    if (!iso) return null;
    const openAtTable = groups.byTable.get(tableNumber) ?? [];
    const overlapping = reservations.find(
      (reservation) =>
        reservation.tableNumber === tableNumber &&
        reservation.id !== draft.id &&
        Math.abs(new Date(reservation.reservedAt).getTime() - new Date(iso).getTime()) <
          CONFLICT_WINDOW_MS,
    );
    if (overlapping) {
      return t("tabs.reservationConflict", { table: tableNumber, guest: overlapping.guestName });
    }
    if (openAtTable.length > 0) {
      return `Table ${tableNumber} currently has ${openAtTable.length} open tab(s). Reserving it anyway will not disturb the current guests.`;
    }
    return null;
  }

  async function persistReservation(draft: ReservationDraft) {
    if (!session?.staffId) return;
    const guestName = draft.guestName.trim();
    const partySize = Math.trunc(Number(draft.partySize));
    const reservedAt = toIso(draft.reservedAt);
    const tableNumber = Math.trunc(Number(draft.tableNumber));
    if (!guestName) {
      toast.error(t("tabs.guestNameRequired"));
      return;
    }
    if (!Number.isFinite(partySize) || partySize < 1) {
      toast.error(t("tabs.partySizeMin"));
      return;
    }
    if (!reservedAt) {
      toast.error(t("tabs.reservationTimeRequired"));
      return;
    }
    if (!Number.isFinite(tableNumber) || tableNumber < 1 || tableNumber > tableCount) {
      toast.error(t("tabs.tableRange", { max: tableCount }));
      return;
    }
    const existing = draft.id ? reservations.find((r) => r.id === draft.id) : undefined;
    await pos.upsertReservation({
      id: draft.id ?? "",
      tableNumber,
      guestName,
      partySize,
      reservedAt,
      notes: draft.notes.trim() || null,
      status: existing?.status ?? "booked",
      createdBy: existing?.createdBy ?? session.staffId,
      updatedBy: session.staffId,
      createdAt: existing?.createdAt ?? "",
      updatedAt: "",
    });
  }

  async function saveReservation(force = false) {
    if (!reservationDraft) return;
    const conflict = reservationConflictMessage(reservationDraft);
    if (conflict && !force) {
      setReservationConflict(conflict);
      return;
    }
    setSavingReservation(true);
    try {
      await persistReservation(reservationDraft);
      toast.success(reservationDraft.id ? t("tabs.reservationUpdated") : t("tabs.reservationCreated"));
      setReservationDraft(null);
      setReservationConflict(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingReservation(false);
    }
  }

  async function markReservationStatus(
    reservation: ReservationRecord,
    status: "cancelled" | "no-show",
  ) {
    if (!session?.staffId) return;
    try {
      await pos.upsertReservation({
        ...reservation,
        status,
        updatedBy: session.staffId,
      });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function doSeat(reservation: ReservationRecord) {
    if (!session?.staffId) return;
    setSeating(true);
    try {
      const tab = await openTab({
        session,
        tabType: "dine_in",
        tableNumber: reservation.tableNumber,
        guestName: reservation.guestName,
        guestCount: reservation.partySize,
      });
      await pos.upsertReservation({
        ...reservation,
        status: "seated",
        updatedBy: session.staffId,
      });
      setSeatWarning(null);
      navigate("/register", { state: { tabId: tab.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSeating(false);
    }
  }

  function seatReservation(reservation: ReservationRecord) {
    const openAtTable = groups.byTable.get(reservation.tableNumber) ?? [];
    if (openAtTable.length > 0) {
      setSeatWarning(reservation);
      return;
    }
    void doSeat(reservation);
  }

  function tabCardActions(tab: TabRecord) {
    const hasSiblings = siblingOpenTabs(tabs, tab).length > 0;
    return (
      <div className="flex items-center gap-1 shrink-0">
        {hasSiblings ? (
          <Button
            variant="ghost"
            className="h-auto px-2 py-1 text-xs font-bold text-orange-600 hover:bg-orange-50 flex items-center gap-1"
            onClick={() => {
              setMergeSource(tab);
              setPickerTabs(null);
              setPickerTable(null);
            }}
          >
            <GitMerge className="w-3.5 h-3.5" /> {t("tabs.mergeTabs")}
          </Button>
        ) : null}
        {tab.lines.length === 0 ? (
          <Button
            variant="ghost"
            className="h-auto px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50"
            onClick={() => setDiscardTarget(tab)}
          >
            {t("tabs.discard")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            className="h-auto px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50"
            onClick={() => requestVoid(tab)}
          >
            {t("tabs.void")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="h-20 bg-white border-b border-gray-200 px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <TableIcon className="w-6 h-6 text-orange-500" />
          <h1 className="text-xl font-bold text-gray-900">{t("tabs.management")}</h1>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                { id: "all", label: "register.all" },
                { id: "occupied", label: "tabs.occupied" },
                { id: "free", label: "tabs.free" },
                { id: "reserved", label: "tabs.reserved" },
              ] as { id: TableFilter; label: DictKey }[]
            ).map(({ id, label }) => (
              <Button
                key={id}
                onClick={() => setFilter(id)}
                className={
                  filter === id
                    ? "h-auto px-3 py-1.5 rounded-full bg-orange-500 text-white text-xs font-bold shadow-sm"
                    : "h-auto px-3 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-gray-600 text-xs font-medium hover:bg-gray-100 transition"
                }
              >
                {t(label)}
              </Button>
            ))}
          </div>

          <Button
            onClick={() => setReservationDraft(reservationDraftFrom())}
            className="h-auto bg-white text-orange-600 border border-orange-200 px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-sm hover:bg-orange-50 transition active:scale-95"
          >
            <CalendarClock className="w-4 h-4" /> {t("tabs.newReservation")}
          </Button>

          <Button
            onClick={() => navigate("/settings", { state: { tab: "register" } })}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 shadow-md hover:bg-orange-600 transition active:scale-95"
          >
            <Plus className="w-4 h-4" /> New Table
          </Button>
        </div>
      </header>

      <div className="bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-6 text-sm text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-green-500" />
            {t("tabs.free")}: <b className="text-gray-900">{freeCount}</b>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-orange-500" />
            {t("tabs.occupied")}: <b className="text-gray-900">{occupiedCount}</b>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-blue-500" />
            {t("tabs.reserved")}: <b className="text-gray-900">{reservedCount}</b>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-purple-500" />
            {t("tabs.takeout")}: <b className="text-gray-900">{groups.takeout.length}</b>
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-gray-400">
          <Button
            variant="ghost"
            title={t("common.refresh")}
            onClick={() => void load()}
            className="h-auto p-1.5 rounded-md hover:bg-gray-100"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <span>
            Last updated:{" "}
            {updatedAt ? updatedAt.toLocaleTimeString(locale === "es" ? "es" : "en") : "--"}
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
            {tableRows.map(({ number, openTabs, reserved }) => {
              const occupied = openTabs.length > 0;
              const total = openTabs.reduce((sum, tab) => sum + tabTotalCents(tab), 0);
              const first = openTabs[0];
              const reservation = reserved[0];
              return (
                <div
                  key={number}
                  onClick={() => {
                    if (occupied) {
                      setPickerTable(number);
                      setPickerTabs(openTabs);
                    } else {
                      startNewTab(number);
                    }
                  }}
                  className="bg-white border border-gray-200 rounded-2xl shadow-sm hover:shadow-md transition-all overflow-hidden cursor-pointer"
                >
                  <div className="flex items-center justify-between px-5 pt-4 pb-2">
                    <div className="flex items-center gap-3">
                      <span className="text-xl font-extrabold text-gray-900">#{number}</span>
                      {occupied ? (
                        <span className="bg-orange-100 border border-orange-200 text-orange-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
                          {t("tabs.occupied")}
                        </span>
                      ) : (
                        <span className="bg-green-100 border border-green-200 text-green-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
                          {t("tabs.free")}
                        </span>
                      )}
                      {openTabs.length > 1 ? (
                        <span className="bg-gray-100 text-gray-600 text-[11px] font-bold px-2 py-0.5 rounded-full">
                          {openTabs.length} tabs
                        </span>
                      ) : null}
                      {reservation && !occupied ? (
                        <span className="bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-bold px-2.5 py-1 rounded-full">
                          {t("tabs.reserved")}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="px-5 pb-3 space-y-1.5 text-xs text-gray-500">
                    {occupied ? (
                      <>
                        <p className="flex items-center gap-2">
                          <Users className="w-4 h-4 text-gray-400" />
                          {first.guestName ?? first.customerName ?? "Guest"}
                          {openTabs.length > 1 ? ` +${openTabs.length - 1} more` : ""}
                        </p>
                        <p className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-gray-400" />
                          Since {formatTime(first.openedAt, locale)}
                        </p>
                      </>
                    ) : !reservation ? (
                      <p className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-gray-400" /> No guests
                      </p>
                    ) : null}
                    {reservation ? (
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex items-center gap-2 min-w-0">
                          <Calendar className="w-4 h-4 shrink-0 text-blue-400" />
                          <span className="truncate">
                            {reservation.guestName} · {reservation.partySize}p ·{" "}
                            {formatReservationTime(reservation.reservedAt, locale)}
                          </span>
                        </p>
                        {isReservationOverdue(reservation) ? (
                          <span className="shrink-0 bg-red-100 border border-red-200 text-red-700 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                            {t("tabs.overdue")}
                          </span>
                        ) : (
                          <span className="shrink-0 bg-blue-100 border border-blue-200 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                            {t("tabs.reserved")}
                          </span>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {occupied ? (
                    <div className="mx-5 mb-4 bg-gray-50 border border-gray-100 rounded-xl p-4">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-medium text-gray-500">
                          Table total ({openTabs.length} check{openTabs.length === 1 ? "" : "s"})
                        </span>
                        <span className="text-base font-bold text-green-600">
                          {money(total)}
                        </span>
                      </div>
                    </div>
                  ) : !reservation ? (
                    <div className="px-5 pb-5">
                      <Button
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          startNewTab(number);
                        }}
                        className="h-auto w-full bg-green-50 border border-green-200 text-green-700 py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 hover:bg-green-100 transition active:scale-[0.98]"
                      >
                        <Plus className="w-4 h-4" /> Start New Order
                      </Button>
                    </div>
                  ) : null}
                  {reservation ? (
                    <div className="px-5 pb-5 flex items-center gap-2 flex-wrap">
                      <Button
                        onClick={(event) => {
                          event.stopPropagation();
                          seatReservation(reservation);
                        }}
                        disabled={seating}
                        className="h-auto flex-1 min-w-24 bg-orange-500 text-white px-3 py-2 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 hover:bg-orange-600 transition disabled:opacity-50"
                      >
                        <CalendarCheck className="w-4 h-4" /> Seat
                      </Button>
                      <Button
                        variant="ghost"
                        title={t("tabs.editReservation")}
                        onClick={(event) => {
                          event.stopPropagation();
                          setReservationDraft(reservationDraftFrom(reservation));
                        }}
                        className="h-auto p-2 rounded-lg text-gray-500 hover:bg-gray-100"
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        title={t("tabs.cancelReservation")}
                        onClick={(event) => {
                          event.stopPropagation();
                          void markReservationStatus(reservation, "cancelled");
                        }}
                        className="h-auto p-2 rounded-lg text-gray-500 hover:bg-red-100 hover:text-red-600"
                      >
                        <CalendarX className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        title={t("tabs.markNoShow")}
                        onClick={(event) => {
                          event.stopPropagation();
                          void markReservationStatus(reservation, "no-show");
                        }}
                        className="h-auto p-2 rounded-lg text-gray-500 hover:bg-gray-100"
                      >
                        <Ban className="w-4 h-4" />
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
            {tableRows.length === 0 ? (
              <div className="col-span-full py-16 text-center text-sm text-gray-400">
                {t("tabs.noTablesMatch")}
              </div>
            ) : null}
          </div>
        </div>

        <aside className="w-72 shrink-0 border-l border-gray-200 bg-gray-50/60 flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 bg-white flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900">{t("tabs.takeout")}</h2>
            <Button
              onClick={() => startNewTab(null)}
              className="h-auto px-2.5 py-1 text-xs font-bold rounded-lg bg-orange-500 text-white hover:bg-orange-600 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> New
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {groups.takeout.length === 0 ? (
              <p className="text-xs text-gray-400 py-6 text-center">
                {t("tabs.noTakeoutOrders")}
              </p>
            ) : null}
            {groups.takeout.map((tab) => (
              <div
                key={tab.id}
                onClick={() => openRegister(tab)}
                className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm hover:border-orange-300 cursor-pointer transition"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-gray-800 truncate">
                    {tab.guestName ?? tab.customerName ?? "Takeout"}
                  </span>
                  <span className="text-sm font-bold text-green-600">
                    {money(tabTotalCents(tab))}
                  </span>
                </div>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-[11px] text-gray-400">
                    {tab.lines.length} item{tab.lines.length === 1 ? "" : "s"}
                  </span>
                  <span className="text-[11px] text-gray-400">
                    {formatTime(tab.openedAt, locale)}
                  </span>
                </div>
                {siblingOpenTabs(tabs, tab).length > 0 ? (
                  <div className="mt-2">
                    <Button
                      variant="ghost"
                      className="h-auto px-2 py-1 text-[11px] font-bold text-orange-600 hover:bg-orange-50 flex items-center gap-1"
                      onClick={(event) => {
                        event.stopPropagation();
                        setMergeSource(tab);
                      }}
                    >
                      <GitMerge className="w-3.5 h-3.5" /> {t("tabs.mergeTabs")}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </aside>
      </div>

      {/* Tab picker */}
      <Dialog
        open={pickerTabs !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPickerTabs(null);
            setPickerTable(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Table {pickerTable}</DialogTitle>
            <DialogDescription>
              {t("tabs.selectCheck")}
            </DialogDescription>
          </DialogHeader>
          {pickerTabs ? (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {pickerTabs.map((tab) => (
                <div
                  key={tab.id}
                  className="flex items-center justify-between gap-3 bg-gray-50 border border-gray-100 rounded-xl px-4 py-3"
                >
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => openRegister(tab)}
                  >
                    <div className="flex items-center gap-2">
                      <User className="w-4 h-4 text-gray-400" />
                      <span className="font-bold text-gray-800 truncate">
                        {tab.guestName ?? tab.customerName ?? "Guest"}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">
                      {tab.lines.length} item{tab.lines.length === 1 ? "" : "s"} ·{" "}
                      {money(tabTotalCents(tab))} · since{" "}
                      {formatTime(tab.openedAt, locale)}
                    </div>
                  </button>
                  {tabCardActions(tab)}
                </div>
              ))}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => pickerTable !== null && startNewTab(pickerTable)}
            >
              <Plus className="w-4 h-4 mr-1" /> New Tab
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Guest name dialog */}
      <Dialog
        open={newTabDraft !== null}
        onOpenChange={(open) => {
          if (!open && !creating) setNewTabDraft(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {newTabDraft?.tableNumber === null
                ? t("tabs.newTakeout")
                : t("tabs.newTabTable", { number: newTabDraft?.tableNumber ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("tabs.guestNameRequiredNew")}
            </DialogDescription>
          </DialogHeader>
          {newTabDraft ? (
            <div className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>{t("tabs.guestName")}</label>
                <input
                  autoFocus
                  type="text"
                  value={newTabDraft.guestName}
                  onChange={(event) =>
                    setNewTabDraft({ ...newTabDraft, guestName: event.target.value })
                  }
                  className={FIELD_CLASS}
                  placeholder={t("tabs.guestPlaceholder")}
                />
              </div>
              {newTabDraft.tableNumber !== null ? (
                <div>
                  <label className={LABEL_CLASS}>{t("tabs.guestsOptional")}</label>
                  <input
                    type="number"
                    min="1"
                    value={newTabDraft.guestCount}
                    onChange={(event) =>
                      setNewTabDraft({ ...newTabDraft, guestCount: event.target.value })
                    }
                    className={FIELD_CLASS}
                  />
                </div>
              ) : null}
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={creating}
                  onClick={() => setNewTabDraft(null)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  disabled={creating || !newTabDraft.guestName.trim()}
                  onClick={() => void createTab()}
                >
                  {creating ? t("tabs.opening") : t("tabs.openTabAction")}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Manager authorization for cashier-initiated voids */}
      <ManagerPinPrompt
        open={managerPromptOpen}
        description={t("tabs.voidManagerPin")}
        onOpenChange={setManagerPromptOpen}
        onVerified={() => {
          setManagerPromptOpen(false);
          if (pendingVoidTab) {
            setVoidTarget(pendingVoidTab);
            setPendingVoidTab(null);
          }
        }}
      />

      {/* Void reason */}
      <Dialog
        open={voidTarget !== null}
        onOpenChange={(open) => {
          if (!open && !voidBusy) setVoidTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("tabs.voidTab")}</DialogTitle>
            <DialogDescription>
              {voidTarget
                ? `${voidTarget.guestName ?? voidTarget.label} · ${money(
                    voidAmountCents(voidTarget),
                  )} will be reversed (subtotal + estimated tax). No sale is created.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className={LABEL_CLASS}>{t("tabs.reasonRequired")}</label>
              <textarea
                autoFocus
                rows={3}
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
                className={`${FIELD_CLASS} resize-none`}
                placeholder={t("tabs.voidPlaceholder")}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={voidBusy}
                onClick={() => setVoidTarget(null)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                disabled={voidBusy || !voidReason.trim()}
                className="bg-red-600 hover:bg-red-700 text-white"
                onClick={() => void confirmVoid()}
              >
                {voidBusy ? t("tabs.voiding") : t("tabs.voidTab")}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Discard empty tab */}
      <ConfirmDialog
        open={discardTarget !== null}
        title={t("tabs.discardConfirm")}
        description={
          discardTarget
            ? t("tabs.discardBody", { name: discardTarget.guestName ?? discardTarget.label })
            : undefined
        }
        confirmLabel={t("tabs.discard")}
        destructive
        pending={discardBusy}
        onOpenChange={(open) => {
          if (!open && !discardBusy) setDiscardTarget(null);
        }}
        onConfirm={() => void confirmDiscard()}
      />

      {/* Merge tabs */}
      <MergeTabsDialog
        open={mergeSource !== null}
        onOpenChange={(open) => {
          if (!open && !mergeBusy) setMergeSource(null);
        }}
        sourceLabel={mergeSource ? (mergeSource.guestName ?? mergeSource.label) : ""}
        siblings={mergeRows}
        money={money}
        busy={mergeBusy}
        onConfirm={(destinationTabId) => void confirmMerge(destinationTabId)}
      />

      {/* Reservation create/edit */}
      <Dialog
        open={reservationDraft !== null}
        onOpenChange={(open) => {
          if (!open && !savingReservation) {
            setReservationDraft(null);
            setReservationConflict(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {reservationDraft?.id ? t("tabs.editReservation") : t("tabs.newReservation")}
            </DialogTitle>
            <DialogDescription>
              Booked reservations reserve the table until seated, cancelled, or
              marked no-show.
            </DialogDescription>
          </DialogHeader>
          {reservationDraft ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className={LABEL_CLASS}>{t("tabs.guestName")}</label>
                  <input
                    autoFocus
                    type="text"
                    value={reservationDraft.guestName}
                    onChange={(event) =>
                      setReservationDraft({
                        ...reservationDraft,
                        guestName: event.target.value,
                      })
                    }
                    className={FIELD_CLASS}
                    placeholder={t("tabs.reservationGuestPlaceholder")}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("tabs.partySize")}</label>
                  <input
                    type="number"
                    min="1"
                    value={reservationDraft.partySize}
                    onChange={(event) =>
                      setReservationDraft({
                        ...reservationDraft,
                        partySize: event.target.value,
                      })
                    }
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>{t("tabs.table")}</label>
                  <select
                    value={reservationDraft.tableNumber}
                    onChange={(event) =>
                      setReservationDraft({
                        ...reservationDraft,
                        tableNumber: event.target.value,
                      })
                    }
                    className={FIELD_CLASS}
                  >
                    {Array.from({ length: tableCount }, (_, index) => (
                      <option key={index + 1} value={String(index + 1)}>
                        Table {index + 1}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className={LABEL_CLASS}>{t("tabs.dateTime")}</label>
                  <input
                    type="datetime-local"
                    value={reservationDraft.reservedAt}
                    onChange={(event) =>
                      setReservationDraft({
                        ...reservationDraft,
                        reservedAt: event.target.value,
                      })
                    }
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="col-span-2">
                  <label className={LABEL_CLASS}>{t("tabs.notesOptional")}</label>
                  <textarea
                    rows={2}
                    value={reservationDraft.notes}
                    onChange={(event) =>
                      setReservationDraft({
                        ...reservationDraft,
                        notes: event.target.value,
                      })
                    }
                    className={`${FIELD_CLASS} resize-none`}
                  />
                </div>
              </div>
              {reservationConflict ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-800">
                  <p>{reservationConflict}</p>
                  <div className="flex gap-2 mt-2">
                    <Button
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => setReservationConflict(null)}
                    >
                      {t("tabs.goBack")}
                    </Button>
                    <Button
                      className="h-8 text-xs bg-amber-600 hover:bg-amber-700 text-white"
                      disabled={savingReservation}
                      onClick={() => void saveReservation(true)}
                    >
                      {t("tabs.saveAnyway")}
                    </Button>
                  </div>
                </div>
              ) : null}
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={savingReservation}
                  onClick={() => {
                    setReservationDraft(null);
                    setReservationConflict(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  disabled={savingReservation}
                  onClick={() => void saveReservation()}
                >
                  {savingReservation
                    ? "Saving."
                    : reservationDraft.id
                      ? "Save Changes"
                      : "Reserve"}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Seat onto occupied table */}
      <ConfirmDialog
        open={seatWarning !== null}
        title={t("tabs.tableAlreadyOpen")}
        description={
          seatWarning
            ? t("tabs.seatWarningBody", {
                table: seatWarning.tableNumber,
                count: (groups.byTable.get(seatWarning.tableNumber) ?? []).length,
                guest: seatWarning.guestName,
              })
            : undefined
        }
        confirmLabel={t("tabs.seatAnyway")}
        pending={seating}
        onOpenChange={(open) => {
          if (!open && !seating) setSeatWarning(null);
        }}
        onConfirm={() => {
          if (seatWarning) void doSeat(seatWarning);
        }}
      />
    </div>
  );
}
