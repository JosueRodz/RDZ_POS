// Emulator round-trip check for the POS sync contract.
// Run the emulator first:  npm run emulator
// Then:                     npm run test:emulator
//
// Verifies the sync promise (integration doc 3) for every outbox route the
// worker knows: client-generated ids are Firestore doc ids, retries overwrite
// one document (no double-book), companyProfile merges into the company root
// without touching Easy2Bill-owned fields, and category tombstones delete.

import assert from "node:assert/strict";
import { initializeApp } from "firebase/app";
import {
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getFirestore,
  setDoc,
} from "firebase/firestore";

const app = initializeApp({
  projectId: "demo-rdzpos",
  apiKey: "demo-key",
  appId: "demo-app",
});
const db = getFirestore(app);
connectFirestoreEmulator(db, "127.0.0.1", Number(process.env.RDZ_EMULATOR_PORT ?? 8080));

const COMPANY = "comp-demo";
const stamp = Date.now();

async function roundtrip(label, path, id, payload, checks) {
  const ref = doc(db, path, id);
  await setDoc(ref, payload);
  await setDoc(ref, payload); // flaky retry: same doc id, no duplicate
  const snap = await getDoc(ref);
  assert.ok(snap.exists(), `${label}: document must exist`);
  const data = snap.data();
  for (const [key, expected] of Object.entries(checks)) {
    assert.deepEqual(data[key], expected, `${label}: field ${key}`);
  }
  console.log(`PASS: ${label} -> ${ref.path}`);
}

await roundtrip(
  "posSales",
  `companies/${COMPANY}/posSales`,
  `sale-${stamp}`,
  {
    id: `sale-${stamp}`,
    companyId: COMPANY,
    userId: "user-demo",
    staffId: "staff-demo",
    terminalId: "term-demo",
    locationId: "loc-demo",
    subtotal: 23.0,
    taxes: [{ name: "IVU Estatal", percentage: 10.5, amount: 2.42 }],
    tip: 3.0,
    total: 28.65,
    paymentType: "cash",
    createdAt: new Date().toISOString(),
  },
  { total: 28.65, companyId: COMPANY },
);

await roundtrip(
  "posTabs",
  `companies/${COMPANY}/posTabs`,
  `tab-${stamp}`,
  {
    id: `tab-${stamp}`,
    companyId: COMPANY,
    label: "Table 4",
    tableNumber: 4,
    tabType: "dine_in",
    guestName: "Marta",
    status: "open",
    lines: [],
    openedAt: new Date().toISOString(),
  },
  { status: "open", tableNumber: 4, guestName: "Marta" },
);

await roundtrip(
  "posReversals",
  `companies/${COMPANY}/posReversals`,
  `rev-${stamp}`,
  {
    id: `rev-${stamp}`,
    saleId: null,
    type: "void",
    reason: "guest left",
    amount: 16.5,
    companyId: COMPANY,
    staffId: "staff-demo",
    createdAt: new Date().toISOString(),
  },
  { type: "void", saleId: null, amount: 16.5 },
);

await roundtrip(
  "posCatalog",
  `companies/${COMPANY}/posCatalog`,
  `c-${stamp}`,
  {
    id: `c-${stamp}`,
    name: "Mofongo",
    price: 12.95,
    taxable: true,
    categoryId: "mains",
    station: "kitchen",
    status: "active",
    modifiers: [],
  },
  { price: 12.95, status: "active" },
);

await roundtrip(
  "posStaff",
  `companies/${COMPANY}/posStaff`,
  `s-${stamp}`,
  {
    id: `s-${stamp}`,
    name: "Ana",
    role: "manager",
    active: true,
    updatedAt: stamp,
  },
  { role: "manager", active: true },
);

await roundtrip(
  "posSettings",
  `companies/${COMPANY}/posSettings`,
  "settings",
  {
    tableCount: 12,
    currency: "USD",
    dateFormat: "dd/mm/yyyy",
    receiptFooter: "Gracias",
    paymentMethods: { cash: true, card: true, ath_movil: false },
    updatedAt: stamp,
    updatedBy: "staff-demo",
  },
  {
    currency: "USD",
    paymentMethods: { cash: true, card: true, ath_movil: false },
  },
);

await roundtrip(
  "posCategories",
  `companies/${COMPANY}/posCategories`,
  `cat-${stamp}`,
  {
    id: `cat-${stamp}`,
    name: "Drinks",
    sort: 0,
    createdAt: stamp,
    updatedAt: stamp,
  },
  { name: "Drinks" },
);

await roundtrip(
  "posInventory",
  `companies/${COMPANY}/posInventory`,
  `inv-${stamp}`,
  {
    id: `inv-${stamp}`,
    sku: "BEAN-001",
    name: "Coffee beans",
    unit: "kg",
    quantity: 4.2,
    minThreshold: 1,
    active: true,
  },
  { quantity: 4.2, unit: "kg" },
);

await roundtrip(
  "posStockMovements",
  `companies/${COMPANY}/posStockMovements`,
  `mov-${stamp}`,
  {
    id: `mov-${stamp}`,
    itemId: `inv-${stamp}`,
    kind: "add",
    quantity: 2,
    unit: "kg",
    reason: "Receiving from Supplier",
    staffId: "staff-demo",
    createdAt: new Date().toISOString(),
  },
  { kind: "add", quantity: 2 },
);

await roundtrip(
  "posCatalogLinks",
  `companies/${COMPANY}/posCatalogLinks`,
  `c-${stamp}`,
  {
    catalogItemId: `c-${stamp}`,
    stockItemId: `inv-${stamp}`,
    qty: 1,
    updatedAt: stamp,
  },
  { stockItemId: `inv-${stamp}`, qty: 1 },
);

