# Architecture

## System overview
Bu sistem, internete erişimi olan herkesin tarayıcı üzerinden oynayabildiği, istemci GPU'su ile 3B grafik çizen (Three.js / WebGL2) çevrim içi 5v5 FPS oyunudur. Mimari stil **tek depoda (npm workspaces monorepo) Yetkili Sunucu–İstemci (Modüler Monolit)** yapısıdır. Peer-to-peer (WebRTC) yerine tek VDS üzerinde yetkili Node.js + WebSocket (`ws`) sunucusu seçilmiştir: NAT/güvenlik duvarı sorunsuz bağlantı, oyuncu IP gizliliği, host düşmesine karşı oda sürekliliği ve isabet/hasar/skor otoritesi sağlar. İstemci ağ katmanı tek bir `Transport` arayüzü arkasında tutulur; ileride WebRTC DataChannel gerekirse oyun mantığı değişmeden taşınabilir.

## Modules / components and ownership

| Module | Single responsibility | Owns |
|---|---|---|
| `packages/shared` | Çalışma zamanından bağımsız oyun kuralları, matematik ve protokol sözleşmeleri | Silah havuzu (`AK-47`, `M4`), deterministik geri tepme eğrileri, takım dengeleme kuralı, harita/hitbox geometrisi, istemci–sunucu mesaj şemaları |
| `apps/server` | VDS üzerinde çalışan tek yetkili oyun sunucusu | Aktif odalar, oyuncu oturumları, sabit tick (20–30 Hz) simülasyonu, isabet/hasar/ölüm/respawn ve skor otoritesi, WebSocket adaptörü |
| `apps/client` | Tarayıcıda çalışan 3B GPU istemcisi | Three.js WebGL2 sahne çizimi, FPS kontrolleri (Pointer Lock, WASD, fare nişanı), istemci öngörüsü/enterpolasyonu, lobi/HUD arayüzü ve `Transport` adaptörü |

## Communication rules
- İstemci ↔ sunucu iletişimi yalnızca `packages/shared` içinde tanımlı tipli protokol mesajlarıyla yapılır (istemci → sunucu: `create_room`, `join_room`, `leave_room`, `player_input` (isteğe bağlı `quietWalk`), `jump`, `shoot`, `reload`, `ping`; sunucu → istemci: `room_joined`, `room_state` (oyuncu `position.y` gerçek yükseklik ve `grounded`), `room_left`, `hit_confirm`, `player_shot`, `player_sound` (`footstep` / `land`), `pong`, `error`). Maç sonu ayrı bir mesaj değildir: `room_state.matchStatus = 'match_end'`. Zıplama, yer çekimi ve kasa üstünde durma fiziği `packages/shared` içindeki `stepPlayerMotion` ile istemci ve sunucuda aynıdır.
- İstemci yalnızca kullanıcı girdisini ve atış niyetini gönderir; hareket sınırları, atış hızı, isabet, can ve skor kararı her zaman `apps/server` otoritesindedir.
- `apps/server` içinde oyun simülasyon çekirdeği (`apps/server/src/sim`) ile WebSocket katmanı (`apps/server/src/net`) ayrıdır; simülasyon doğrudan soket nesnesiyle konuşmaz, tipli komut/olay arayüzüyle çağrılır.
- `apps/client` içinde lobi/HUD arayüzü, Three.js sahne katmanına doğrudan erişmez; tek yönlü istemci durum/olay katmanı üzerinden haberleşir.
- İstemci ağ bağlantısı tek bir `Transport` arayüzü arkasındadır.

## Forbidden dependencies (make them testable)
1. `packages/shared`, ne `apps/client` (DOM, `window`, `three`) ne de `apps/server` (`ws`, Node ağ/dosya API'leri) modüllerine bağımlı olamaz — tamamen saf TypeScript'tir.
2. `apps/client` ve `apps/server` birbirinden doğrudan hiçbir dosya veya tip import edemez; tüm ortak kod `packages/shared` üzerinden paylaşılır.
3. Sunucu simülasyon çekirdeği (`apps/server/src/sim`), `ws` veya Node HTTP/soket modüllerini doğrudan import edemez.
4. İstemci HUD/lobi UI katmanı (`apps/client/src/ui`), `three` modülünü veya 3B sahne nesnelerini doğrudan import edemez.

*(Üçüncü parti paket politikası için bkz. `docs/security.md` "Dependencies".)*

## Deliberately out of scope
- Raunt tabanlı bomba/ekonomi oyun modu (MVP sonrası aşamada değerlendirilecek)
- Kullanıcı hesabı, giriş/kayıt, kalıcı profil ve sıralamalı lig/eşleştirme (matchmaking)
- Çoklu harita, mağaza/silah satın alma ekonomisi, sesli sohbet
- Mobil dokunmatik kontroller
- Peer-to-peer (WebRTC) ağ taşıyıcısı (yalnızca `Transport` arayüzü ile kapı açık tutulur)
