# Backlog — deferred findings

Findings triaged as **defer**: real, but fixed later by decision (`workflows/feature-development.md`,
step 7) — a human's, or `auto` by the Approvals rule (a Low/Info finding still reported after
fix-2 lands here with `Deferred by: auto`). Nothing lands here without that decision; noise is rejected in the triage record, not parked here.

- A criterion moved out at the ship gate (R-08, `→ moved to B-<n>`) lands here too, by the
  human's ship decision; the entry names the spec and criterion.
- One entry per finding, newest last. Delete the entry in the commit of the work that closes it.
- An entry that grows into new behavior becomes a spec (`specs/active/`), not a fix.

<!-- Format (labels stay English):
- **B-<n>** — <finding, one line> — Source: spec <NNNN>, review round <n> (<file:line>) — Severity: <…>
  — Recommendation: <the reviewer's action> — Deferred by: <name, or auto>, <YYYY-MM-DD>, <why>
  A decision deferred at bootstrap (its REPORT) uses Source: bootstrap <YYYY-MM-DD>.
-->

- **B-1** — `docs/conventions.md` Vitest sürüm notu (`Vitest 3.x` → `Vitest 5.x`) ve `.env.example` dosyası eksik — Source: spec 0001, review round 1 (`docs/conventions.md:17`, `docs/security.md:4`) — Severity: Info — Recommendation: `docs/conventions.md` sürüm bilgisini güncelle ve `.env.example` ekle — Deferred by: auto, 2026-12-12, inceleyici önerisi (hiçbir AC veya çalışma zamanı etkilenmiyor)
- **B-2** — `docs/architecture.md:15` mesaj adları güncel protokol sözleşmesiyle senkronize değil — Source: spec 0002, plan check round 1 (`docs/architecture.md:15`) — Severity: Info — Recommendation: `docs/architecture.md:15` satırını gerçek protokol mesaj listesiyle güncelle — Deferred by: auto, 2026-12-12, inceleyici önerisi (hiçbir AC veya mimari yasak sınırı etkilenmiyor)
