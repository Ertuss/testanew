# Spec 0002 — fps-combat-loop

- Status: Shipped
- Mode: lite
- Plan: `specs/plans/0002-plan.md`
- Self-critique: done

## Intent
Yürüyen iskelet (`0001`) üzerine tam oynanabilir 1. şahıs Counter-Strike tarzı FPS çatışma döngüsünü ve taktiksel oyun arayüzünü kuruyoruz. Oyuncular 1. şahıs kamerasıyla arenada `WASD` ve fareyle hareket edip nişan alabilecek, `AK-47` (Kırmızı) ve `M4` (Mavi) silahlarıyla kendilerine özgü geri tepme altında ateş edebilecek, yetkili sunucu üzerinde isabet/hasar/dost-ateşi-engeli/ölüm/3 sn yeniden doğma ve ilk 30 takım skorunda biten maç döngüsünü oynayabileceklerdir. Kurumsal kart görünümü yerine taktiksel FPS lobi, 1. şahıs silah görünümü, nişangâh, kill-feed ve skor tablosu sunulacaktır. Raunt tabanlı bomba/ekonomi modu, ses efektleri, kafa vuruşu (headshot) çarpanı, zıplama/eğilme ve VDS'e SSH deploy bu spesifikasyonun dışındadır.

## Requirements
- **1. şahıs hareket ve çarpışma:** Oyuncu aktif maçta yatay düzlemde (`WASD`) hareket edebilir ve fareyle yatay/dikey (yaw/pitch) nişan alabilir. Hareket hızı üst sınırı, harita sınır duvarları ve arena içindeki siper kutularıyla çarpışma yetkili sunucunun sabit tick simülasyonunda zorlanır; oyuncu engellerin içinden geçemez.
- **Ateş etme, şarjör ve doldurma:** Oyuncu ateş ettiğinde silahının mermisi 1 azalır ve silah havuzundaki `fireIntervalMs` atış aralığı sunucuda zorlanır (aralıktan hızlı gelen atışlar yoksayılır). Şarjör `0` olduğunda ateş edilemez; oyuncu `R` ile (veya boş şarjörde ateş denediğinde otomatik) doldurma başlatabilir ve silahın `reloadMs` süresi sonunda şarjör tam kapasiteye (`30`) dolar.
- **Silaha özgü geri tepme (BR-3):** Ardışık atışlarda hem 1. şahıs nişan/kamera açısı hem sunucudaki atış ışını sapması silah havuzundaki (`AK-47` / `M4`) deterministik geri tepme eğrisini izler; ateş kesildiğinde geri tepme başlangıç açısına toparlanır.
- **Sunucu yetkili isabet ve dost ateşi engeli (BR-4):** Her atışın isabet hesabı sunucuda ışın kesişimiyle (raycast) yapılır. Atış ışını önce harita duvarına veya sipere çarparsa arkadaki oyuncuya hasar vermez. Rakip oyuncunun vuruş alanına (hitbox) isabet eden atış silahın hasarını (`AK-47: 36`, `M4: 29`) canından düşer ve vuran oyuncuya isabet onayı (`hit marker`) iletilir. Kendi takım arkadaşına isabet eden atış can düşmez ve skor yazmaz.
- **Ölüm, skor ve 3 sn yeniden doğma (BR-5):** Canı `<= 0` olan oyuncu ölür (can `0` olarak sabitlenir); ölü oyuncu hareket edemez, ateş edemez ve tekrar hasar alamaz. Vuran oyuncunun öldürme (`kills`), ölen oyuncunun ölüm (`deaths`) ve vuran takımın skoru `+1` artar; odadaki tüm oyunculara ölüm bildirimi (kill-feed) yayınlanır. Tam `3000 ms` sonra ölen oyuncu kendi takım doğma noktasında `100` can ve dolu şarjörle (`30`) yeniden doğar.
- **30 skor maç bitişi ve 5 sn sonra yeni maç (BR-6):** Bir takım `30` skora ulaştığında maç sona erer, kazanan takım ve final skor tablosu tüm odaya yayınlanır; maç sonu bekleme süresince hareket ve ateş durdurulur. Tam `5000 ms` sonra aynı odadaki oyuncularla takım skorları, oyuncu K/D istatistikleri, canlar (`100`), şarjörler (`30`) ve konumlar sıfırlanarak yeni maç başlar.
- **Taktiksel FPS arayüzü ve 1. şahıs görünüm:** Lobi ve oyun içi arayüz kurumsal form kartı yerine karanlık taktiksel FPS görünümüne sahiptir. Oyun alanında 1. şahıs kamera, elde tutulan `AK-47`/`M4` görsel silah modeli, merkezde dinamik nişangâh (crosshair), isabet anında kısa hit-marker, üstte Kırmızı–Mavi takım skoru ve oda kodu, sağ üstte kill-feed, altta can + şarjör (`30 / 30`) ve `Tab` basılıyken skor tablosu (takma ad, takım, öldürme, ölüm) gösterilir.
- **Güvenlik ve oturum bütünlüğü:** İstemci yalnızca hareket/nişan/ateş/doldurma girdisi gönderir; istemciden gelen sahte can/hasar/skor alanları yoksayılır/reddedilir. Tüm savaş ve skor olayları yalnızca ilgili odanın oturumlarına yayınlanır; kill-feed ve skor tablosundaki takma adlar yalnızca düz metin olarak işlenir (XSS yok).

