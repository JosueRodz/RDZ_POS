# Clarifications — 2026-12-08

Logged after Q&A. These supplement `pos-agent-receipt-inventory-plan.md`.

1. IVU: pre-tax. Stock cost without IVU, tax on Easy2Bill expense.
2. Fingerprint: if invoiceNumber present → normalize(supplier)+number+grandTotal; else → normalize(supplier)+invoiceDate+grandTotal. Warn only.
3. Aliases: global, normalize(productName|sku) → stockItemId. Collision → ambiguous → force manual, no auto-learn. Supplier tie-breaker only when ambiguous.
4. Conversion: overwrite purchaseToStock immediately on confirm.
5. Location: session locationId.
6. History: rejected auto-hide after 30 days.
7. Unmatched → new item: auto-learn alias.
8. Duplicate: block with manager-PIN override.
