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
- **B-6** — Sıra numarası/sunucu onayı olmadan istemci mutabakatı gecikmeli sunucu konumuna çekiyor; yüksek RTT'de oyuncu durunca kamera ileri kayıyor (RTT 100 ms'de ~0,56 m) ve RTT ≳ 350 ms'de sürekli snap oluyor — Source: spec 0003, review round 1 (`apps/client/src/motion.ts:166-182`) — Severity: Low — Recommendation: girdi sıra numarası ve sunucu `ack` ile geçmiş girdileri yeniden oynatan mutabakat (protokol değişikliği; 0004 veya ayrı spec) — Deferred by: auto, 2026-12-12, inceleyici önerisi (AC-2 metni karşılanıyor; etki his kalitesinde, düzeltme yeni protokol sözleşmesi gerektiriyor)
- **B-7** — Yerel öngörücünün siper kutularıyla (`ARENA_OBSTACLES`) çarpışması testte kanıtsız; yalnızca arena duvarı testleniyor (duvara kıstırıp siperleri yok sayan bir mutant yeşil kalıyor) — Source: spec 0003, verify round 2 (`apps/client/src/motion.test.ts`, `apps/client/src/motion.ts:172`) — Severity: Low — Recommendation: öngörücüyü bir `ARENA_OBSTACLES` kutusuna yürüten ve konumu `resolveMovement` referansına eşitleyen test ekle — Deferred by: Ertuss, 2026-12-12, insan kararı (öngörücü ortak `resolveMovement`'i doğrudan çağırıyor ve siper çözümü `packages/shared` testleriyle korunuyor; AC-2 metni karşılanıyor)
- **B-8** — `paused` ekranında `Space` tuşu odaktaki düğmeyi etkinleştirmeli; zıplama tuşu yalnızca `pointerLocked` iken `preventDefault` çağırmalı — Source: spec 0004, plan check round 1 (`apps/client/src/input.ts`, `apps/client/src/ui/app-view.ts:775-791`) — Severity: Info — Recommendation: `Space` için `preventDefault`'u yalnızca `pointerLocked` iken uygula ve `paused` ekranında `Space` ile düğme etkinleştirmeyi test et — Deferred by: auto, 2026-12-12, inceleyici önerisi (`pausedWrap` kaldırılınca odak düştüğü için risk düşük)
