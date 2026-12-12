# Spec 0005 — real-assets-visual-overhaul

- Status: In progress
- Mode: lite
- Plan: `specs/plans/0005-plan.md`
- Self-critique: done

## Intent
Oyun şu an kutu ve kapsüllerden oluşan düz renkli bir prototip gibi görünüyor; Ertuss onu gerçek bir FPS gibi görünür ve duyulur hale getirmek istiyor. Yarı gerçekçi PBR çizgisinde, yalnızca açık lisanslı (CC0) hazır asset'lerle oyuncu karakterleri, birinci şahıs silahları, harita yüzeyleri, gökyüzü/ışık ve iki tüfeğin atış sesi yenilenir. Asset'ler bir önizleme galerisinde karşılaştırılıp Ertuss tarafından seçildi (2026-12-12): karakter Quaternius **SWAT**, AK-47 GGBotNet **Soviet Assault Rifle 3D** (dokusuz; PBR metal + ahşap ile kaplanır), M4 nisu **M4A1**, harita teması **D — Askerî üs / konteyner sahası**, gökyüzü **parçalı bulutlu gündüz** (`kloofendal_48d_partly_cloudy_puresky`), AK sesi serøutōnin **855841 / 855842 / 855843** (aynı kaydın üç varyantı), M4 sesi serøutōnin **881733**. Başarı: iki laptopta oynanan maç gerçek bir oyun gibi görünür, takımlar ve silahlar ilk bakışta ayırt edilir, silah sesleri gerçek kayıt gibi duyulur; oynanış (hareket, çarpışma, isabet) ve 120 FPS akıcılığı değişmez. Bilinçli olarak yapılmayanlar: yeni harita yerleşimi, birinci şahıs eller/kollar ve şarjör animasyonu, üçüncü şahıs karakterin elinde silah, namlu ateşi/mermi izi/vuruş efektleri ve oyun içi asset seçim ekranı.

## Requirements
- **Oyuncu karakterleri:** Diğer oyuncular kutu/kapsül yerine seçilen SWAT karakter modeliyle görünür; boyu oyuncunun mevcut boyuna (yaklaşık `1,8 m`) uyar ve oyuncunun baktığı yöne döner. Kırmızı ve Mavi takım oyuncuları ilk bakışta renk tonuyla ayırt edilir.
- **Karakter animasyonları:** Diğer oyuncunun modeli duruma göre canlandırılır: dururken bekleme (idle), normal hızda hareket ederken koşma, sessiz yürürken (`Shift`) yürüme, öldüğünde ölüm animasyonu bir kez oynar ve son pozda kalır. Animasyon geçişleri ani sıçrama yerine kısa bir yumuşak geçişle olur. Havadayken (zıplama) karakter o anki hareket animasyonunu sürdürür.
- **Birinci şahıs silahları:** Yerel oyuncu Kırmızı takımdayken ekranda seçilen AK-47 modelini, Mavi takımdayken seçilen M4 modelini görür. Dokusuz AK-47 modeli gerçekçi PBR metal (namlu, gövde, şarjör) ve ahşap (dipçik, el kundağı) yüzeylerle kaplanır. Mevcut geri tepme hareketi, gizlenme kuralları (ölü / `paused` / `match_end`) ve silah görünürlüğü korunur.
- **Harita yüzeyleri:** Zemin, çevre duvarları, uzun siperler ve alçak kasalar tema D'nin PBR yüzeyleriyle kaplanır (çakıllı beton zemin, beton blok duvar, konteyner görünümlü siperler, ahşap ve metal kasalar). Harita yerleşimi, boyutlar ve çarpışma tamamen aynı kalır; dokular uzaktan bakıldığında belirgin tekrar deseni veya gerilme göstermez.
- **Gökyüzü ve ışık:** Arka planda seçilen gerçek gökyüzü görünür ve sahne aydınlatması bu gökyüzünden gelir (metal ve ıslak yüzeylerde gökyüzü yansıması). Güneş yönüyle uyumlu, karakterlerin, siperlerin ve kasaların yere düşen gölgeleri görünür.
- **Silah sesleri:** AK-47 atışında seçilen serøutōnin 855841, 855842 ve 855843 varyantlarından biri rastgele çalar; M4 atışı serøutōnin 881733 kaydıyla çalar; ikisi de freesound'un orijinal (önizleme olmayan) dosyalarından, tek atış uzunluğunda kırpılıp normalize edilerek alınır. Mevcut ses kuralları aynen geçerlidir: yerel atış tam düzeyde, diğer oyuncuların atışı mesafeye göre kısık; ses düzeyi, sessize alma (`M`), `?testMode=1` ve `prefers-reduced-motion`.
- **Yükleme ekranı:** Oyuna girerken gerekli asset'ler yüklenene kadar ilerleme yüzdesini gösteren bir yükleme ekranı görünür; yükleme bitince oyun normal akışıyla (`paused` ekranı) devam eder. Bir kez yüklenen asset'ler aynı oturumda tekrar indirilmez.
- **Yükleme hatası:** Gerekli bir asset yüklenemezse (dosya yok, ağ hatası, bozuk dosya) oyuncu oyuna girmez; hangi asset'in yüklenemediğini söyleyen anlaşılır bir hata mesajı ve "Yeniden dene" düğmesi gösterilir. Yeniden deneme başarılı olursa oyun normal akışla devam eder.
- **Lisans ve boyut:** Oyuna giren her asset CC0 lisanslıdır ve kaynağı, yazarı ve lisansıyla belgelenir. Oyunun indirdiği asset'lerin toplam boyutu `80 MB`'ı geçmez.

