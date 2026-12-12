# Spec 0004 — jump-and-quiet-walk

- Status: In progress
- Mode: lite
- Plan: `specs/plans/0004-plan.md`
- Self-critique: done

## Intent
Oyuncular şu an zıplayamıyor ve her zaman aynı hızda, sesli adımlarla yürüyor; bu, taktiksel FPS hissini zayıflatıyor. `Space` tuşuyla yer çekimi kurallarına uyan gerçekçi bir zıplama (doğrusal değil: yükselirken yavaşlayan, tepe noktasından sonra hızlanarak düşen) ve yere inişte bir iniş sesi ekliyoruz; haritaya üstüne zıplanıp durulabilen alçak kasalar konuyor. `Shift` basılıyken oyuncu yarı hızda ve adım sesi çıkarmadan yürüyebilecek; bunun taktik anlamı olsun diye diğer oyuncuların normal adım ve iniş sesleri artık mesafeye göre kısılarak duyulacak. Başarı: zıplama ve iniş her iki istemcide de doğal görünür ve duyulur, sessiz yürüyen oyuncu rakibine kendini adım sesiyle ele vermez. Bilinçli olarak yapılmayanlar: görsel yenileme (3B modeller, dokular) ve yeni silah sesleri (sonraki spec), çömelme, düşme hasarı, havada isabet cezası ve B-6 mutabakat iyileştirmesi.

## Requirements
- **Yer çekimli zıplama:** Hayatta, aktif oyunda (`playing`) ve yerde (zeminde ya da bir kasanın üstünde) duran oyuncu `Space`'e bastığında zıplar. Dikey hareket sabit yer çekimiyle belirlenir: kalkışta en hızlı yükselir, tepeye yaklaştıkça yavaşlar, tepe noktasından sonra giderek hızlanarak düşer. Zıplama tepe yüksekliği yerden yaklaşık `1,0 m`'dir. Havadayken, ölüyken, `paused` veya `match_end` durumunda `Space` zıplatmaz. `Space` basılı tutmak yalnızca bir kez zıplatır; yeniden zıplamak için tuş bırakılıp tekrar basılmalıdır (inişte otomatik tekrar zıplama yoktur).
- **Havada momentum:** Kalkış anındaki yatay hız havada korunur; oyuncu havadayken hareket tuşlarıyla yatay hızını yerdeki ivmenin yaklaşık `%15`'i kadar etkileyebilir (hafif yön düzeltme; keskin dönüş yok). Havadayken de harita duvarları ve siperlerle yatay çarpışma geçerlidir.
- **Alçak kasalar:** Haritaya, üstüne zıplanarak çıkılabilen birkaç alçak kasa (yaklaşık `0,9–1,0 m` yükseklik) eklenir. Oyuncu kasanın üstünde durabilir, üstünde yürüyebilir ve kenarından yürüyerek düştüğünde yer çekimiyle aşağı iner. Mevcut `1,8–2,2 m` yüksekliğindeki siperler duvar olarak kalır; zıplanarak üstlerine çıkılamaz.
- **Sunucu yetkisi ve görünürlük:** Oyuncunun yüksekliği (zıplama, kasa üstü, düşme) yetkili sunucu durumunun parçasıdır. Diğer oyuncular zıplayan oyuncuyu yükselip alçalırken yumuşak hareketle görür. Atışlar havadaki ya da kasa üstündeki oyuncuya gerçek yüksekliğinde isabet eder. Yerel oyuncunun kamerası zıplamaya sunucu paketini beklemeden anında tepki verir (mevcut istemci öngörüsüyle aynı ilke).
- **Havada ateş:** Havadayken ateş etme, yerdeki gibi çalışır; ek bir isabet cezası yoktur.
- **İniş sesi:** Havada geçen bir sürenin ardından zemine ya da kasa üstüne inildiğinde bir kez iniş sesi çalar. İniş sesi açık lisanslı (CC0) hazır bir ses dosyasından gelir ve aynı dosya adıyla değiştirilebilir. İniş sesi yalnızca en az `0,3 m` düşüldüğünde çalar; daha kısa düşüşler sessizdir (normal zıplama ve kasadan inme her zaman ses çıkarır).
- **Shift ile sessiz yürüme:** Yerdeyken `Shift` basılı tutulduğu sürece oyuncu normal hızın yarısıyla (`3,25 m/s`; normal `6,5 m/s`) yürür ve adım sesi çıkmaz — ne kendisi ne diğer oyuncular duyar. `Shift` bırakılınca normal hıza ve adım seslerine dönülür.
- **Diğer oyuncuların adım ve iniş sesleri:** Odadaki diğer oyuncuların normal yürüyüş adım sesleri ve iniş sesleri, mevcut uzak silah sesi gibi mesafeye göre kısılarak duyulur. Sessiz yürüyen oyuncunun adımları duyulmaz.
- **Ses kuralları korunur:** Yeni sesler mevcut ses düzeyi, sessize alma (`M`), `?testMode=1` ve `prefers-reduced-motion` kurallarına uyar; dinleyen oyuncu ölüyken, `paused` veya `match_end` durumundayken adım ve iniş sesleri çalmaz.

