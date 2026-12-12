# Conventions

## Language
- Chat language (interviews, sessions): Turkish (`tr`)
- Document language (docs/, specs, plans, ADRs, review and verify reports): Turkish (`tr`)
- Always English (protocol, not prose): ANEW core files, template headings and field labels,
  `Status:` values (Draft / Approved / In progress / Shipped), `Approved by / on:`, `Source:`.
- Code identifiers, branch names, commit messages: English (`WeaponPool`, `roomId`, `feat(weapons): ...`); kullanıcıya görünen arayüz (UI/HUD) metinleri Türkçe.
- Agent messages (handoff summaries, refusals, `Next:` lines): Turkish (`tr`); command names, file
  paths and protocol fields verbatim.

## Language & framework versions
- Runtime: **Node.js 24 LTS** (geliştirme ortamı `v24.18.0`) + **npm 11** workspaces
- Language: **TypeScript 5.x** (`strict: true`, `noUncheckedIndexedAccess: true`)
- Client 3D / build: **Three.js 0.17x** (WebGL2) + **Vite 6.x** + saf TypeScript/HTML/CSS HUD
- Server network: **ws 8.x** (Node.js yetkili WebSocket sunucusu)
- Test & lint: **Vitest 5.x** (`jsdom` bileşen testleri dahil) + **ESLint 9.x**

## Naming
- Dosyalar: `kebab-case.ts` (birim/bileşen testleri `*.test.ts`, WebSocket entegrasyon testleri `*.integration.test.ts`).
- Tipler, arayüzler, sınıflar: `PascalCase` (`WeaponDefinition`, `RoomState`).
- Değişkenler ve fonksiyonlar: `camelCase` (`assignTeam`, `recoilPitch`).
- Sabitler ve hata kodları: `UPPER_SNAKE_CASE` (`MAX_PLAYERS_PER_ROOM`, `ROOM_FULL`).
- Ağ protokol mesaj türleri: `snake_case` (`join_room`, `hit_confirm`, `match_end`).

## Error handling
- Alan ve iş kuralı hataları (ör. `ROOM_FULL`, `ROOM_NOT_FOUND`, `INVALID_NICKNAME`, `INVALID_MESSAGE`) tipli sonuç nesnesi (`Result<T, DomainError>`) ve sabit hata kodu ile döndürülür; `throw` yalnızca beklenmeyen program/sistem hataları için kullanılır.
- İstemciye asla stack trace, dosya yolu veya başka oyuncuların IP adresi gönderilmez; yalnızca tipli hata kodu ve kullanıcıya uygun Türkçe mesaj iletilir.

## Data rules
- **Birimler:** Mesafe **metre (`m`)**, zaman ve süre **milisaniye (`ms`)**, kamera/nişan/geri tepme açıları **radyan (`rad`)**.
- **Zaman ve simülasyon:** Tüm zaman damgaları UTC epoch milisaniye (`number`). Oyun simülasyonu sabit `dt` tick adımıyla (20–30 Hz) ilerler; `Date.now()` doğrudan fizik/oyun kurallarına gömülmez, saat (`Clock`) dışarıdan enjekte edilir.
- **Kimlikler:** Oda kodu 6 karakterlik büyük harf/rakam okunabilir koddur (`0`, `O`, `1`, `I` hariç); oyuncu oturum kimliği sunucu üretimi `crypto.randomUUID()` değeridir.
- **Silah havuzu:** Tüm silah ve geri tepme katsayıları `packages/shared` içindeki tek silah havuzu tablosunda tanımlanır; kod içinde dağınık sihirli sayılar kullanılmaz.

## Known traps
<!-- Boş başlatıldı. Yalnızca inceleme/triage sürecinde gerçek bulgu olarak doğrulanan yığın tuzakları eklenir:
     "<tuzak> — <bunun yerine ne yapılmalı> — <spec/bulgu kaynağından>". -->
- Kare döngüsüyle ilerleyen durum (öngörü/enterpolasyon) döngü kapalıyken (`testMode` / `prefers-reduced-motion`) hiç ilerlemez — statik çizim yolu ham sunucu durumunu kullanmalıdır (`selectRenderFrame`) — spec 0003, review round 1 H-1.
- rAF ile FPS sınırlarken son kare zamanını `now`'a sıfırlamak 120'nin katı olmayan yenileme hızlarında (144/165 Hz) FPS'i yarıya düşürür — kalanı taşı (bütçeyi bir aralık ilerlet) ve ~1 ms titreme toleransı bırak (`FramePacer`) — spec 0003, review round 1 M-1.
- `SkeletonUtils.clone` ile klonlanan avatarlar şablonun geometri ve malzemelerini paylaşır — avatar gruplarını genel `disposeObject3D` ile değil `AvatarRig.dispose()` ile kaldır, takım rengini paylaşılan malzemeye yazma (takım başına önbellekli klon, `TeamMaterials`) — spec 0005 plan.
- Testlerdeki sahte `WebGLRenderer`'da `shadowMap` (ve diğer GPU alanları) bulunmayabilir — renderer ayarlarını yalnızca alan varsa yap (`ArenaViewport.applyAssets`) — spec 0005 plan.

## Enforced by tooling
- `tsc --noEmit`: `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes` uyumlu tip güvenliği.
- `ESLint 9`: kullanılmayan değişkenler, yasak modül bağımlılık sınırları (`docs/architecture.md`), temel TypeScript kuralları.
- `Vitest`: iş kuralları, geri tepme determinizmi ve modül sınır kuralları `scripts/check` içinde otomatik denetlenir.