## User experience
- **Flow:**
  1. Oyuncu uygulamayı açar → Taktiksel FPS lobi ekranı (`empty` / `loading` / `error`).
  2. Oda kurup veya koda katılıp arenaya girdiğinde 1. şahıs görünüm ve "Oyuna Başlamak İçin Tıkla" duraklama katmanı (`paused`) açılır (klavyeyle oda kodu kopyalama ve "Odadan Ayrıl" erişilebilir).
  3. Oyuncu arenaya tıkladığında fare kilidi (Pointer Lock) devreye girer (`playing`): WASD ile hareket, fareyle nişan, sol tıkla ateş, `R` ile doldurma, `Tab` ile skor tablosu, `Esc` ile tekrar `paused` durumuna dönüş.
  4. Oyuncu vurulup canı `0` olunca `eliminated` katmanı (vuran oyuncu adı + 3 sn yeniden doğma geri sayımı) görünür; süre dolunca otomatik `playing` (veya imleç serbestse `paused`) durumuna döner.
  5. Bir takım `30` skora ulaştığında `match_end` katmanı (kazanan takım + final K/D skor tablosu + 5 sn yeni maç geri sayımı) açılır; süre dolunca yeni maç otomatik başlar.
  6. Aktif oyunda sunucu bağlantısı koparsa `disconnected` katmanı (`Tekrar Dene` / `Lobiye Dön`) gösterilir.
- **States:**
  - Lobi: `empty`, `loading`, `error`
  - Arena / Oyun: `paused` (fare kilidi kapalı / `Esc`), `playing` (aktif 1. şahıs oyun + `Tab` skor tablosu), `eliminated` (3 sn yeniden doğma geri sayımı), `match_end` (5 sn maç sonu skor ekranı), `disconnected` (bağlantı kaybı)
- **Design reference:** none — the flow above is the design.
- **Accessibility:** Lobi girdileri görünür `<label>` etiketine ve klavye (`Tab`/`Enter`) desteğine sahiptir; duraklama (`paused`), ölüm (`eliminated`), maç sonu (`match_end`) ve hata (`error`/`disconnected`) duyuruları uygun ARIA rolleri (`role="alert"` / `role="status"`) ile sunulur; yüksek kontrast korunur; `?testMode=1` ve `prefers-reduced-motion: reduce` altında geçiş/animasyonlar kapalıdır.

## Constraints & out of scope
- **Sensitive area:** None (`docs/domain.md`).
- **Determinizm:** Sunucu simülasyonu enjekte edilebilir saat (`Clock`) ve sabit tick adımıyla (30 Hz / `~33.33 ms`) çalışır; istemci `?testMode=1` altında sabit deterministik kare ve kapalı CSS geçişleriyle açılır.
- **Vuruş alanı, fizik ve yerel ortam kararları:** Tek gövde hitbox + sabit silah hasarı (`AK-47: 36`, `M4: 29`), yatay `WASD` hareketi (`y = 0`, sabit göz yüksekliği `1.65 m`), varsayılan yerel sunucu portu `3001` ve backlog `B-1` (`.env.example` + `docs/conventions.md` Vitest 5.x notu) bu spesifikasyonda kapatılır.
- **OUT OF SCOPE:**
  - Kafa vuruşu (headshot) çarpanı, zıplama/eğilme fiziği, ses efektleri ve mermi izi partikülleri
  - Raunt tabanlı bomba/ekonomi modu, çoklu harita, kullanıcı hesabı/kalıcı profil
  - VDS'e SSH deploy (ayrı aşama)

