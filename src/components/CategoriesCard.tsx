import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { loadCategoriesWithSeed } from "@/lib/register/categories";
import { pos } from "@/lib/tauri";
import type { Category } from "@/lib/types";

const FIELD_CLASS =
  "w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm";
const LABEL_CLASS =
  "block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1";
const SECTION_CARD =
  "bg-white border border-gray-100 rounded-2xl p-5 shadow-sm";

interface RenameTarget {
  category: Category;
  name: string;
}

export function CategoriesCard({ onChanged }: { onChanged?: () => void } = {}) {
  const t = useI18n((s) => s.t);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [rename, setRename] = useState<RenameTarget | null>(null);
  const [remove, setRemove] = useState<Category | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCategories(await loadCategoriesWithSeed());
    } catch {
      setCategories([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addCategory(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setAdding(true);
    try {
      await pos.upsertCategory({
        id: "",
        name,
        sort: categories.length,
        createdAt: 0,
        updatedAt: 0,
      });
      setNewName("");
      await load();
      onChanged?.();
      toast.success(t("settings.categoryAdded"));
    } catch (err) {
      toast.error(String(err));
    } finally {
      setAdding(false);
    }
  }

  async function saveRename() {
    if (!rename) return;
    const name = rename.name.trim();
    if (!name) {
      toast.error(t("settings.categoryNameRequired"));
      return;
    }
    try {
      await pos.upsertCategory({
        ...rename.category,
        name,
      });
      setRename(null);
      await load();
      onChanged?.();
      toast.success(t("settings.categoryRenamed"));
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= categories.length) return;
    const a = categories[index];
    const b = categories[target];
    try {
      await pos.upsertCategory({ ...a, sort: target });
      await pos.upsertCategory({ ...b, sort: index });
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(String(err));
    }
  }

  async function confirmRemove() {
    if (!remove) return;
    setRemoving(true);
    try {
      await pos.deleteCategory(remove.id);
      setRemove(null);
      await load();
      onChanged?.();
      toast.success(t("settings.categoryRemoved"));
    } catch (err) {
      toast.error(String(err));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className={SECTION_CARD}>
        <h2 className="text-lg font-bold text-gray-900 mb-4">{t("settings.menuCategories")}</h2>

        <form onSubmit={(event) => void addCategory(event)} className="flex gap-3 mb-4 flex-wrap">
          <input
            type="text"
            placeholder={t("settings.addCategoryPh")}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            className="flex-1 min-w-[160px] px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg focus:bg-white focus:border-orange-300 outline-none text-sm"
          />
          <Button
            type="submit"
            disabled={adding || !newName.trim()}
            className="h-auto bg-orange-500 text-white px-4 py-2 rounded-lg font-bold hover:bg-orange-600 transition flex items-center gap-2 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" /> {t("settings.addCategory")}
          </Button>
        </form>

        <ul className="space-y-2">
          {categories.map((category, index) => (
            <li
              key={category.id}
              className="flex items-center justify-between bg-white border border-gray-100 rounded-xl px-4 py-3 shadow-sm"
            >
              <div className="min-w-0">
                <span className="font-medium text-gray-800">{category.name}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                  disabled={index === 0}
                  onClick={() => void move(index, -1)}
                  title={t("settings.moveUp")}
                >
                  <ArrowUp className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                  disabled={index === categories.length - 1}
                  onClick={() => void move(index, 1)}
                  title={t("settings.moveDown")}
                >
                  <ArrowDown className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded text-gray-500 hover:bg-orange-100 hover:text-orange-600"
                  onClick={() =>
                    setRename({
                      category,
                      name: category.name,
                    })
                  }
                  title={t("settings.rename")}
                >
                  <Pencil className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  className="h-auto p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                  onClick={() => setRemove(category)}
                  title={t("settings.remove")}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </li>
          ))}
          {categories.length === 0 ? (
            <li className="py-6 text-center text-sm text-gray-400">
              {loading ? t("settings.loadingCategories") : t("settings.noCategories")}
            </li>
          ) : null}
        </ul>

        <p className="text-xs text-gray-400 mt-4">
          {t("settings.categoriesHelp")}
        </p>
      </div>

      <Dialog
        open={rename !== null}
        onOpenChange={(open) => {
          if (!open) setRename(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("settings.renameCategory")}</DialogTitle>
          </DialogHeader>
          {rename ? (
            <div className="space-y-3">
              <div>
                <label className={LABEL_CLASS}>{t("settings.name")}</label>
                <input
                  autoFocus
                  type="text"
                  value={rename.name}
                  onChange={(event) => setRename({ ...rename, name: event.target.value })}
                  className={FIELD_CLASS}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setRename(null)}>
                  {t("settings.cancel")}
                </Button>
                <Button onClick={() => void saveRename()}>
                  <Check className="w-4 h-4 mr-1" /> {t("settings.save")}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={remove !== null}
        title={t("settings.removeCategoryTitle")}
        description={
          remove
            ? t("settings.removeCategoryDesc", { name: remove.name })
            : undefined
        }
        confirmLabel={t("settings.remove")}
        destructive
        pending={removing}
        onOpenChange={(open) => {
          if (!open && !removing) setRemove(null);
        }}
        onConfirm={() => void confirmRemove()}
      />
    </section>
  );
}

