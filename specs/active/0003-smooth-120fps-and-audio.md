# Spec 0003 — smooth-120fps-and-audio

- Status: In progress
- Mode: lite
- Plan: `specs/plans/0003-plan.md`
- Self-critique: done

## Intent
Oyuncuların tarayıcıda yaşadığı 30 Hz sıçramalı hareket hissini ortadan kaldırıp en fazla `120 FPS` akıcılıkta oynanış ve hazır ses dosyalarına dayalı gerçek zamanlı taktiksel ses geri bildirimi ekliyoruz. Yerel oyuncu hareketi istemci öngörüsü ve yumuşak sunucu mutabakatıyla akıcı işlenecek, diğer oyuncular yumuşak enterpolasyonla hareket edecek, çizim döngüsü maksimum `120 FPS` ile sınırlandırılacak ve açık lisanslı (CC0) hazır ses dosyalarıyla `AK-47`/`M4` atış, yürüme adımı, şarjör doldurma, boş tetik, isabet ve öldürme sesleri çalacaktır. Ayrıca önceki turlardan bekleyen üç küçük UX iyileştirmesi (`B-3`, `B-4`, `B-5`) kapatılacaktır. 3B `.glb` harita/karakter/silah modelleri bir sonraki spesifikasyona (`0004`) bırakılmıştır.

## Requirements
- **Maksimum 120 FPS kare sınırı, FPS ve Ping göstergesi:** İstemci çizim döngüsü saniyede en fazla `120` kare (`~8.33 ms` minimum kare aralığı) üretir; yüksek yenileme hızlı ekranlarda kare hızı `120` üzerine çıkmaz (60 Hz ekranda 60 FPS, 144+ Hz ekranda en fazla 120 FPS). Oyun içi HUD güncel FPS değerini ve yanında sunucu gidiş-dönüş gecikmesini (**Ping**, `ms`) gösterir; ping değerine göre renk göstergesi değişir: `< 60 ms` **yeşil**, `60–120 ms` **sarı**, `> 120 ms` **kırmızı**.
- **İstemci hareket öngörüsü ve sunucu mutabakatı:** Aktif oyunda yerel oyuncunun `WASD` hareketi, sunucunun 30 Hz paketini beklemeden her karede ortak çarpışma kurallarıyla yerel olarak hesaplanır. Sunucudan yetkili konum geldiğinde küçük farklar yumuşakça giderilir; yeniden doğma, maç sıfırlama veya büyük sapma durumlarında sunucu konumu anında yetkili kabul edilir.
- **Diğer oyuncuların enterpolasyonu:** Odadaki rakip ve takım arkadaşlarının konum ve bakış açıları (`yaw`) sunucu paketleri arasında sıçramadan yumuşakça enterpole edilir. Yeniden doğma veya maç sıfırlama anında harita boyunca kayma (warp) yapılmaz; yeni doğma konumuna anında geçilir.
- **Hazır ses dosyalarıyla taktiksel ses sistemi:** Oyun sesleri açık lisanslı (CC0) hazır ses dosyalarından yüklenir (`AK-47` atış, `M4` atış, yürüme adımı, şarjör doldurma, boş tetik, isabet, öldürme, hasar alma) ve kullanıcı istediğinde yalnızca dosyaları değiştirerek kendi seslerini kullanabilir. Tarayıcı otomatik oynatma kısıtı nedeniyle ses motoru ilk kullanıcı etkileşiminde etkinleşir; bir ses dosyası yüklenemezse oyun çökmeden sessiz devam eder.
- **Savaş ve yürüme ses tetikleyicileri:** Yerel `AK-47`/`M4` atışında ilgili silah sesi, boş şarjörde boş tetik sesi, doldurmada şarjör sesi, `hit_confirm` anında isabet/öldürme sesi, can düştüğünde hasar alma sesi ve hayattaki oyuncu hareket ederken belirli adım mesafesinde ritmik yürüme sesi çalar. Odadaki diğer oyuncuların ateş etmesi mesafeye göre kısılan sesle duyulur. Ölü, `paused` veya `match_end` durumlarında yürüme ve ateş sesleri susar.
- **Ses denetimleri:** Oyuncu `paused` katmanında ses düzeyini (`0%–100%`) ayarlayabilir ve düğmeyle veya `M` tuşuyla sesi açıp kapatabilir (`muted`). Sessiz veya `0%` düzeyindeyken hiçbir ses çıkışı üretilmez; tercih oturum boyunca korunur.
- **UX odak ve klavye iyileştirmeleri (`B-3`, `B-4`, `B-5`):** `paused` durumundayken `Tab` tuşu butonlar arası klavye odak gezinmesini engellemez (`Tab` skor tablosu yalnızca aktif `playing` durumunda yakalanır); pencere odağı kaybedildiğinde (`blur`) skor tablosu ve basılı tuşlar sıfırlanır; oda kodu geri bildirim metni seçilebilir durumdadır.