## Acceptance criteria
- [x] AC-1 — **Sunucu yetkili hareket ve çarpışma:** Aktif oyuncu `WASD` girdisiyle sabit tick simülasyonunda hareket eder; aşırı hız girdileri hız üst sınırına kırpılır ve oyuncu harita sınır duvarları ile siper kutularının içinden geçemez.
- [x] AC-2 — **Ateş hızı, şarjör ve doldurma:** Her atış şarjörü 1 eksiltir ve silahın `fireIntervalMs` aralığından sık ateş istekleri reddedilir; şarjör `0` iken ateş durur, doldurma (`R` veya boş şarjör) `reloadMs` süresi dolunca şarjörü `30`'a tamamlar.
- [x] AC-3 — **Silaha özgü geri tepme uygulaması (BR-3):** Ardışık atışlarda `AK-47` ve `M4` kendi deterministik geri tepme eğrilerini sunucu atış yönüne ve istemci 1. şahıs kamerasına uygular; ateş kesildikten sonra geri tepme başlangıca toparlanır.
- [x] AC-4 — **Yetkili raycast isabet, siper koruması ve dost ateşi engeli (BR-4):** Rakibe engelsiz doğrultulan atış silah hasarını (`AK-47: 36`, `M4: 29`) düşer ve vuran oyuncuya isabet onayı verir; aradaki duvar/siper isabeti engeller; takım arkadaşına isabet eden atış hasar vermez ve skor yazmaz.
- [x] AC-5 — **Ölüm, K/D skoru, kill-feed ve 3 sn yeniden doğma (BR-5):** Canı `<= 0` olan oyuncunun canı `0` olur, ölü durumda ateş/hareket edemez ve tekrar hasar alamaz; vuran oyuncunun `kills`, ölenin `deaths` ve takım skoru `+1` artar, kill-feed yayınlanır ve tam `3000 ms` sonra oyuncu kendi doğma noktasında `100` can ve `30` mermiyle yeniden doğar.
- [x] AC-6 — **30 skor maç bitişi ve 5 sn sonra yeni maç (BR-6):** Bir takım `30` skora ulaştığında maç `match_end` durumuna geçer, kazanan takım ve skor tablosu yayınlanır, hareket/ateş durur; tam `5000 ms` sonra skorlar, K/D, canlar (`100`), şarjörler (`30`) ve konumlar sıfırlanarak yeni maç başlar.
- [x] AC-7 — **Taktiksel FPS arayüzü, 1. şahıs silah modeli ve HUD:** 1. şahıs kamera ile `AK-47`/`M4` silah görünümü çizilir; oyun içi HUD `paused` ve `playing` durumlarında oda kodunu, Kırmızı–Mavi takım skorunu, can/şarjör (`30 / 30`), nişangâh, hit-marker, kill-feed ve `Tab` skor tablosunu gösterir.
- [x] AC-8 — **Ölüm ve maç sonu katmanları (`eliminated`, `match_end`):** Oyuncu öldüğünde `eliminated` geri sayım katmanı, maç bittiğinde `match_end` kazanan + final skor tablosu + geri sayım katmanı görünür ve süreler dolunca oyun durumuna döner.
- [x] AC-9 — **Savaş güvenliği, oda izolasyonu ve XSS koruması:** İstemcinin gönderdiği yetkisiz/sahte can, hasar veya skor alanları sunucu durumunu değiştiremez; savaş/kill-feed/skor olayları yalnızca ilgili odaya gider; kill-feed ve skor tablosundaki takma adlar yalnızca düz metin (`textContent`) olarak işlenir.

## Verification evidence
- `CHECK GREEN (full, 5 steps, 13 s) @9ae44e8` (`./scripts/check` — 43 unit + 7 integration = 50 test; `git diff --name-only 9ae44e8 HEAD -- . ':!specs/'` boş)
- UI ekran görüntüleri: `S-1..S-4 agent-captured, judged by Ertuss at SHIP, 2026-12-12`
- Kasıtlı kırma doğrulaması (dış geçici kopyada 4/4 RED): `AC-1` (siper çarpışması), `AC-4` (dost ateşi engeli), `AC-5` (3 sn respawn), `AC-9` (sahte alan reddi)

## Definition of Done
- [x] Every acceptance criterion mapped to proof (test or reproducible observation)
- [x] `scripts/check` green
- [x] Independent review done; real findings fixed, noise rejected with written rationale, deferred ones in `specs/backlog.md`
- [x] Docs / ADRs updated if behavior or architecture changed
- [x] Spec moved to `specs/done/` (it becomes immutable there)

## Scorecard (fill at ship — honest numbers make the process improvable)
| Metric | Value |
|---|---|
| Spec revisions | 1 |
| Fix rounds | 1 |
| Review findings: real / noise / deferred | 5 / 0 / 3 (B-3, B-4, B-5) |
| Regressions introduced | 0 |
| Bugs escaped to production | 0 |