## User experience
- **Flow:**
  1. Oyuncu odaya girer → `paused` ekranında mevcut kontrollerin yanında kısa bir kontrol listesi görür (`Space`: Zıpla, `Shift`: Sessiz yürü).
  2. "Oyuna Başlamak İçin Tıkla" ile `playing` moduna geçer; `Space` ile zıplar, kamera doğal bir yay çizerek yükselir ve iner, inişte iniş sesi duyulur.
  3. Alçak bir kasaya doğru zıplayıp üstüne çıkar, üstünde yürür, kenardan yürüyerek aşağı düşer.
  4. `Shift`'i basılı tutarak yavaş ve sessiz yürür; bıraktığında normal hıza ve adım seslerine döner.
  5. Rakip yürürken adım seslerini, zıplayıp indiğinde iniş sesini mesafeye göre kısık duyar; rakip `Shift` ile yürüyorsa adım sesi duymaz.
- **States:**
  - Arena / Oyun: `paused` (kontrol listesi görünür), `playing` (yerde / havada / kasa üstünde; normal yürüme / sessiz yürüme), `eliminated`, `match_end`, `disconnected` — son üçü mevcut davranışını korur; bu durumlarda zıplama ve yeni sesler devre dışıdır.
- **Design reference:** none — the flow above is the design.
- **Accessibility:** Tüm yeni eylemler klavyeyle yapılır; kontrol listesi `paused` ekranında okunabilir metin olarak bulunur; tuş tekrarı (`event.repeat`) ek zıplama tetiklemez.

## Constraints & out of scope
- **Sensitive area:** None (`docs/domain.md`).
- **Telif ve varlık hijyeni:** İniş sesi yalnızca açık lisanslı **CC0 (Public Domain)** bir kaynaktan eklenir ve `apps/client/public/assets/audio/LICENSE.txt` içinde belgelenir; mevcut ses dosyalarıyla aynı biçim ve tarayıcı uyumluluğu korunur.
- **Determinizm:** Zıplama fiziği, kasa üstünde durma/düşme ve sessiz yürüme hızı saf zaman adımı (dt) fonksiyonlarıyla deterministik test edilir; istemci ve sunucu aynı ortak hareket kurallarını kullanır.
- **Uyumluluk:** Mevcut 120 FPS sınırı, istemci öngörüsü, enterpolasyon, ses kontrolleri ve 0002/0003 davranışları bozulmaz.
- **OUT OF SCOPE:**
  - Görsel yenileme: 3B `.glb` harita/karakter/silah modelleri, dokular, namlu ateşi, mermi izi (sonraki spec)
  - Silah seslerinin değiştirilmesi (sonraki spec)
  - Çömelme, düşme hasarı, tırmanma, `1,8 m` ve üstü siperlerin üstüne çıkma
  - Havada isabet cezası / mermi dağılımı (spread) sistemi
  - Duvar arkası ses sönümleme (audio occlusion)
  - B-6 (girdi sıra numarası ve sunucu onayıyla mutabakat)
