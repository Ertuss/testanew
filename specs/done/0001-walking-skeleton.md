# Spec 0001 — walking-skeleton

- Status: Shipped
- Mode: lite
- Plan: `specs/plans/0001-plan.md`
- Self-critique: done

## Intent
Tarayıcı tabanlı çevrim içi 5v5 FPS oyununun ilk çalışır uçtan uca dilimini (yürüyen iskelet) kuruyoruz. Oyuncular tarayıcıdan takma adlarıyla yeni oda kurabilecek veya oda koduyla mevcut bir odaya katılabilecek, otomatik olarak Kırmızı (`AK-47`) ve Mavi (`M4`) takımlara eşit dağıtılacak, merkezi silah havuzunun geri tepme profili tanımlı olacak ve istemci GPU'sunda temel 3B arena sahnesi ile HUD görüntülenecektir. Bu ilk dilim aynı zamanda projenin çalışma/doğrulama sözleşmesini (`scripts/check`) aktifleştirir. Birinci şahıs hareket, ateş etme, isabet, hasar, yeniden doğma ve 30 skorlu maç döngüsü bu spesifikasyonun bilinçli olarak dışındadır ve bir sonraki spesifikasyonda eklenecektir.

## Requirements
- **Lobi akışı:** Oyuncu uygulamayı açtığında takma ad girerek yeni bir oda oluşturabilir veya 6 karakterlik oda koduyla mevcut bir odaya katılabilir.
- **Takma ad doğrulaması:** Takma ad zorunludur; baş/son boşluklar kırpıldıktan (`trim`) sonra `2–16` karakter aralığında olmalıdır. Tüm görünür UTF-8 harfler/rakamlar (Türkçe harfler dahil), boşluk ve `-_` karakterleri kabul edilir; kontrol karakterleri reddedilir. Aynı odada aynı takma adla birden fazla oyuncu bulunmasına izin verilir (her oyuncunun benzersiz sunucu oturum kimliği vardır). Geçersiz takma adla oda kurma veya odaya katılma reddedilir.
- **Oda kimliği ve yaşam döngüsü:** Yeni oluşturulan her odaya benzersiz, büyük harf ve rakamlardan oluşan (karışan `0`, `O`, `1`, `I` karakterleri hariç) 6 karakterlik bir kod verilir. Oda kodu girişi büyük/küçük harf duyarsız kabul edilir. Son oyuncu ayrıldığında oda otomatik kapatılır.
- **Oda kapasitesi ve eşit takım dağıtımı (BR-1, BR-2):** Bir oda en fazla 10 oyuncu (5 Kırmızı, 5 Mavi) alır; 11. katılım isteği `ROOM_FULL` hatasıyla reddedilir. Yeni katılan her oyuncu daha az oyuncusu olan takıma (eşitlikte `red` / Kırmızı) atanır. Bir oyuncu ayrıldığında kalan oyuncuların takımları değiştirilmez.
- **Merkezi silah havuzu ve geri tepme (BR-3):** Silah havuzu en az `AK-47` (`red`) ve `M4` (`blue`) tanımlarını (hasar, atış hızı, şarjör kapasitesi, deterministik geri tepme eğrisi ve toparlanma hızı) tek kaynaktan sunar. Her iki silahın geri tepme profili birbirinden ayırt edilebilir ve deterministiktir; ateş kesilince nişan açısı başlangıca toparlanır.
- **Arena görünümü ve HUD:** Odaya kabul edilen oyuncuya istemci GPU'su ile çizilen temel 3B arena sahnesi (zemin, sınır duvarları, takım doğma bölgeleri ve odadaki oyuncuların takım renkli temsilleri) ile oda kodu, kendi takımı, silahı, canı (`100`) ve canlı Kırmızı/Mavi oyuncu listesini gösteren HUD sunulur.
- **Oturum izolasyonu ve güvenlik:** Her bağlantı tahmin edilemez bir oturum kimliği alır ve yalnızca kendi katıldığı odanın durumunu görebilir. Kullanıcı kaynaklı metinler (takma ad, oda kodu) arayüzde düz metin olarak işlenir; HTML/betik çalıştırılamaz.

## User experience
- **Flow:**
  1. Oyuncu uygulamayı açar → Lobi ekranı (`empty`).
  2. Takma ad girer ve "Oda Kur" seçer (veya oda kodu girip "Odaya Katıl" seçer) → İstemci bağlanıyor/işleniyor durumunu gösterir (`loading`).
  3. Geçersiz giriş, dolu oda, bulunamayan oda veya bağlantı kopması halinde lobi ekranı anlaşılır Türkçe hata mesajı gösterir (`error`) ve formu yeniden kullanılabilir bırakır.
  4. Başarılı girişte oyuncu 3B arena + HUD ekranına geçer (`success`): üstte oda kodu, kendi takımı/silahı/canı (`100`) ve Kırmızı/Mavi oyuncu listeleri görünür; "Odadan Ayrıl" ile lobiye dönebilir.
  5. Aktif oturumda sunucu bağlantısı koparsa HUD üzerinde bağlantı koptu uyarısı ve lobiye dönme / tekrar deneme eylemi gösterilir (`disconnected`).
- **States:**
  - Lobi: `empty`, `loading`, `error`
  - Arena / HUD: `success` (aktif oda), `disconnected` (bağlantı kaybı hatası)
- **Design reference:** none — the flow above is the design.
- **Accessibility:** Tüm lobi girdileri görünür `<label>` etiketine sahiptir; form ve "Odadan Ayrıl" düğmesi yalnızca klavyeyle (`Tab` / `Enter`) kullanılabilir; hata mesajları `role="alert"` ile duyurulur ve metin-arka plan kontrastı okunabilir (en az WCAG AA) tutulur.

