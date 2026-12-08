import { collection, doc, getDocs, setDoc } from "firebase/firestore";
import { getDb } from "@/lib/firebase/profile";
import { getFirebaseApp } from "@/lib/firebase/config";
import { getAuth } from "firebase/auth";
import { companyCollection } from "@/lib/firebase/paths";
import { pos } from "@/lib/tauri";
import type { PendingReceiving } from "@/lib/types";

const PENDING_COLLECTION = "posPendingReceivings";

export async function syncPendingReceivings(companyId: string): Promise<number> {
  const db = getDb();
  const app = getFirebaseApp();
  const authUser = app ? getAuth(app).currentUser : null;
  console.log("[pending sync] companyId=", companyId, "db=", !!db, "authUid=", authUser?.uid ?? "none", "projectId=", app?.options.projectId);
  if (!db) {
    console.warn("[pending sync] no Firestore DB — connector not configured or offline");
    return 0;
  }
  try {
    console.log("[pending sync] querying", companyCollection(companyId, PENDING_COLLECTION));
    const snap = await getDocs(collection(db, companyCollection(companyId, PENDING_COLLECTION)));
    let count = 0;
    for (const doc of snap.docs) {
      const data = doc.data() as Record<string, unknown>;
      // Normalize to PendingReceiving shape expected by Rust upsert
      const pr: PendingReceiving = {
        id: (data.id as string) ?? doc.id,
        companyId: (data.companyId as string) ?? companyId,
        locationId: (data.locationId as string) ?? "",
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
      await pos.upsertPendingReceiving(pr);
      count++;
    }
    console.log(`[pending sync] found ${snap.size} docs, upserted ${count}`);
    return count;
  } catch (e) {
    console.error("[pending sync] getDocs failed", e);
    throw e;
  }
}

export async function pushPendingReceivingUpdate(pr: PendingReceiving): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    await setDoc(doc(db, companyCollection(pr.companyId, PENDING_COLLECTION), pr.id), {
      status: pr.status,
      confirmedBy: pr.confirmedBy ?? null,
      confirmedAt: pr.confirmedAt ?? null,
      expenseId: pr.expenseId ?? null,
      movementIds: pr.movementIds ?? [],
      updatedAt: pr.updatedAt,
      lines: pr.lines,
    } as Record<string, unknown>, { merge: true });
    console.log("[pending sync] pushed", pr.id, pr.status);
  } catch (e) {
    console.warn("[pending sync] push failed", e);
  }
}
