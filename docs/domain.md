# Domain

## Ubiquitous language

| Term | Meaning | Notes / not to be confused with |
|---|---|---|
| **Oda (Room)** | Kendine özgü 6 karakterlik oda koduna sahip tek bir çevrim içi oyun oturumu | Tüm sunucu (server) ile karıştırılmamalı; tek sunucuda birden çok oda yaşayabilir |
| **Oyuncu (Player)** | Takma adla bir odaya katılmış, tek bir takıma atanmış aktif oturum sahibi | Kalıcı kullanıcı hesabı değildir (MVP'de hesap yok) |
| **Takım (Team)** | `red` (Kırmızı) veya `blue` (Mavi) — oyuncunun tarafı, doğma bölgesi ve MVP başlangıç silahını belirler | |
| **Silah Havuzu (Weapon Pool)** | Tüm silah tanımlarının (hasar, atış hızı, şarjör kapasitesi, yeniden doldurma süresi, geri tepme profili) tutulduğu tek veri kaynağı | Silah başına dağınık sabitlerle karıştırılmamalı; MVP'de `AK-47` ve `M4` içerir |
| **Geri Tepme (Recoil)** | Ardışık atışlarda nişangâh/kamera açısının silaha özgü belirlenimci sapma eğrisi ve ateş kesilince toparlanması | Rastgele mermi dağılımından (spread) ayrıdır; her silahın kendi geri tepme eğrisi vardır |
| **İsabet (Hit)** | Bir atış ışınının (raycast) harita engellerinden önce rakip oyuncunun vuruş kutusuna (hitbox) temas etmesi | Yalnızca sunucu doğrulamasıyla geçerlidir |
| **Yeniden Doğma (Respawn)** | Canı `0`'a inen oyuncunun kısa bekleme sonrası kendi takımının doğma noktasında tam can ve dolu şarjörle oyuna dönmesi | |
| **Maç (Match)** | Bir odada ilk 30 takım skoruna ulaşılıncaya kadar süren takım ölüm maçı (TDM) turu | Raunt sistemi MVP dışındadır; maç bitince aynı oda yeni maça sıfırlanır |

## Business rules
- **BR-1 (Oda kapasitesi):** Bir odada aynı anda en fazla **10 oyuncu (5v5)** bulunabilir; 11. katılım isteği `ROOM_FULL` hatasıyla reddedilir.
- **BR-2 (Eşit takım dağıtımı):** Odaya yeni katılan her oyuncu otomatik olarak o an daha az oyuncusu olan takıma atanır; sayılar eşitse `red` (Kırmızı) takımına atanır. Oyuncu ayrıldığında mevcut oyuncular zorla yer değiştirmez; yeni girenler eksik takımı dengeler.
- **BR-3 (Silah havuzu ve takıma özgü silah/geri tepme):** Silahlar merkezi **Silah Havuzu**ndan tanımlanır. MVP'de `red` (Kırmızı) takım `AK-47`, `blue` (Mavi) takım `M4` ile doğar; her iki silahın da kendine özgü hasar, atış hızı ve geri tepme (recoil) profili vardır.
- **BR-4 (Dost ateşi kapalı):** Bir oyuncu kendi takım arkadaşlarına hasar veremez; dost oyuncuya temas eden atış can eksiltmez ve skor yazmaz.
- **BR-5 (Can, ölüm ve yeniden doğma):** Her oyuncu `100` canla başlar. Can `<= 0` olduğunda oyuncu ölür, vuran oyuncunun ve takımının skoru `+1` artar; ölen oyuncu **3 saniye (3000 ms)** sonra kendi takımının doğma noktasında `100` can ve dolu şarjörle yeniden doğar.
- **BR-6 (Maç bitişi ve yeni maç):** İlk **30 takım skoruna** ulaşan takım maçı kazanır; **5 saniyelik (5000 ms)** skor ekranı ardından aynı odadaki oyuncularla yeni maç sıfırdan başlar.

## Key domain invariants
- Bir oyuncu aynı anda en fazla **bir odada** ve **tek bir takımda** bulunabilir.
- Can değeri her zaman `[0, 100]` aralığındadır; ölü durumdaki oyuncu ateş edemez, hareketle puan alamaz ve tekrar hasar alamaz.
- Silah ve geri tepme parametreleri tek bir **Silah Havuzu** kaynağından (`packages/shared`) okunur; istemci ile sunucu arasında farklı silah tanımı bulunamaz.
- Yeni oyuncu girişinde takım sayısı farkı asla 1'i aşmaz.

## Sensitive areas
None. *(MVP'de kullanıcı hesabı, şifre, ödeme veya kalıcı kişisel veri yoktur. İleride hesap, ödeme veya kişisel veri eklenirse bu bölüm güncellenir.)*
