import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, PackageCheck, Plus, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ManagerPinPrompt } from "@/components/ManagerPinPrompt";
import { useI18n } from "@/lib/i18n";
import { pos } from "@/lib/tauri";
import { useSession } from "@/store/session";
import { pushPendingReceivingUpdate, syncPendingReceivings } from "@/lib/sync/pendingReceivings";
import type { InventoryItem, PendingReceiving, PendingReceivingLine } from "@/lib/types";
import { formatMoney } from "@/lib/money";

type Tab = "pending" | "confirmed" | "rejected";

export function PendingInbox() {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const session = useSession((s) => s.session);
  const [active, setActive] = useState<Tab>("pending");
  const [items, setItems] = useState<PendingReceiving[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editLines, setEditLines] = useState<Record<string, PendingReceivingLine[]>>({});
  const [dupWarnings, setDupWarnings] = useState<Record<string, boolean>>({});
  const [pinFor, setPinFor] = useState<{ id: string; action: "confirm" | "reject" | "reverse" } | null>(null);
  const [overrideDup, setOverrideDup] = useState<Record<string, boolean>>({});
  const [expenseCategory, setExpenseCategory] = useState<Record<string, string>>({});
  const [newItemFor, setNewItemFor] = useState<{ prId: string; idx: number } | null>(null);
  const [newItemName, setNewItemName] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("pcs");
  const [creatingItem, setCreatingItem] = useState(false);

  const handleSync = async () => {
    if (!session?.companyId) {
      toast.error("No company");
      return;
    }
    setLoading(true);
    try {
      const n = await syncPendingReceivings(session.companyId, session.locationId);
      toast.success(n > 0 ? `Synced ${n} receivings` : "Inbox up to date");
      await load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const load = async (withSync = true) => {
    setLoading(true);
    try {
      if (withSync && session?.companyId) {
        await syncPendingReceivings(session.companyId, session.locationId);
      }
      const [list, inv] = await Promise.all([
        pos.listPendingReceivings(active, 100),
        pos.listInventory(false),
      ]);
      setItems(list);
      setInventory(inv);
      // dup check
      const dups: Record<string, boolean> = {};
      for (const pr of list) {
        if (pr.status !== "pending") continue;
        const dup = await pos.checkDuplicateReceiving(pr.fingerprint, pr.id);
        dups[pr.id] = !!dup;
      }
      setDupWarnings(dups);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const invById = useMemo(() => Object.fromEntries(inventory.map((i) => [i.id, i])), [inventory]);

  const startEdit = (pr: PendingReceiving) => {
    // Agent-proposed stock ids may not exist on this terminal (e.g. demo-seed
    // ids from another inventory) — treat them as unmatched so the manager
    // assigns a real item or creates one, instead of a dead-end blank select.
    const sanitized = pr.lines.map((l) =>
      l.stockItemId && !invById[l.stockItemId]
        ? { ...l, stockItemId: null, matchFlag: "unmatched" as const }
        : { ...l },
    );
    setEditLines((prev) => ({ ...prev, [pr.id]: sanitized }));
    setExpenseCategory((prev) => ({ ...prev, [pr.id]: prev[pr.id] ?? "Inventory purchases" }));
    setExpanded(pr.id);
  };

  const updateLine = (prId: string, idx: number, patch: Partial<PendingReceivingLine>) => {
    setEditLines((prev) => {
      const arr = [...(prev[prId] ?? [])];
      arr[idx] = { ...arr[idx], ...patch };
      // auto convert if receiptQty changed and item has purchaseToStock
      if (patch.receiptQty !== undefined || patch.stockItemId !== undefined) {
        const line = arr[idx];
        if (line.stockItemId) {
          const item = invById[line.stockItemId];
          if (item?.purchaseToStock && item.purchaseToStock > 0) {
            line.convertedQty = line.receiptQty * item.purchaseToStock;
          } else {
            line.convertedQty = line.receiptQty;
          }
        }
      }
      return { ...prev, [prId]: arr };
    });
  };

  const onConfirm = async (pr: PendingReceiving) => {
    const lines = editLines[pr.id] ?? pr.lines;
    // validate no unmatched
    const unmatched = lines.filter((l) => !l.stockItemId || !invById[l.stockItemId]);
    if (unmatched.length > 0) {
      toast.error(t("pending.unmatchedRemaining" as never) ?? "Assign all lines to stock items");
      return;
    }
    if (dupWarnings[pr.id] && !overrideDup[pr.id]) {
      toast.error(t("pending.duplicateBlock" as never) ?? "Duplicate — confirm override required");
      return;
    }
    const confirmedBy = session?.staffId ?? session?.staffName ?? "unknown";
    // conversion corrections
    const corrections: [string, number][] = [];
    for (let i = 0; i < lines.length; i++) {
      const edited = lines[i];
      if (!edited.stockItemId) continue;
      const item = invById[edited.stockItemId];
      if (!item) continue;
      const receiptQty = edited.receiptQty;
      if (receiptQty > 0) {
        const implied = edited.convertedQty / receiptQty;
        if (item.purchaseToStock && Math.abs(implied - item.purchaseToStock) > 0.001) {
          corrections.push([edited.stockItemId!, implied]);
        } else if (!item.purchaseToStock && Math.abs(implied - 1) > 0.001) {
          corrections.push([edited.stockItemId!, implied]);
        }
      }
    }
    try {
      const updated = await pos.confirmPendingReceiving({
        id: pr.id,
        confirmedBy,
        lines,
        conversionCorrections: corrections.length ? corrections : undefined,
        expenseCategory: expenseCategory[pr.id] ?? "Inventory purchases",
      });
      // push confirmed status to Firestore so next sync doesn't clobber it
      await pushPendingReceivingUpdate(updated);
      toast.success(t("pending.confirmed" as never) ?? "Receiving confirmed");
      setPinFor(null);
      setOverrideDup((p) => ({ ...p, [pr.id]: false }));
      await load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const onReverse = async (pr: PendingReceiving) => {
    const reversedBy = session?.staffId ?? session?.staffName ?? "unknown";
    try {
      await pos.reversePendingReceiving(pr.id, reversedBy);
      toast.success("Receiving reversed — stock adjusted");
      setPinFor(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const openCreateItem = (pr: PendingReceiving, idx: number) => {
    const line = (editLines[pr.id] ?? pr.lines)[idx];
    setNewItemName(line?.receiptDescription ?? "");
    // map receiptUnit to valid InventoryUnit, fallback to pcs
    const validUnits = ["pcs", "kg", "g", "L", "mL", "box"] as const;
    const u = (line?.receiptUnit ?? "pcs").toLowerCase();
    setNewItemUnit((validUnits as readonly string[]).includes(u) ? u : "pcs");
    setNewItemFor({ prId: pr.id, idx });
  };

  const createNewItem = async () => {
    if (!newItemFor) return;
    const name = newItemName.trim();
    if (!name) {
      toast.error("Name required");
      return;
    }
    setCreatingItem(true);
    try {
      const created = await pos.upsertInventoryItem({
        id: "",
        sku: null,
        name,
        categoryId: null,
        unit: newItemUnit as InventoryItem["unit"],
        quantity: 0,
        minThreshold: 0,
        active: true,
        unitCostCents: 0,
        parLevel: 0,
        purchaseUnit: null,
        purchaseToStock: null,
        usageUnit: null,
        supplier: null,
        supplierAliases: [],
        createdAt: 0,
        updatedAt: 0,
      });
      // refresh inventory and assign
      const inv = await pos.listInventory(false);
      setInventory(inv);
      updateLine(newItemFor.prId, newItemFor.idx, { stockItemId: created.id, matchFlag: "matched" } as Partial<PendingReceivingLine>);
      toast.success(`Created ${created.name}`);
      setNewItemFor(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingItem(false);
    }
  };

  const onReject = async (pr: PendingReceiving) => {
    const rejectedBy = session?.staffId ?? session?.staffName ?? "unknown";
    try {
      const updated = await pos.rejectPendingReceiving(pr.id, rejectedBy);
      await pushPendingReceivingUpdate(updated);
      toast.success(t("pending.rejected" as never) ?? "Rejected");
      setPinFor(null);
      await load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  if (!session) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex gap-2">
          {(["pending", "confirmed", "rejected"] as Tab[]).map((tab) => (
            <Button key={tab} variant={active === tab ? "default" : "outline"} size="sm" onClick={() => setActive(tab)}>
              {t(`pending.${tab}` as never)} {active === tab ? `(${items.length})` : ""}
            </Button>
          ))}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleSync()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> {t("pending.sync" as never)}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void load(false)} disabled={loading}>
            {t("pending.refresh" as never)}
          </Button>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-gray-400 py-8 text-center">{t("pending.empty" as never) ?? "No receivings"}</p>
      ) : (
        <div className="space-y-3">
          {items.map((pr) => {
            const lines = editLines[pr.id] ?? pr.lines;
            const unmatched = lines.filter(
              (l) => l.matchFlag === "unmatched" || !l.stockItemId || !invById[l.stockItemId],
            ).length;
            const isDup = dupWarnings[pr.id];
            const isExpanded = expanded === pr.id;
            return (
              <div key={pr.id} className="border rounded-xl bg-white p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-sm">{pr.supplierName} {pr.invoiceNumber ? `· ${pr.invoiceNumber}` : ""}</p>
                    <p className="text-xs text-gray-400">
                      {pr.invoiceDate ?? ""} · {formatMoney(pr.grandTotalCents, locale)} · {pr.lines.length} lines
                      {pr.submittedByKeyName ? ` · via ${pr.submittedByKeyName}` : ""}
                    </p>
                    <p className="text-xs font-mono text-gray-300">{pr.fingerprint}</p>
                  </div>
                  <span className={`text-xs px-2 py-1 rounded-full ${pr.status === "pending" ? "bg-amber-100 text-amber-700" : pr.status === "confirmed" ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-600"}`}>
                    {pr.status}
                  </span>
                </div>

                {isDup && pr.status === "pending" && (
                  <div className="flex items-center gap-2 text-xs bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>Duplicate fingerprint — already exists</span>
                    <label className="ml-auto flex items-center gap-1">
                      <input type="checkbox" checked={!!overrideDup[pr.id]} onChange={(e) => setOverrideDup((p) => ({ ...p, [pr.id]: e.target.checked }))} />
                      Override
                    </label>
                  </div>
                )}
                {unmatched > 0 && pr.status === "pending" && (
                  <p className="text-xs text-orange-600">{unmatched} unmatched lines — assign stock items before confirming</p>
                )}

                {isExpanded ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-gray-400">
                        <tr>
                          <th className="text-left p-1">Receipt</th>
                          <th className="text-left p-1">Receipt Qty</th>
                          <th className="text-left p-1">Converted</th>
                          <th className="text-left p-1">Match</th>
                          <th className="text-left p-1">Stock item</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l, idx) => (
                          <tr key={idx} className="border-t">
                            <td className="p-1">{l.receiptDescription} {l.sku ? `· ${l.sku}` : ""}</td>
                            <td className="p-1">
                              {pr.status === "pending" ? (
                                <input className="w-16 border rounded px-1 py-0.5" type="number" value={l.receiptQty} onChange={(e) => updateLine(pr.id, idx, { receiptQty: Number(e.target.value) })} />
                              ) : (
                                l.receiptQty
                              )}{" "}
                              {l.receiptUnit}
                            </td>
                            <td className="p-1">
                              {pr.status === "pending" ? (
                                <input className="w-16 border rounded px-1 py-0.5" type="number" value={l.convertedQty} onChange={(e) => updateLine(pr.id, idx, { convertedQty: Number(e.target.value) })} />
                              ) : (
                                l.convertedQty
                              )}
                            </td>
                            <td className="p-1">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] ${l.matchFlag === "matched" ? "bg-green-100 text-green-700" : l.matchFlag === "ambiguous" ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-600"}`}>
                                {l.matchFlag}
                              </span>
                            </td>
                            <td className="p-1">
                              {pr.status === "pending" ? (
                                <div className="flex items-center gap-1">
                                  <select className="border rounded px-1 py-0.5 max-w-[140px]" value={l.stockItemId ?? ""} onChange={(e) => updateLine(pr.id, idx, { stockItemId: e.target.value || null, matchFlag: e.target.value ? "matched" : "unmatched" } as Partial<PendingReceivingLine>)}>
                                    <option value="">— unmatched —</option>
                                    {inventory.map((it) => (
                                      <option key={it.id} value={it.id}>{it.name} ({it.unit})</option>
                                    ))}
                                  </select>
                                  {!l.stockItemId || !invById[l.stockItemId] ? (
                                    <Button size="sm" variant="ghost" className="h-6 px-1 text-[10px]" onClick={() => openCreateItem(pr, idx)}>
                                      <Plus className="w-3 h-3" /> New
                                    </Button>
                                  ) : null}
                                </div>
                              ) : (
                                (l.stockItemId ? invById[l.stockItemId]?.name ?? l.stockItemId : "—")
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {isExpanded && pr.status === "pending" && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-gray-500">{t("pending.expenseCategory" as never)}:</span>
                    <select
                      className="border rounded px-2 py-1"
                      value={expenseCategory[pr.id] ?? "Inventory purchases"}
                      onChange={(e) => setExpenseCategory((prev) => ({ ...prev, [pr.id]: e.target.value }))}
                    >
                      <option value="Inventory purchases">Inventory purchases</option>
                      <option value="Cost of Goods Sold">Cost of Goods Sold</option>
                      <option value="Supplies">Supplies</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  {pr.status === "pending" && !isExpanded && (
                    <Button size="sm" variant="outline" onClick={() => startEdit(pr)}>Review & Edit</Button>
                  )}
                  {pr.status === "pending" && isExpanded && (
                    <>
                      <Button size="sm" onClick={() => setPinFor({ id: pr.id, action: "confirm" })} className="bg-green-600 hover:bg-green-700">
                        <PackageCheck className="w-4 h-4" /> Confirm
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => setPinFor({ id: pr.id, action: "reject" })}>
                        <X className="w-4 h-4" /> Reject
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setExpanded(null)}>Close</Button>
                    </>
                  )}
                  {pr.status !== "pending" && !isExpanded && (
                    <Button size="sm" variant="ghost" onClick={() => setExpanded(pr.id)}>Details</Button>
                  )}
                  {pr.status === "confirmed" && isExpanded && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setPinFor({ id: pr.id, action: "reverse" })} className="text-red-600 border-red-200">
                        Reverse
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setExpanded(null)}>Close</Button>
                    </>
                  )}
                  {pr.status === "rejected" && isExpanded && (
                    <Button size="sm" variant="ghost" onClick={() => setExpanded(null)}>Close</Button>
                  )}
                </div>

                {pinFor?.id === pr.id && (
                  <ManagerPinPrompt
                    open={true}
                    onOpenChange={(o) => !o && setPinFor(null)}
                    onVerified={() => {
                      if (pinFor.action === "confirm") void onConfirm(pr);
                      else if (pinFor.action === "reject") void onReject(pr);
                      else void onReverse(pr);
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Global new stock item dialog */}
      <Dialog open={!!newItemFor} onOpenChange={(o) => !o && setNewItemFor(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Create stock item</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs text-gray-500">Name</label>
              <Input value={newItemName} onChange={(e) => setNewItemName(e.target.value)} placeholder="Tomatoes" />
            </div>
            <div>
              <label className="text-xs text-gray-500">Unit</label>
              <select className="w-full border rounded px-2 py-1.5 text-sm bg-white" value={newItemUnit} onChange={(e) => setNewItemUnit(e.target.value)}>
                <option value="pcs">pcs</option>
                <option value="kg">kg</option>
                <option value="g">g</option>
                <option value="L">L</option>
                <option value="mL">mL</option>
                <option value="box">box</option>
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNewItemFor(null)}>Cancel</Button>
            <Button onClick={() => void createNewItem()} disabled={creatingItem || !newItemName.trim()}>{creatingItem ? "..." : "Create & assign"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
