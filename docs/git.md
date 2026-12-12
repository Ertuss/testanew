# Git

## Branching
- **Varsayılan dal (`main`):** Tek kişilik proje olduğu için bilinçli olarak **doğrudan `main` dalına commit ve push** izni verilmiştir. İstenirse izole işler için aşağıdaki dal adları yine kullanılabilir:
  - `feature/<spec-no>-<short-name>`, `refactor/<spec-no>-<short-name>`, `fix/<report-id>-<short-name>`, `incident/<date>-<short-name>`, `trivial/<short-name>`.
- **Bootstrap:** `chore/bootstrap` — bootstrap çıktısı bu dala commit edilir ve onay sonrası `main` ile birleştirilir.
- Doğrudan `main` üzerinde çalışırken bağımsız inceleme (REVIEW) diff kapsamı, ilgili spec'in başlangıç commit'i ile `HEAD` arasındaki aralıktır (`<start-sha>..HEAD`).

## Commits
- Conventional Commits, plan referansıyla birlikte: `feat(weapons): add ak47 recoil [plan 0001/3]`.
  İnceleme düzeltmeleri adım yerine düzeltme turunu yazar:
  `fix(weapons): clamp recoil recovery [plan 0001/fix-1]` — inceleyici turları buradan sayar (3. tur sonrası R-06).
- Ajan commit'leri aynı standarda uyar: ajan mesajı yazar, onaylanan plan kendi `[plan NNNN/n]` ve `[plan NNNN/fix-k]` commit'lerini, ship onayı ise ship commit'ini kapsar.
- Yalnızca `./scripts/check` komutunun kendi çıkış kodu bir commit veya push'u onaylar. Çıktıyı asla başka komuta pipe ederek kapı yapmayın (`./scripts/check | grep … && git commit` yasaktır); çıktıyı ayrı kaydedip yalnızca `check` çıkış koduna bağlayın.
- Yalnızca hedeflenen dosya yollarını commit edin: `git commit -- <paths>`, asla `git add -A`, `git add .` veya `commit -a` kullanmayın.

## Spec and ADR numbers
- Yeni spec veya ADR numarası `./scripts/number spec|adr` ile alınır; uzak depoda `spec/NNNN` veya `adr/NNNN` etiketi olarak ayrılır.
- Bu etiketler rezervasyondur: asla silinmez, taşınmaz ve `--tags` ile topluca gönderilmez. `.github/workflows/check.yml` zaten `spec/**` ve `adr/**` etiketlerini yok sayar.
- Çevrimdışı durumda `--offline` yerel numara üretir.

## Forbidden
- Paylaşılan dallarda (ve `main` üzerinde) force-push ve tarihçe yeniden yazma (`rebase`, `reset --hard` sonrası push) yasaktır. Geri alma her zaman `git revert` ile yapılır (bkz. R-11).
- `./scripts/check` kırmızı iken push yapmak yasaktır.

## Trivial changes
- Policy: **(2) Direct commit allowed (no spec)** — yalnızca `workflows/change-request.md` triyajına göre TRIVIAL sayılan (kabul kriteri değiştirmeyen, ortak koda dokunmayan) yazım/etiket değişiklikleri için doğrudan `main` veya `trivial/<short-name>` üzerine tek dar commit yapılabilir.
- Her zaman zorunlu: tek dar commit ve `./scripts/check` yeşil. İkinci bir dosya veya yeni test gerekiyorsa yeniden triyaj yapılır.

## Pull requests
- Tek kişilik çalışma akışında PR ve bulut CI zorunlu değildir; tam yeşil kanıtı yerel `./scripts/check` çalıştırmasından gelir (`docs/testing.md` kural 6). PR açıldığında PR şablonu kontrol listesi doldurulur, `./scripts/check` yeşil olur ve squash-merge tercih edilir.
- Ekibe ikinci bir kişi katıldığında `main` doğrudan push kapatılarak dal + PR + (1) trivial politikasına dönülür.
