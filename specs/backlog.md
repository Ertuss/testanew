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

- **B-2** — `docs/architecture.md:15` mesaj adları güncel protokol sözleşmesiyle senkronize değil — Source: spec 0002, plan check round 1 (`docs/architecture.md:15`) — Severity: Info — Recommendation: `docs/architecture.md:15` satırını gerçek protokol mesaj listesiyle güncelle — Deferred by: auto, 2026-12-12, inceleyici önerisi (hiçbir AC veya mimari yasak sınırı etkilenmiyor)
- **B-3** — Pencere odağı kaybedildiğinde (`window.blur`) `Tab` skor tablosu açık kalabiliyor — Source: spec 0002, review round 1 (`apps/client/src/main.ts:65-73`) — Severity: Info — Recommendation: `window.blur` dinleyicisinde `scoreboardOpen`, `pressedKeys` ve `isMouseDown` sıfırla — Deferred by: auto, 2026-12-12, inceleyici önerisi (nadir kenar durum, hiçbir AC etkilenmiyor)
- **B-4** — `#hud-room-code` ve `#copy-room-status` üzerindeki metin seçimi `pointer-events: none` / `user-select: none` nedeniyle fareyle seçilemiyor — Source: spec 0002, review round 2 (`apps/client/src/styles.css:271`) — Severity: Info — Recommendation: `#copy-room-status { user-select: text; }` ve `.hud-scorebar` için `pointer-events: auto; z-index: 6` ekle — Deferred by: auto, 2026-12-12, inceleyici önerisi (`#copy-room-code-btn` klavye kopyalamayı zaten karşılıyor)
- **B-5** — `paused` durumundayken `Tab` tuşu skor tablosu için yakalandığından butonlar arası klavye odak gezinmesi engelleniyor ve skor tablosu `paused` katmanının arkasında kalıyor — Source: spec 0002, verify round 1 (`apps/client/src/main.ts:123`, `apps/client/src/styles.css:432`) — Severity: Low — Recommendation: `Tab` skor tablosunu yalnızca `state.pointerLocked` aktifken yakala veya `.scoreboard-overlay` için `z-index: 6` ver — Deferred by: auto, 2026-12-12, QA önerisi (lobi `Tab` ve aktif oyun `Tab` skor tablosu `AC-7` doğru çalışıyor)
