import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { loadPromos, normalizePromoCode, savePromos, validatePromoInput, type Promo } from "@/lib/promotions";
import { useSettings } from "@/store/settings";
import type { DiscountKind } from "@/lib/types";

const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

export function PromosCard() {
  const t = useI18n((s) => s.t);
  const [promos, setPromos] = useState<Promo[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Promo | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<DiscountKind>("percent");
  const [value, setValue] = useState("");
  const [active, setActive] = useState(true);
  const [toDelete, setToDelete] = useState<Promo | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setPromos(await loadPromos());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  async function persist(next: Promo[]) {
    await savePromos(next);
    useSettings.getState().markSaved();
    setPromos(next);
  }

  function openNew() {
    setIsNew(true);
    setEditing(null);
    setCode("");
    setKind("percent");
    setValue("");
    setActive(true);
  }

  function openEdit(p: Promo) {
    setIsNew(false);
    setEditing(p);
    setCode(p.code);
    setKind(p.kind);
    setValue(p.kind === "percent" ? String(p.percent ?? "") : ((p.fixedCents ?? 0) / 100).toFixed(2));
    setActive(p.active);
  }

  async function saveForm() {
    const percent = kind === "percent" ? Number(value.replace(",", ".")) : 0;
    const fixedCents = kind === "fixed" ? Math.round(Number(value.replace(",", ".")) * 100) : 0;
    const errKey = validatePromoInput(code, kind, percent, fixedCents);
    if (errKey === "code-required") return toast.error(t("discount.codeRequired"));
    if (errKey === "percent-range") return toast.error(t("discount.capExceeded"));
    if (errKey === "amount-positive") return toast.error(t("discount.invalidValue"));
    const normalized = normalizePromoCode(code);
    const duplicate = promos.some(
      (p) => normalizePromoCode(p.code) === normalized && (!editing || p.id !== editing.id),
    );
    if (duplicate) return toast.error(t("discount.codeDuplicate"));

    const promo: Promo = {
      id: editing?.id ?? crypto.randomUUID(),
      code: code.trim(),
      kind,
      percent: kind === "percent" ? percent : null,
      fixedCents: kind === "fixed" ? fixedCents : null,
      active,
    };
    const next = editing ? promos.map((p) => (p.id === promo.id ? promo : p)) : [...promos, promo];
    try {
      await persist(next);
      setEditing(null);
      setIsNew(false);
      toast.success(t("settings.saved"));
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function toggleActive(p: Promo) {
    const next = promos.map((x) => (x.id === p.id ? { ...x, active: !x.active } : x));
    try {
      await persist(next);
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    try {
      await persist(promos.filter((p) => p.id !== toDelete.id));
      setToDelete(null);
      toast.success(t("settings.saved"));
    } catch (err) {
      toast.error(String(err));
    }
  }

  const dialogOpen = isNew || editing !== null;

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-lg font-bold text-gray-900">{t("discount.promosTitle")}</h2>
          <Button
            size="sm"
            onClick={openNew}
            className="h-auto bg-orange-500 text-white px-3 py-1.5 rounded-lg font-bold hover:bg-orange-600 flex items-center gap-1"
          >
            <Plus className="w-4 h-4" /> {t("discount.addPromo")}
          </Button>
        </div>
        <p className="text-xs text-gray-400 mb-4">{t("discount.promosHelp")}</p>
        {loading ? (
          <p className="text-sm text-gray-400 py-4 text-center">{t("common.loading")}</p>
        ) : promos.length === 0 ? (
          <p className="text-sm text-gray-400 py-4 text-center">{t("settings.noCategories")}</p>
        ) : (
          <ul className="space-y-2">
            {promos.map((p) => (
              <li key={p.id} className="flex items-center justify-between bg-white border border-gray-100 rounded-xl px-4 py-3 shadow-sm">
                <div className="min-w-0">
                  <span className="font-bold text-gray-800 uppercase">{p.code}</span>
                  <span className="ml-2 text-xs text-gray-400">
                    {p.kind === "percent" ? `${p.percent}%` : `$${((p.fixedCents ?? 0) / 100).toFixed(2)}`}
                  </span>
                  {!p.active ? <span className="ml-2 text-[10px] font-bold uppercase text-gray-400">{t("discount.active")}: off</span> : null}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="flex items-center gap-1 text-xs text-gray-500">
                    <input type="checkbox" checked={p.active} onChange={() => void toggleActive(p)} className="h-4 w-4 rounded accent-orange-500" />
                    {t("discount.active")}
                  </label>
                  <Button variant="ghost" className="h-auto p-1.5 rounded text-gray-500 hover:bg-orange-100 hover:text-orange-600" onClick={() => openEdit(p)}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button variant="ghost" className="h-auto p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600" onClick={() => setToDelete(p)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={(o) => { if (!o) { setEditing(null); setIsNew(false); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{isNew ? t("discount.newPromo") : t("discount.editPromo")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className={LABEL_CLASS}>{t("discount.promoCode")}</label>
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="VERANO10" className="h-11 uppercase" autoFocus />
            </div>
            <div>
              <label className={LABEL_CLASS}>{t("discount.value")}</label>
              <div className="flex items-center gap-2">
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant={kind === "percent" ? "default" : "outline"} onClick={() => setKind("percent")} className={kind === "percent" ? "bg-orange-500 hover:bg-orange-600 text-white" : ""}>
                    {t("discount.percent")}
                  </Button>
                  <Button type="button" size="sm" variant={kind === "fixed" ? "default" : "outline"} onClick={() => setKind("fixed")} className={kind === "fixed" ? "bg-orange-500 hover:bg-orange-600 text-white" : ""}>
                    {t("discount.fixed")}
                  </Button>
                </div>
                <Input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder={kind === "percent" ? "10" : "5.00"} className="h-10 w-28" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 rounded accent-orange-500" />
              {t("discount.active")}
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setEditing(null); setIsNew(false); }}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void saveForm()} className="bg-orange-500 hover:bg-orange-600 text-white font-bold">
              {t("settings.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={toDelete !== null}
        title={t("discount.deletePromo")}
        description={toDelete ? t("discount.deletePromoDesc", { name: toDelete.code }) : undefined}
        confirmLabel={t("discount.deletePromo")}
        destructive
        onOpenChange={(o) => { if (!o) setToDelete(null); }}
        onConfirm={() => void confirmDelete()}
      />
    </section>
  );
}