## User experience
- **Flow:**
  1. Oyuncu lobiye girip oda kurar/katılır → `paused` ekranı açılır; burada mevcut düğmelere ek olarak ses aç/kapa ve ses düzeyi kaydırıcısı bulunur; `Tab` ile tüm düğmeler arasında gezilebilir.
  2. Oyuncu "Oyuna Başlamak İçin Tıkla"ya bastığında ses motoru kilidi açılır ve `playing` moduna geçilir: üst köşede canlı FPS sayacı görünür, `WASD` ile yağ gibi akıcı 120 FPS hareket ve ritmik adım sesleri duyulur, sol tıkla `AK-47`/`M4` silah sesleri ve isabet/öldürme sesleri duyulur.
  3. Oyuncu oyun sırasında `M` tuşuyla veya `Esc` → `paused` ekranındaki ses kontrolüyle sesi anında kapatıp açabilir (`muted` göstergesiyle).
  4. `eliminated`, `match_end` ve `disconnected` akışları mevcut davranışını korur; ölüm ve maç sonunda yürüme/ateş sesleri kesilir.
- **States:**
  - Lobi: `empty`, `loading`, `error`
  - Arena / Oyun: `paused` (ses düzeyi + sessize alma kontrolü, `Tab` klavye gezinmesi), `playing` (120 FPS sayaç + aktif/sessiz ses durumu + akıcı hareket/enterpolasyon), `eliminated`, `match_end`, `disconnected`
- **Design reference:** none — the flow above is the design.
- **Accessibility:** Ses düzeyi kaydırıcısı görünür `<label>` ve `aria-valuetext` (yüzde) taşır; sessize alma düğmesi `aria-pressed` durumunu bildirir; `paused` ekranında `Tab` ile tüm eylemlere klavyeden ulaşılır; `?testMode=1` ve `prefers-reduced-motion: reduce` altında ses oynatımı ve sürekli çizim döngüsü kapalıdır.

## Constraints & out of scope
- **Sensitive area:** None (`docs/domain.md`).
- **Telif ve varlık hijyeni:** Yalnızca açık lisanslı **CC0 (Public Domain)** hazır ses dosyaları (`apps/client/public/assets/audio/`, `LICENSE.txt` belgeli) depoya eklenir; kullanıcı aynı dosya adıyla kendi seslerini doğrudan değiştirebilir.
- **Determinizm:** Kare sınırı, ping eşikleri (`< 60` yeşil, `60–120` sarı, `> 120` kırmızı), istemci öngörüsü, enterpolasyon ve adım sesi mesafe sayacı saf saat/dt fonksiyonlarıyla deterministik test edilir; `?testMode=1` ses, periyodik ping ve sürekli rAF döngüsünü devre dışı bırakır.
- **OUT OF SCOPE:**
  - 3B `.glb` harita, karakter ve silah modelleri, PBR dokular, namlu ateşi ve mermi izi (`Spec 0004`)
  - Gelişmiş 3B yankı/duvar arkası ses sönümleme (audio occlusion)
  - VDS'e SSH deploy (ayrı aşama)