- **Split:** proposed 0004 (zıplama + alçak kasalar + iniş sesi) and 0005 (sessiz yürüme + uzak adım sesleri); kept as one — Ertuss, ikisi aynı hareket ve ses altyapısına dokunuyor ve 9 kriter sınırın altında.

## Acceptance criteria
- [ ] AC-1 — **Zıplama tetikleyicisi:** Hayatta, `playing` ve yerde (zemin veya kasa üstü) olan oyuncu `Space`'e basınca zıplar; havadayken, ölüyken, `paused` ya da `match_end` durumunda `Space` zıplama başlatmaz `Space` basılı tutmak yalnızca bir zıplama başlatır (yeniden zıplamak için bırakıp basmak gerekir) ve tuş tekrarı (`event.repeat`) ek zıplama tetiklemez.
- [ ] AC-2 — **Yer çekimli dikey hareket:** Zıplamada dikey hız sabit yer çekimiyle değişir (yükselişte azalır, tepe sonrası düşüşte artar; sabit hızlı doğrusal hareket değildir); tepe yüksekliği yerden `1,0 m ± 0,05 m` olur ve oyuncu düz zeminde kalkış yüksekliğine geri iner.
- [ ] AC-3 — **Havada momentum ve çarpışma:** Kalkıştaki yatay hız havada korunur; havada girilen hareket tuşları yatay hızı yerdeki ivmenin yaklaşık `%15`'i kadar etkiler (aynı sürede yerde ulaşılacak hız değişiminin `%15 ± %3`'ü); havadayken duvar ve siperlerle yatay çarpışma uygulanır.
- [ ] AC-4 — **Alçak kasalar:** Haritada üstüne zıplanıp durulabilen alçak kasalar (`0,9–1,0 m`) bulunur; oyuncu kasanın üstünde durur ve yürür, kenardan yürüdüğünde yer çekimiyle düşer; `1,8 m` ve üstü siperlerin üstüne zıplanarak çıkılamaz. Yeni kasalar her iki takımın doğma noktasını ve mevcut doğma güvenliğini engellemez.
- [ ] AC-5 — **Sunucu yetkisi, görünürlük ve isabet:** Oyuncunun yüksekliği sunucu durumunda bulunur; diğer oyuncular zıplayan oyuncuyu yumuşakça yükselip alçalırken görür; havadaki veya kasa üstündeki oyuncuya atış gerçek yüksekliğinde isabet eder (eski yerdeki konumuna isabet etmez); yerel kamera zıplamaya sunucu paketini beklemeden tepki verir.
- [ ] AC-6 — **İniş sesi:** En az `0,3 m` düşüşten sonra zemine ya da kasa üstüne inişte iniş sesi bir kez çalar, daha kısa düşüşte çalmaz; diğer oyuncular bu sesi mesafeye göre kısılmış duyar; ses dosyası yüklenemezse oyun çökmeden sessiz devam eder.
- [ ] AC-7 — **Shift ile sessiz yürüme:** Yerde `Shift` basılı tutulurken yatay hız `3,25 m/s` olur ve adım sesi ne yerel oyuncuda ne diğer oyuncularda çalar; `Shift` bırakılınca hız `6,5 m/s`'ye ve adım sesleri normale döner.
- [ ] AC-8 — **Diğer oyuncuların adım sesleri:** Normal yürüyen diğer oyuncuların adım sesleri mesafeye göre kısılarak duyulur; dinleyen oyuncu ölüyken, `paused` veya `match_end` durumundayken adım ve iniş sesleri çalmaz; sessize alma, `0%` ses düzeyi, `?testMode=1` ve `prefers-reduced-motion` altında hiç ses üretilmez.
- [ ] AC-9 — **Kontrol listesi:** `paused` ekranında `Space` (Zıpla) ve `Shift` (Sessiz yürü) kontrollerini gösteren okunabilir bir metin bulunur; mevcut `paused` kontrolleri ve `Tab` odak sırası bozulmaz.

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
| Fix rounds | 2 (fix-1 testler, fix-2 yalnızca belge) |
| Review findings: real / noise / deferred | 4 / 4 / 1 (B-9) |
| Regressions introduced | 0 |
| Bugs escaped to production | 0 |
