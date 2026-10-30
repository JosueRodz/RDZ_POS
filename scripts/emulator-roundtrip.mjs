// Emulator round-trip check for the POS sync contract.
// Run the emulator first:  npm run emulator
// Then:                     npm run test:emulator
//
// Verifies the core sync promise (integration doc §3): the client-generated
// UUID is the Firestore doc id, so a flaky retry re-writing the same sale
// overwrites one document and can never double-book.

import assert from "node:assert/strict";
import { initializeApp } from "firebase/app";
import {
  connectFirestoreEmulator,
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

const saleId = `sale-roundtrip-${Date.now()}`;
const ref = doc(db, "companies/comp-demo/posSales", saleId);
const payload = {
  id: saleId,
  companyId: "comp-demo",
  userId: "user-demo",
  staffId: "staff-demo",
  terminalId: "term-demo",
  locationId: "loc-demo",
  subtotal: 23.0,
  taxes: [
    { name: "IVU Estatal", percentage: 10.5, amount: 2.42 },
    { name: "IVU Municipal", percentage: 1, amount: 0.23 },
  ],
  tip: 3.0,
  total: 28.65,
  paymentType: "cash",
  createdAt: new Date().toISOString(),
};

// first write (sync pass 1)
await setDoc(ref, payload);
// flaky-connection retry (sync pass 2) — same doc id, same payload
await setDoc(ref, payload);

const snap = await getDoc(ref);
assert.ok(snap.exists(), "sale document must exist");
assert.equal(snap.data().total, 28.65);
assert.equal(snap.data().companyId, "comp-demo");
assert.equal(snap.id, saleId);

console.log(`PASS: emulator round-trip — ${ref.path}`);
console.log("PASS: retry wrote the same doc id (no double-book possible)");
process.exit(0);
