# Open-Source Tool Stack Map — AI Integration Services

_Mapped 2026-10-22 from tools Josue flagged (Instagram/@aitechorigin roundups). Purpose: match each self-hosted open-source tool to a sellable use case in the packages ladder, and to the three pilot prospects._

## The pattern

Almost everything here is **self-hosted** — no per-seat SaaS fees for the client, full data control. That's the pitch ("you own it, no monthly software ransom") and the business model: the savings on subscriptions become headroom for the build fee + $400/mo care retainer, and the retainer is what covers hosting, updates, and fixes.

## Core build platforms — where the pilots get built

**Dify** (github.com/langgenius/dify, ~144K stars)
Visual platform for AI apps: chatbots, RAG over documents, agent workflows. Self-hosted.
- Restaurant pilot: FAQ/reservation assistant backend (RAG over menu, hours, policies) wired to WhatsApp.
- Machine shop pilot: QMS document helper — staff ask questions against controlled documents; doubles as ISO 9001 evidence.
- Easy2Bill base: support bot trained on a business's own docs/FAQs.
- Fit: Pilot Sprint → Tier 1/2 builds. Probably the main platform.

**Langflow** (github.com/langflow-ai/langflow, ~194K stars)
Drag-and-drop agent/RAG pipelines, exports as a Python API.
- Machine shop pilot: RFQ→draft-quote pipeline (extract specs from RFQ emails/PDFs → structured data → drafted quote in Easy2Bill).
- PM pilot: meeting-transcript → action-items pipeline with custom logic.
- Fit: when the workflow needs custom plumbing Dify can't express. Pick one of Dify/Langflow as standard; keep the other as the escape hatch.

## Quick-win utilities — assessment and pilot-sprint sized

**Stirling PDF** (github.com/Stirling-Tools/stirling-pdf, ~80K stars)
50+ local PDF tools: merge, split, sign, OCR, redact. Nothing leaves the server.
- Machine shops: OCR scanned certs/drawings, assemble controlled-document packets.
- Offices (accounting, legal, clinics): redaction + signing without uploading client documents to random websites — the privacy angle sells it.
- Fit: an easy "first win" inside an Assessment or Pilot Sprint; near-zero build risk.

**Mixpost** (github.com/inovector/mixpost, ~3.7K stars)
Self-hosted social media scheduling/publishing/analytics — the Buffer alternative with no monthly fee.
- Restaurant pilot: schedule specials, events, and menu posts across FB/IG from one dashboard.
- Retail / Easy2Bill customers: content calendar without a $20–50/mo subscription.
- Fit: Tier 1 add-on; strong retainer attach (you host it, they just post). Note: covers social networks, not WhatsApp.

**HyperFrames — HeyGen** (github.com/heygen-com/hyperframes, ~65K stars, Apache-2.0)
Agents compose videos by writing HTML/CSS/JS — landing pages, product demos, ads, social clips, generated in bulk.
- Restaurant/retail: turn a week's specials into short promo videos automatically; pairs with Mixpost (generate → schedule).
- Machine shop: capability/demo videos for RFQ responses and marketing.
- Fit: differentiator add-on — a "content engine" package most local competitors can't offer.

## Infrastructure — the layer under everything

**Coolify** (github.com/coollabsio/coolify, ~56K stars)
Self-hosted Heroku/Vercel alternative: push to git, it deploys on your own server.
- Not client-facing: it's how every tool above gets hosted on a cheap VPS or the client's hardware with no cloud bill.
- Fit: standardize deployments on it — it's what makes the $400/mo retainer profitable instead of a hosting-cost pass-through.

## Vertical play

**Fleetbase** (github.com/fleetbase/fleetbase, ~3.8K stars, AGPL)
Open-source logistics OS: dispatch, fleet management, live tracking, warehousing, commerce, finance.
- Not for the three current pilots — it's a vertical offer for PR distributors, wholesalers, and delivery businesses: replace per-delivery fees and spreadsheet dispatch with their own platform.
- Fit: Tier 2/3 build ($6K/$10K). Bigger scope, fewer prospects, higher ticket.

## Advanced / internal

**Multica** (github.com/multica-ai/multica, ~51K stars)
Workspace for assigning tasks to AI coding agents, tracking progress, reviewing results.
- PM pilot (dev company): manage coding agents like teammates — assign issues, review output.
- Internal: Josue's own dev work (Easy2Bill, PLM app, MCP server).

**Paperclip** (open-source agent control plane)
Coordinates AI agents with goals, tasks, approvals, budgets, governance.
- Later-stage offer for clients running multiple agents who need spend controls and approval gates. Too much for a first pilot; keep for Tier 3 conversations.

## Recommended standard stack for the pilots

Dify (apps/bots) + Langflow (custom pipelines) + Stirling PDF (documents) + Mixpost (social) + Coolify (hosting everything). Five tools cover all three pilots and the packages ladder. Fleetbase and HyperFrames stay in the drawer as vertical/differentiator offers; Multica and Paperclip are internal/dev-company plays.

## Cautions

- **Licenses:** verify terms before hosting any of these for paying clients — Dify's license restricts multi-tenant SaaS use, Fleetbase is AGPL (source-disclosure obligations), and several tools have paid "Pro" tiers with feature gates. Single-tenant per-client deployments are the safe default.
- **Self-hosted = you maintain it.** Every tool on a client is an update/backup/security obligation — that's exactly what the care retainer must explicitly cover, and it's a reason to standardize on a few tools rather than offer all nine.
- **WhatsApp is still its own integration** (API + templates); none of these replace it — Dify/Langflow sit behind it as the brain.