## User experience
- **Flow:**
  1. Oyuncu odaya girer (mevcut lobi akışı değişmez) → yükleme ekranında ilerleme yüzdesini görür.
  2. Yükleme biter → `paused` ekranı (mevcut kontroller) → "Oyuna Başlamak İçin Tıkla".
  3. `playing`: gerçek gökyüzü altında, doku kaplı zemin/duvar/siper/kasalar arasında, takım rengindeki animasyonlu SWAT karakterlerini ve elinde kendi takımının silah modelini görür; ateş edince yeni silah sesini duyar.
  4. Rakip ölünce ölüm animasyonunu görür; maç sonu ve yeniden doğma mevcut akışla devam eder.
  5. Yükleme başarısız olursa hata ekranı → "Yeniden dene" → başarılıysa adım 2.
- **States:**
  - Yükleme: `loading` (ilerleme yüzdesi), `load_error` (yüklenemeyen asset adı + "Yeniden dene").
  - Arena / Oyun: `paused`, `playing`, `eliminated`, `match_end`, `disconnected` — mevcut davranışlarını korur, yalnızca görünüm ve silah sesleri değişir.
- **Design reference:** none — the flow above is the design. Asset seçimi: önizleme galerisi (yerel, repo dışında), seçimler Intent'te listelendi; galeri ekran görüntüleri SHIP galerisinde karşılaştırma için kullanılır.
- **Accessibility:** Yükleme ve hata ekranı okunabilir metin içerir; "Yeniden dene" düğmesi klavyeyle (`Tab` + `Enter`) kullanılabilir ve yükleme ilerlemesi ekran okuyucuya duyurulur. Takım ayrımı yalnızca renge dayanmaz: mevcut HUD takım bilgisi korunur.

## Constraints & out of scope
- **Sensitive area:** None (`docs/domain.md`).
- **Telif ve varlık hijyeni:** Yalnızca CC0 asset'ler; her biri `apps/client/public/assets/` altında kaynak URL, yazar ve lisansla belgelenir (mevcut `LICENSE.txt` düzeni). İndirilen ham dosyalar repo dışında tutulur; repoya yalnızca oyunun kullandığı, optimize edilmiş dosyalar girer. Ses kayıtları freesound'un orijinal dosyalarından alınır (Ertuss indirir: `C:\Users\ertuss\Downloads\silah_sesleri`); düşük kaliteli önizleme MP3'leri kullanılmaz. Kullanılmayan aday asset'ler (diğer karakterler, silahlar, temalar, freesound dışı ses adayları, `m4-triple-shot.mp3`) repoya girmez.
- **Boyut bütçesi:** Oyunun indirdiği asset toplamı `≤ 80 MB` (tahmini: tema D 2K dokular ~36 MB, gökyüzü 2K ~5,5 MB, modeller ~5 MB, sesler ~1 MB ≈ 48 MB).
- **Performans:** 0003'ün `120 FPS` kare sınırı ve aynı test makinelerindeki akıcılık korunur; yeni görünüm kare hızını görünür biçimde düşürmemelidir (ölçüt AC-10).
- **Oynanış değişmez:** Hareket, çarpışma kutuları, isabet hacimleri, ağ protokolü ve sunucu bu spec'te değişmez; görünüm modelleri yalnızca istemcide çizim içindir.
- **Determinizm ve test:** `?testMode=1` ve birim testleri gerçek asset indirmeden çalışabilmelidir; animasyon durum seçimi (idle / koşma / yürüme / ölüm) saf fonksiyon olarak test edilir.
- **OUT OF SCOPE:**
  - Yeni harita yerleşimi veya yeni harita
  - Birinci şahıs eller/kollar, şarjör değiştirme ve silah çekme animasyonları
  - Üçüncü şahıs karakterin elinde silah modeli, nişan alma/ateş etme pozları
  - Namlu ateşi, mermi izi, vuruş/kan/duvar izi efektleri
  - Oyun içi asset/tema seçim ekranı, grafik kalite ayarları
  - Uzak oyuncu için ayrı "uzak mesafe" silah sesi kaydı, yeniden doldurma/boş tetik seslerinin değişimi
  - Ses tıkanması (occlusion), B-6, B-8, B-9
