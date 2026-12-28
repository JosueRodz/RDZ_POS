import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  type Firestore,
} from "firebase/firestore";
import { getFirebaseApp, getConnectorConfig } from "./config";
import { COMPANIES_COLLECTION, POS_COLLECTIONS } from "./paths";

let db: Firestore | null = null;

export function getDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!db) {
    db = getFirestore(app);
    const connector = getConnectorConfig();
    // A saved connector decides the target; without one, fall back to the
    // dev-env flag so `npm run emulator` workflows keep working.
    const useEmulator = connector
      ? connector.environment === "emulator"
      : import.meta.env.VITE_USE_FIRESTORE_EMULATOR === "true";
    if (useEmulator) {
      const fallbackHostPort =
        (import.meta.env.VITE_FIRESTORE_EMULATOR_HOST as string | undefined) ??
        "127.0.0.1:8080";
      const [host, portStr] = fallbackHostPort.split(":");
      connectFirestoreEmulator(
        db,
        connector?.emulatorHost ?? host,
        connector?.emulatorPort ?? (portStr ? parseInt(portStr, 10) : 8080),
      );
    }
  }
  return db;
}

export interface UserProfile {
  companyId: string | null;
  role: string | null;
  isSuperAdmin: boolean;
}

/** users/{uid} carries companyId + role (see Easy2Bill firestore.rules). */
export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const firestore = getDb();
  if (!firestore) return null;
  const snap = await getDoc(doc(firestore, "users", uid));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    companyId: (data.companyId as string) ?? null,
    role: (data.role as string) ?? null,
    isSuperAdmin: data.isSuperAdmin === true,
  };
}

export interface CompanyTax {
  name: string;
  percentage: number;
}

export interface CompanyProfile {
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zipcode: string;
  website: string;
  taxes: CompanyTax[];
}

/** companies/{companyId} holds CompanyInfo (business identity + taxes). The POS
 * treats this as the read-only source for business profile fields. */
export async function fetchCompanyProfile(companyId: string): Promise<CompanyProfile | null> {
  const firestore = getDb();
  if (!firestore) return null;
  const snap = await getDoc(doc(firestore, COMPANIES_COLLECTION, companyId));
  if (!snap.exists()) return null;
  const data = snap.data();
  const taxes = Array.isArray(data.taxes)
    ? (data.taxes as CompanyTax[]).filter(
        (t) => typeof t?.name === "string" && typeof t?.percentage === "number",
      )
    : [];
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    name: str(data.name),
    email: str(data.email),
    phone: str(data.phone),
    address: str(data.address ?? data.street),
    city: str(data.city),
    state: str(data.state),
    zipcode: str(data.zipcode),
    website: str(data.website),
    taxes,
  };
}

export interface ClientOption {
  id: string;
  name: string;
}

/** Registry display name for a location (companies/{id}/locations/{loc}.name). */
export interface LocationRegistryInfo {
  name: string | null;
  timezone: string | null;
}

/** Registry entry for a location (companies/{id}/locations/{loc}): name + timezone. */
export async function fetchLocationRegistry(
  companyId: string,
  locationId: string,
): Promise<LocationRegistryInfo> {
  const firestore = getDb();
  if (!firestore || !locationId) return { name: null, timezone: null };
  try {
    const snap = await getDoc(doc(firestore, COMPANIES_COLLECTION, companyId, "locations", locationId));
    if (!snap.exists()) return { name: null, timezone: null };
    const data = snap.data();
    const name = typeof data.name === "string" && data.name.trim() ? data.name : null;
    const timezone =
      typeof data.timezone === "string" && data.timezone.trim() ? data.timezone : null;
    return { name, timezone };
  } catch {
    return { name: null, timezone: null };
  }
}

export async function fetchLocationName(
  companyId: string,
  locationId: string,
): Promise<string | null> {
  return (await fetchLocationRegistry(companyId, locationId)).name;
}

/** companies/{companyId}/clients — used to pick the daily-invoice client. */
export async function fetchClients(companyId: string): Promise<ClientOption[]> {
  const firestore = getDb();
  if (!firestore) return [];
  const snap = await getDocs(
    collection(firestore, COMPANIES_COLLECTION, companyId, "clients"),
  );
  return snap.docs
    .map((d) => ({ id: d.id, name: (d.data().name as string) ?? "" }))
    .filter((c) => c.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface RosterStaff {
  id: string;
  name: string;
  role: string;
  active: boolean;
}

/** companies/{companyId}/posStaff — roster only; PINs stay local per terminal. */
export async function fetchStaffRoster(companyId: string): Promise<RosterStaff[]> {
  const firestore = getDb();
  if (!firestore) return [];
  const snap = await getDocs(
    collection(firestore, COMPANIES_COLLECTION, companyId, POS_COLLECTIONS.staff),
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      name: (data.name as string) ?? "Unknown",
      role: data.role === "manager" ? "manager" : "cashier",
      active: data.active !== false,
    };
  });
}
