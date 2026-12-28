import { collection, doc, getDocs, setDoc } from "firebase/firestore";
import { getDb } from "@/lib/firebase/profile";
import { getFirebaseApp } from "@/lib/firebase/config";
import { getAuth } from "firebase/auth";
import { companyCollection, locationCollection } from "@/lib/firebase/paths";
import { pos } from "@/lib/tauri";
import type { PendingReceiving } from "@/lib/types";

const PENDING_COLLECTION = "posPendingReceivings";

function normalizePending(
  id: string,
  data: Record<string, unknown>,
  companyId: string,
  fallbackLocationId: string,
): PendingReceiving {
  return {
    id: (data.id as string) ?? id,
    companyId: (data.companyId as string) ?? companyId,
    locationId: (data.locationId as string) ?? fallbackLocationId,
    supplierName: (data.supplierName as string) ?? (data.supplier as string) ?? "Unknown",
    customVendorId: (data.customVendorId as string) ?? null,
    invoiceNumber: (data.invoiceNumber as string) ?? null,
    invoiceDate: (data.invoiceDate as string) ?? null,
    status: (data.status as PendingReceiving["status"]) ?? "pending",
    lines: (data.lines as PendingReceiving["lines"]) ?? [],
    subtotalCents: (data.subtotalCents as number) ?? (data.subtotal as number) ?? 0,
    taxCents: (data.taxCents as number) ?? (data.tax as number) ?? 0,
    grandTotalCents: (data.grandTotalCents as number) ?? (data.grandTotal as number) ?? 0,
    fingerprint: (data.fingerprint as string) ?? "",
    submittedByKeyId: (data.submittedByKeyId as string) ?? null,
    submittedByKeyName: (data.submittedByKeyName as string) ?? null,
    submittedAt: (data.submittedAt as number) ?? Date.now(),
    confirmedBy: (data.confirmedBy as string) ?? null,
    confirmedAt: (data.confirmedAt as number) ?? null,
    expenseId: (data.expenseId as string) ?? null,
    movementIds: (data.movementIds as string[]) ?? [],
    createdAt: (data.createdAt as number) ?? Date.now(),
    updatedAt: (data.updatedAt as number) ?? Date.now(),
  };
}

/**
 * Dual-read during the per-location transition: pulls the location path first
 * (wins on id conflicts), then the legacy company-level path. Confirmations
 * push status back to both paths (see pushPendingReceivingUpdate).
 */
export async function syncPendingReceivings(
  companyId: string,
  locationId?: string | null,
): Promise<number> {
  const db = getDb();
  const app = getFirebaseApp();
  const authUser = app ? getAuth(app).currentUser : null;
  console.log("[pending sync] companyId=", companyId, "db=", !!db, "authUid=", authUser?.uid ?? "none", "projectId=", app?.options.projectId);
  if (!db) {
    console.warn("[pending sync] no Firestore DB — connector not configured or offline");
    return 0;
  }
  try {
    const merged = new Map<string, PendingReceiving>();
    const paths: Array<{ path: string; fallbackLocationId: string }> = [
      { path: companyCollection(companyId, PENDING_COLLECTION), fallbackLocationId: "" },
    ];
    if (locationId) {
      paths.push({
        path: locationCollection(companyId, locationId, PENDING_COLLECTION),
        fallbackLocationId: locationId,
      });
    }
    for (const { path, fallbackLocationId } of paths) {
      console.log("[pending sync] querying", path);
      const snap = await getDocs(collection(db, path));
      for (const docSnap of snap.docs) {
        const pr = normalizePending(
          docSnap.id,
          docSnap.data() as Record<string, unknown>,
          companyId,
          fallbackLocationId,
        );
        merged.set(pr.id, pr);
      }
    }
    let count = 0;
    for (const pr of merged.values()) {
      await pos.upsertPendingReceiving(pr);
      count++;
    }
    console.log(`[pending sync] merged ${merged.size} docs, upserted ${count}`);
    return count;
  } catch (e) {
    console.error("[pending sync] getDocs failed", e);
    throw e;
  }
}

export async function pushPendingReceivingUpdate(pr: PendingReceiving): Promise<void> {
  const db = getDb();
  if (!db) return;
  const payload = {
    status: pr.status,
    confirmedBy: pr.confirmedBy ?? null,
    confirmedAt: pr.confirmedAt ?? null,
    expenseId: pr.expenseId ?? null,
    movementIds: pr.movementIds ?? [],
    updatedAt: pr.updatedAt,
    lines: pr.lines,
  } as Record<string, unknown>;
  const paths = [companyCollection(pr.companyId, PENDING_COLLECTION)];
  if (pr.locationId) {
    paths.push(locationCollection(pr.companyId, pr.locationId, PENDING_COLLECTION));
  }
  for (const path of paths) {
    try {
      await setDoc(doc(db, path, pr.id), payload, { merge: true });
      console.log("[pending sync] pushed", path, pr.id, pr.status);
    } catch (e) {
      console.warn("[pending sync] push failed", path, e);
    }
  }
}