- **Split:** proposed 0005 (görsel yenileme) and 0006 (silah sesleri); kept as one — Ertuss, silah sesi değişimi birkaç dosya ve lisans kaydından ibaret, aynı yükleme ekranı ve asset hijyeni kurallarını paylaşıyor.

## Acceptance criteria
- [ ] AC-1 — **Karakter modeli ve takım ayrımı:** Diğer oyuncular SWAT modeliyle, yaklaşık `1,8 m` boyunda ve baktıkları yöne dönük çizilir; Kırmızı ve Mavi takım modellerinin ana rengi belirgin biçimde farklıdır; yerel oyuncunun kendi modeli birinci şahıs görünümünü kapatmaz.
- [ ] AC-2 — **Karakter animasyonları:** Diğer oyuncunun modeli dururken idle, normal hızda hareket ederken koşma, sessiz yürürken yürüme animasyonu oynatır; öldüğünde ölüm animasyonu bir kez oynar ve son pozda kalır; yeniden doğunca idle'a döner; durum değişimleri yumuşak geçişle olur.
- [ ] AC-3 — **Birinci şahıs silahları:** Kırmızı takımdaki yerel oyuncu PBR metal + ahşap kaplı Soviet AK-47 modelini, Mavi takımdaki nisu M4A1 modelini görür; mevcut geri tepme hareketi çalışır; silah ölüyken, `paused` ve `match_end` durumunda gizlenir.
- [ ] AC-4 — **Harita yüzeyleri:** Zemin, çevre duvarları, siperler ve kasalar tema D'nin PBR yüzeyleriyle kaplıdır; tüm engellerin konumu, boyutu ve çarpışması 0004'tekiyle aynıdır; doku ölçeği yüzey boyutuna göre ayarlanır (gerilme yok).
- [ ] AC-5 — **Gökyüzü ve ışık:** Arka planda seçilen gökyüzü görünür, sahne bu gökyüzünden aydınlatılır ve karakterler, siperler ve kasalar zemine gölge düşürür.
- [ ] AC-6 — **Silah sesleri:** AK-47 atışında serøutōnin 855841 / 855842 / 855843 varyantlarından rastgele biri (art arda atışlarda birden fazla varyant duyulur), M4 atışında serøutōnin 881733'ten kırpılmış tek atış sesi çalar; diğer oyuncuların atışı mesafeye göre kısılır; sessize alma, `0%` ses düzeyi, `?testMode=1` ve `prefers-reduced-motion` altında ses çıkmaz.
- [ ] AC-7 — **Yükleme ekranı:** Odaya girişte asset'ler yüklenirken ilerleme yüzdesi `0`'dan `100`'e artarak gösterilir ve ekran okuyucuya duyurulur; yükleme bitince `paused` ekranı açılır; aynı oturumda odadan çıkıp yeniden girince asset'ler tekrar indirilmez.
- [ ] AC-8 — **Yükleme hatası:** Gerekli bir asset yüklenemediğinde oyuna girilmez; yüklenemeyen asset'in adını içeren hata mesajı ve klavyeyle kullanılabilen "Yeniden dene" düğmesi gösterilir; yeniden deneme başarılı olursa `paused` ekranı açılır.
- [ ] AC-9 — **Lisans ve boyut:** Oyuna giren her asset dosyası lisans belgesinde kaynak URL, yazar ve CC0 lisansıyla listelenir; kullanılmayan aday dosyası repoda yoktur; oyunun indirdiği asset'lerin toplamı `≤ 80 MB`'dır.
- [ ] AC-10 — **Performans ve oynanış korunur:** 120 FPS kare sınırı korunur; 5v5 dolu bir sahnede (10 animasyonlu karakter) geliştirme makinesinde (Ertuss'un bu PC'si), 10 uzak oyuncuyu simüle eden tekrarlanabilir bir ölçüm sahnesinde 10 saniyelik ortalama kare hızı `≥ 100 FPS` ölçülür; hareket, çarpışma, isabet ve ağ davranışına ait mevcut testler değişmeden geçer.

## Definition of Done
- [ ] Every acceptance criterion mapped to proof (test or reproducible observation)
- [ ] `scripts/check` green
- [ ] Independent review done; real findings fixed, noise rejected with written rationale, deferred ones in `specs/backlog.md`
- [ ] Docs / ADRs updated if behavior or architecture changed
- [ ] Spec moved to `specs/done/` (it becomes immutable there)

## Scorecard (fill at ship — honest numbers make the process improvable)
| Metric | Value |
|---|---|
| Spec revisions | |
| Fix rounds | |
| Review findings: real / noise / deferred | |
| Regressions introduced | |
| Bugs escaped to production | |