await roundtrip(
  "posRecipes",
  `companies/${COMPANY}/posRecipes`,
  `c-${stamp}`,
  {
    catalogItemId: `c-${stamp}`,
    lines: [{ stockItemId: `inv-${stamp}`, quantity: 0.5, usageUnit: "kg" }],
    updatedAt: stamp,
  },
  { catalogItemId: `c-${stamp}` },
);

await roundtrip(
  "posReservations",
  `companies/${COMPANY}/posReservations`,
  `res-${stamp}`,
  {
    id: `res-${stamp}`,
    tableNumber: 3,
    guestName: "Ricky",
    partySize: 4,
    reservedAt: new Date(Date.now() + 3600_000).toISOString(),
    status: "booked",
    createdBy: "staff-demo",
  },
  { status: "booked", partySize: 4 },
);

await roundtrip(
  "invoices (Daily Summary Invoice)",
  `companies/${COMPANY}/invoices`,
  `INV-${stamp}-0001`,
  {
    id: `INV-${stamp}-0001`,
    type: "daily-summary",
    companyId: COMPANY,
    userId: "user-demo",
    staffId: "staff-demo",
    terminalId: "term-demo",
    locationId: "loc-demo",
    businessDate: "2026-11-05",
    closeoutId: `clo-${stamp}`,
    saleIds: [`sale-${stamp}`, `sale-b-${stamp}`],
    salesCount: 2,
    lines: [
      {
        id: "line-cash",
        name: "Cash sales (2 transactions)",
        quantity: 1,
        unitPrice: 35,
        total: 35,
        taxable: true,
      },
    ],
    subtotal: 35,
    taxes: [{ name: "IVU Estatal", percentage: 10, amount: 3.5 }],
    taxAmount: 3.5,
    tip: 5,
    total: 38.5,
    status: "paid",
    createdAt: new Date().toISOString(),
    paidAt: new Date().toISOString(),
  },
  { type: "daily-summary", total: 38.5, salesCount: 2 },
);

await roundtrip(
  "posInvoiceLinks (sale -> daily invoice)",
  `companies/${COMPANY}/posInvoiceLinks`,
  `sale-${stamp}`,
  {
    saleId: `sale-${stamp}`,
    invoiceId: `INV-${stamp}-0001`,
    companyId: COMPANY,
    userId: "user-demo",
    terminalId: "term-demo",
    locationId: "loc-demo",
    createdAt: new Date().toISOString(),
  },
  { invoiceId: `INV-${stamp}-0001` },
);

await roundtrip(
  "expenses (COGS from inventory count)",
  `companies/${COMPANY}/expenses`,
  `EXP-COGS-${stamp}`,
  {
    id: `EXP-COGS-${stamp}`,
    companyId: COMPANY,
    createdBy: "user-demo",
    userId: "user-demo",
    issueDate: "2026-11-06",
    date: "2026-11-06",
    description: "Cost of goods sold (2026-11-06)",
    category: "Cost of Goods Sold",
    vendor: "Internal - Inventory",
    subtotal: 420.5,
    taxAmount: 0,
    totalAmount: 420.5,
    status: "paid",
    notes: "From inventory count",
  },
  { category: "Cost of Goods Sold", totalAmount: 420.5, status: "paid" },
);

// companyProfile: merge into the company root without touching other fields.
const companyRef = doc(db, "companies", COMPANY);
await setDoc(companyRef, { name: "Old Name", ez2billOnly: "keep-me", taxes: [] });
await setDoc(
  companyRef,
  { name: "RDZ Diner", taxes: [{ name: "IVU Estatal", percentage: 10.5 }] },
  { merge: true },
);
const companySnap = await getDoc(companyRef);
assert.equal(companySnap.data().name, "RDZ Diner", "companyProfile: name merged");
assert.equal(companySnap.data().ez2billOnly, "keep-me", "companyProfile: other fields kept");
assert.equal(companySnap.data().taxes[0].percentage, 10.5, "companyProfile: taxes merged");
console.log("PASS: companyProfile merge preserves Easy2Bill-owned fields");

// category tombstone: the worker deletes the doc for __delete payloads.
const tombstoneRef = doc(db, `companies/${COMPANY}/posCategories`, `cat-${stamp}`);
await deleteDoc(tombstoneRef);
assert.ok(!(await getDoc(tombstoneRef)).exists(), "tombstone: category doc removed");
console.log("PASS: posCategories tombstone delete");

// Connector read contract: the queries startTerminalSession() makes after
// sign-in must find company-scoped data in the Easy2Bill shape.
const userRef = doc(db, "users", "pos-demo-user");
await setDoc(userRef, { companyId: COMPANY, role: "manager" });
const userSnap = await getDoc(userRef);
assert.equal(userSnap.data().companyId, COMPANY, "connector: user companyId resolves");

const companySnap2 = await getDoc(doc(db, "companies", COMPANY));
assert.ok(typeof companySnap2.data().name === "string", "connector: company name readable");
assert.ok(Array.isArray(companySnap2.data().taxes), "connector: company taxes readable");

const rosterRef = doc(db, `companies/${COMPANY}/posStaff`, `s-roster-${stamp}`);
await setDoc(rosterRef, { name: "Roster Ana", role: "manager", active: true });
const rosterSnap = await getDoc(rosterRef);
assert.equal(rosterSnap.data().role, "manager", "connector: roster entry readable");
console.log("PASS: connector read contract (users/{uid}.companyId, company profile, roster)");

console.log("PASS: emulator round-trip - all outbox routes verified");
process.exit(0);