## Acceptance criteria
- [ ] AC-1 — **Maksimum 120 FPS sınırı, FPS ve Ping göstergesi:** Çizim döngüsü `120 FPS` üst sınırını (`>= 1000/120 ms` kare aralığı) uygular; yüksek hızlı tetiklemelerde fazla kareler atlanır; oyun içi HUD güncel FPS değerini ve yanında sunucu gidiş-dönüş Ping (`ms`) değerini `< 60 ms` yeşil, `60–120 ms` sarı, `> 120 ms` kırmızı renk sınıfıyla gösterir.
- [ ] AC-2 — **İstemci hareket öngörüsü ve sunucu mutabakatı:** Yerel oyuncunun `WASD` hareketi sunucu paketi beklemeden her karede ortak çarpışma kurallarıyla ilerler; küçük sunucu sapmaları yumuşakça giderilir, büyük sapma/respawn/maç sıfırlama anında sunucu konumu anında benimsenir.
- [ ] AC-3 — **Diğer oyuncuların enterpolasyonu ve warp engeli:** Diğer oyuncuların konum ve `yaw` açıları 30 Hz sunucu paketleri arasında yumuşakça enterpole edilir; respawn veya maç sıfırlama sonrası büyük konum sıçramasında kayma yapmadan yeni doğma konumuna anında geçilir.
- [ ] AC-4 — **Hazır ses dosyası yükleyici ve güvenli hata toleransı:** Ses motoru açık lisanslı (CC0) hazır ses dosyalarını (`AK-47`, `M4`, adım, doldurma, boş tetik, isabet, öldürme, hasar alma) yükler ve ilk kullanıcı etkileşiminde etkinleşir; yüklenemeyen veya eksik ses dosyası oyunu çökertmez.
- [ ] AC-5 — **Savaş ve mesafeli rakip ses tetikleyicileri:** `AK-47` ve `M4` atışlarında ilgili silah sesi, boş şarjörde boş tetik, doldurmada şarjör sesi, `hit_confirm` ile isabet/öldürme sesi, can azalmasında hasar sesi ve diğer oyuncuların ateşinde mesafeye göre kısılan silah sesi tetiklenir; ölü veya `match_end` durumlarında ateş sesi çalmaz.
- [ ] AC-6 — **Yürüme adım sesleri:** Aktif oyunda (`playing`) hayattaki oyuncu hareket ederken belirli adım mesafesi tamamlandığında yürüme sesi tetiklenir; oyuncu durduğunda, öldüğünde, `paused` veya `match_end` durumundayken adım sesi çalmaz.
- [ ] AC-7 — **Ses düzeyi ve sessize alma kontrolü:** `paused` ekranında erişilebilir ses düzeyi kaydırıcısı (`0%–100%`) ve sessize alma düğmesi (`aria-pressed` + `M` kısayolu) bulunur; sessiz veya `0%` durumunda hiçbir ses çıkışı üretilmez ve tercih oturum boyunca korunur.
- [ ] AC-8 — **UX odak/klavye ve deterministik mod (`B-3`, `B-4`, `B-5`):** `paused` ekranında `Tab` tuşu butonlar arası odak gezinmesini engellemez (`Tab` skor tablosu yalnızca aktif `playing` modunda açılır), `window.blur` anında skor tablosu ve basılı tuşlar sıfırlanır, oda kodu geri bildirim metni seçilebilir ve `?testMode=1` ses ile sürekli çizim döngüsünü kapalı tutar.

## Definition of Done
- [ ] Every acceptance criterion mapped to proof (test or reproducible observation)
- [ ] `scripts/check` green
- [ ] Independent review done; real findings fixed, noise rejected with written rationale, deferred ones in `specs/backlog.md`
- [ ] Docs / ADRs updated if behavior or architecture changed
- [ ] Spec moved to `specs/done/` (it becomes immutable there)

## Scorecard (fill at ship — honest numbers make the process improvable)
| Metric | Value |
|---|---|
| Spec revisions | 1 |
| Fix rounds | 2 |
| Review findings: real / noise / deferred | 10 / 1 / 2 (B-6, B-7) |
| Regressions introduced | 1 (H-1: build'de girdi, review round 1'de yakalandı ve fix-1'de düzeltildi) |
| Bugs escaped to production | 0 |