## Constraints & out of scope
- **Sensitive area:** None (`docs/domain.md`).
- **Walking skeleton rolü:** Bu spec proje araç zincirini ve `scripts/check.conf` doğrulama adımlarını aktifleştirir; PLAN kapısında `doctor` profil kararı (R-13), BUILD aşamasında her iki profilde `./scripts/residue` ve test sayısı kontrolü tamamlanır.
- **Determinizm:** İstemci `?testMode=1` ile animasyon/geçişleri kapalı ve sabit sahne/durumla açılır; simülasyon ve geri tepme enjekte edilebilir saat ile deterministiktir.
- **OUT OF SCOPE:**
  - Birinci şahıs hareket (WASD / Pointer Lock), nişan alma, ateş etme, raycast isabet, hasar, ölüm, 3 sn yeniden doğma ve 30 skorlu maç döngüsü (sonraki spec)
  - Raunt sistemi, çoklu harita, ses efektleri, kullanıcı hesabı, VDS'e SSH deploy (ayrı aşama)

## Acceptance criteria
- [x] AC-1 — **Lobi boş durum ve erişilebilirlik:** Uygulama ilk açıldığında lobi ekranı boş takma ad alanı, "Oda Kur", oda kodu alanı ve "Odaya Katıl" kontrolleriyle açılır; tüm girdiler `<label>` ile bağlıdır ve klavyeyle (`Tab`/`Enter`) kullanılabilir.
- [x] AC-2 — **Geçersiz takma ad reddi:** Takma ad boş, yalnızca boşluk, 2 karakterden kısa veya 16 karakterden uzunsa (veya kontrol karakteri içeriyorsa) oda kurma/katılma reddedilir; lobi `error` durumunda `role="alert"` ile Türkçe hata mesajı gösterir ve oyuncu arenaya geçmez.
- [x] AC-3 — **Oda kurma, yükleniyor durumu ve arena/HUD açılışı:** Geçerli takma adla "Oda Kur" seçildiğinde istemci `loading` durumunu gösterir; ardından benzersiz 6 karakterlik (`0/O/1/I` hariç) oda kodu üretilir, oyuncu Kırmızı (`red`) takıma `AK-47` ve `100` canla atanır, 3B arena sahnesi ve HUD (`success` durumu: oda kodu, takım, silah, can, takım listeleri) görünür.
- [x] AC-4 — **Odaya katılma ve eşit takım dağıtımı (BR-2):** Mevcut bir odaya büyük/küçük harf duyarsız kodla ardışık oyuncular katıldığında her oyuncu daha az oyuncusu olan takıma (eşitlikte Kırmızı) atanır, `|Kırmızı - Mavi| <= 1` korunur ve tüm odadaki oyuncuların HUD takım listeleri güncel kalır.
- [x] AC-5 — **Oda kapasite sınırı (BR-1):** Odada 10 oyuncu (5v5) varken 11. katılım isteği `ROOM_FULL` hatasıyla reddedilir, lobide Türkçe hata mesajı gösterilir ve mevcut 10 oyuncunun oda durumu değişmez.
- [x] AC-6 — **Bulunamayan oda ve bağlantı kopması:** Var olmayan/geçersiz biçimli oda kodu `ROOM_NOT_FOUND` hatasıyla lobide `error` durumu gösterir; sunucu bağlantısı kurulamadığında veya oyun içi koptuğunda istemci `disconnected`/`error` durumunu gösterir ve lobiye dönüp yeniden denemeye izin verir.
- [x] AC-7 — **Silah havuzu ve deterministik geri tepme (BR-3):** Merkezi silah havuzu `AK-47` (`red`) ve `M4` (`blue`) tanımlarını sağlar; her iki silahın ardışık atışlarda ürettiği geri tepme açıları birbirinden farklı, sabit girdide tamamen deterministik ve ateş kesildikten sonra başlangıç açısına toparlanır.
- [x] AC-8 — **Oturum izolasyonu ve XSS koruması:** Bir oturum yalnızca katıldığı odanın durumunu alır ve başka bir odanın bilgisine erişemez/müdahale edemez; takma adda HTML/betik içeren metinler (`<img src=x onerror=…>`, `<script>…`) HUD'da düz metin olarak görünür, çalıştırılmaz.
- [x] AC-9 — **Odadan ayrılma ve boş oda temizliği:** Bir oyuncu "Odadan Ayrıl" dediğinde veya bağlantısı koptuğunda odadaki diğer oyuncuların listesinden kaldırılır, kalan oyuncuların takımları değiştirilmez ve son oyuncu ayrıldığında oda otomatik silinir (aynı koda yeni katılım `ROOM_NOT_FOUND` döner).

## Verification evidence
- `CHECK GREEN (full, 5 steps, 11 s) @8b4fb39` (`./scripts/check` — 30 unit + 6 integration = 36 test; `git diff --name-only 8b4fb39 HEAD -- . ':!specs/'` boş)
- `RESIDUE CLEAN (full, 2 runs) @cb1fb09` · `RESIDUE CLEAN (fast, 2 runs) @cb1fb09`
- UI ekran görüntüleri: `S-1..S-5 agent-captured, judged by Ertuss at SHIP, 2026-12-12`
- Kasıtlı kırma doğrulaması (dış geçici kopyada 4/4 RED): `AC-2` (min takma ad), `AC-5` (11. oyuncu kapasitesi), `AC-8` (oda yayın izolasyonu ve `innerHTML` XSS)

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
| Review findings: real / noise / deferred | 5 / 0 / 1 (B-1) |
| Regressions introduced | 0 |
| Bugs escaped to production | 0 |
