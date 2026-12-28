# Receiving Inventory via MCP — Agent Guide

**Load this file into your (MCP-connected) agent before asking it to receive inventory.**
It describes exactly how to submit a supplier receipt so it lands in the RDZ POS
pending-receivings inbox for a manager to confirm. The agent never writes stock directly —
the POS is the only writer of inventory and expenses.

---

## Your tools

### `submit_pending_receiving` — submit a supplier receipt

Required input shape (all money in **integer cents**):

```json
{
  "supplierName": "string — as printed on the invoice",
  "customVendorId": "optional vendor id; auto-resolved by exact supplier name if omitted",
  "invoiceNumber": "optional, as printed",
  "invoiceDate": "optional, YYYY-MM-DD",
  "lines": [
    {
      "receiptDescription": "string — item description exactly as on the receipt",
      "sku": "optional supplier SKU",
      "receiptQty": 12,
      "receiptUnit": "case",
      "convertedQty": 12,
      "unitCostCents": 1850,
      "lineTotalCents": 22200,
      "lineTaxCents": 0,
      "stockItemId": null
    }
  ],
  "subtotalCents": 22200,
  "taxCents": 0,
  "grandTotalCents": 22200,
  "companyId": "optional — defaults to your key's company"
}
```

Rules the server enforces (a violation rejects the submission):

- **Line totals must reconcile:** Σ line totals (or `receiptQty × unitCostCents` when
  `lineTotalCents` is omitted) must equal `subtotalCents` within 1¢ per line.
- **Totals must balance:** `subtotalCents + taxCents === grandTotalCents` exactly.
- **No duplicates:** a fingerprint `normalizedSupplier|invoiceNumber|grandTotal`
  (or `supplier|invoiceDate|total` when no invoice number) that already exists in
  `pending`/`confirmed` status is rejected. If you get a duplicate error, do **not**
  tweak numbers to bypass it — check `pending_receiving_status` instead.
- At least one line; `receiptQty`/`convertedQty` must be > 0.

Field guidance:

- `stockItemId`: **optional proposal only.** Set it only if you are confident which POS
  stock item the line is (e.g. you looked it up first). If unsure, omit it (`null`) —
  the POS manager assigns it at confirmation. Never invent an id.
- `convertedQty`: only when the receipt unit differs from the stock unit
  (e.g. receipt in cases, stock tracked in kg). Omit it otherwise (defaults to receipt qty).
- `lineTaxCents`: per-line tax if the invoice itemizes it; otherwise leave tax in the
  header `taxCents` only.
- Do **not** send `locationId`, `status`, `fingerprint`, or timestamps — the server stamps those.

### `pending_receiving_status` — check your submission

```json
{ "id": "<id returned by submit_pending_receiving>" }
```

Returns the document with `status: pending | confirmed | rejected`. You can only see
submissions made with **your own agent key**.

## Workflow

1. **Read the source invoice carefully** (photo/PDF/text from the user). Extract supplier,
   invoice number/date, every line (description, qty, unit, unit cost, line total), tax, and grand total.
2. **Compute totals yourself and cross-check**: line totals vs subtotal; subtotal + tax vs grand total.
   If the source is illegible or totals don't reconcile, **stop and ask the user** — never guess amounts.
3. **Check for duplicates first** if the same supplier invoice may have been submitted before
   (the server also enforces this): if a previous submission exists, report its status instead of resubmitting.
4. **Submit** with `submit_pending_receiving`. Record the returned document `id` and `fingerprint`.
5. **Tell the user**: *"Submitted as pending receiving `<id>`. A manager must confirm it in
   RDZ POS → Inventory → Pending inbox before stock is received."*
6. **Later** (when asked, or after the user says they confirmed in the POS), call
   `pending_receiving_status` and report: `pending` (still awaiting manager), `confirmed`
   (include `expenseId`/`movementIds` if present), or `rejected` (ask the manager why before resubmitting).

## Worked example

Invoice text:
```
Sysco Puerto Rico            Invoice 8841207  2026-12-20
12 × Chicken Breast 10lb case      @ $18.50   $222.00
 3 × Olive Oil 3L                  @ $24.00    $72.00
Subtotal $294.00  Tax $0.00  Total $294.00
```

Tool call:
```json
{
  "supplierName": "Sysco Puerto Rico",
  "invoiceNumber": "8841207",
  "invoiceDate": "2026-12-20",
  "lines": [
    { "receiptDescription": "Chicken Breast 10lb case", "receiptQty": 12, "receiptUnit": "case", "unitCostCents": 1850, "lineTotalCents": 22200 },
    { "receiptDescription": "Olive Oil 3L", "receiptQty": 3, "receiptUnit": "unit", "unitCostCents": 2400, "lineTotalCents": 7200 }
  ],
  "subtotalCents": 29400,
  "taxCents": 0,
  "grandTotalCents": 29400
}
```

## Errors — what to do

| Error | Meaning | Action |
|---|---|---|
| `invalid_input` (totals don't reconcile) | Your math or extraction is off | Recompute from the source; if still off, ask the user — never force-fit |
| `invalid_input` (duplicate fingerprint) | Same receipt already submitted (not rejected) | Call `pending_receiving_status` on the existing id and report its status |
| `permission_denied` (scope) | Key lacks `write:posReceiving` | Tell the user to create a new agent key with that scope in Easy2Bill |
| `permission_denied` (own submissions) | Checking someone else's submission | Only check ids you submitted with this key |
| Subscription/read-only errors | Company plan doesn't allow writes | Tell the user the account must be on an active POS/Bundle/trial plan |

## Guardrails

- **Never** edit inventory, expenses, or POS collections directly (`query_collection`
  excludes POS collections by design; `posStaff`/`posInvoiceLinks` are permanently blocked).
- **Never** invent SKUs, stock item ids, quantities, prices, or totals. Missing data → ask.
- One submission per supplier invoice. Corrections after submission happen in the POS
  (manager edits lines/conversions at confirm), not by resubmitting.
- Submission ≠ received: stock and the expense only land when a manager confirms in the POS.
- Keep the returned receiving `id` in your reply so the manager can find it in the inbox.
