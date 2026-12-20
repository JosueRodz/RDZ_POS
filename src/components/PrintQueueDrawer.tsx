import { useEffect, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { pos } from "@/lib/tauri";
import { formatDateTime } from "@/lib/format/date";
import { nudgePrintWorker } from "@/lib/print/worker";
import type { PrintJob } from "@/lib/types";
import { toast } from "sonner";
import { useSettings } from "@/store/settings";

export function PrintQueueDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useI18n((s) => s.t);
  const locale = useI18n((s) => s.locale);
  const dateFormat = useSettings((s) => s.settings.dateFormat);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const list = await pos.listPrintJobs(null, 100);
      setJobs(list);
    } catch {
      setJobs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load();
  }, [open]);

  const handleReprint = async (id: string) => {
    try {
      await pos.reprintPrintJob(id);
      nudgePrintWorker();
      toast.success(t("settings.jobRequeued"));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" data-idle-block="true">
      <div className="absolute inset-0 bg-black/30" onClick={() => onOpenChange(false)} />
      <div className="relative w-[380px] max-w-[90vw] h-full bg-white shadow-xl flex flex-col">
        <div className="p-4 border-b flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Printer className="w-5 h-5 text-orange-500" />
            <h2 className="font-bold text-sm">{t("settings.printQueue")}</h2>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading} title={t("settings.refreshQueue")}>
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              ✕
            </Button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {jobs.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">{t("settings.noJobs")}</p>
          ) : (
            jobs.map((job) => (
              <div key={job.id} className="border rounded-lg p-3 space-y-1 bg-white">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">{job.kind}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${job.status === "failed" ? "bg-red-100 text-red-700" : job.status === "sent" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>
                    {job.status}
                  </span>
                </div>
                <p className="text-xs text-gray-600 line-clamp-3 whitespace-pre-wrap break-words">{job.text.slice(0, 120)}{job.text.length > 120 ? "…" : ""}</p>
                <p className="text-xs text-gray-400">{formatDateTime(job.createdAt, dateFormat, locale)}</p>
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => void handleReprint(job.id)} className="h-7 text-xs">
                    {t("settings.reprint")}
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
