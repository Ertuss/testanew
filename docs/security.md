# Security

## Secrets
- Secrets never enter the repo, specs, prompts, or chat. `.env` is gitignored; provide `.env.example`.
- Agents never print secret values, even when debugging.

## Input & output
- **Sınır doğrulaması:** İstemciden gelen tüm WebSocket mesajları sunucu sınırında şema, tip ve boyut (≤ 4 KB / mesaj) kontrolünden geçer; bozuk veya bilinmeyen mesajlar reddedilir.
- **Sunucu otoritesi (Anti-cheat temeli):** İstemci asla can, hasar, skor veya takım kararı göndermez; yalnızca hareket/nişan/ateş girdisi iletir. Hareket hızı, atış aralığı, isabet (raycast), hasar ve skor yalnızca `apps/server` tarafından hesaplanır.
- **XSS koruması:** Takma adlar `2–16` karakter ve izinli karakter kümesiyle sınırlıdır; oda kodları `6` alfasayısal karakterdir. Tarayıcı HUD ve skor tablosunda kullanıcı kaynaklı metinler asla `innerHTML` ile yazılmaz — yalnızca `textContent` kullanılır.
- **VDS kaynak koruması:** IP başına eşzamanlı bağlantı, oda açma ve mesaj hız sınırı (rate limit) uygulanır; boş kalan veya terk edilen odalar zaman aşımıyla temizlenir.
- **Bilgi sızıntısı yasağı:** Hata mesajlarında stack trace, dosya yolu, dahili sunucu ayrıntısı veya diğer oyuncuların IP adresleri asla istemciye gönderilmez.

## AuthN / AuthZ
- MVP'de kullanıcı hesabı yoktur; sunucu her WebSocket bağlantısına tahmin edilemez oturum kimliği (`crypto.randomUUID()`) atar.
- **Varsayılan red (Default-deny):** Bir oturum yalnızca katıldığı odada kendi oyuncusu adına aksiyon gönderebilir; başka odanın verisine erişemez veya başka oyuncu adına komut iletemez.
- Üretim ortamında (VDS) tarayıcı trafiği yalnızca HTTPS / `wss://` (TLS, ör. Caddy/Nginx arkasında) üzerinden kabul edilir ve WebSocket `Origin` başlığı izinli köklerle doğrulanır.

## Dependencies
- Yeni üçüncü parti bağımlılık eklemek **insan onayı** gerektirir (plan aşamasında gerekçesiyle önerilir).
- Yalnızca aktif bakımlı, izinli açık kaynak lisanslı (MIT, Apache-2.0, BSD, ISC) ve yüksek/kritik bilinen açığı (CVE) olmayan paketler kabul edilir.
- `package-lock.json` depoda kilitli tutulur; bağımlılık değişikliklerinde `npm audit --audit-level=high` kontrol edilir.

## Review lens
Security is a mandatory dimension of every independent review (see `prompts/review.md`), not a
separate afterthought phase.
