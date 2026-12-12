# Görsel asset lisansları (spec 0005)

Bu klasördeki modeller, dokular ve HDRI dosyalarının **hepsi CC0 1.0 Universal** (kamu malı)
lisanslıdır: https://creativecommons.org/publicdomain/zero/1.0/ — atıf zorunlu değildir; kaynakları
izlenebilirlik için listelenir. Ses dosyaları için `audio/LICENSE.txt` dosyasına bakın.

Her girdide: dosya · kaynak URL · yazar · lisans · dönüştürme notu.

## Modeller (`models/`)

- **models/swat.glb**
  - Kaynak URL: https://poly.pizza/m/Btfn3G5Xv4 (Ultimate Animated Character Pack — SWAT)
  - Yazar: Quaternius
  - Lisans: CC0 1.0
  - Dönüştürme: yok; indirilen GLB olduğu gibi kullanılır (24 animasyon klibi).
- **models/ak47-soviet.glb**
  - Kaynak URL: https://opengameart.org/content/soviet-assault-rifle-3d
  - Yazar: GGBotNet
  - Lisans: CC0 1.0
  - Dönüştürme: FBX, repo dışında Three.js `GLTFExporter` ile GLB'ye çevrildi. Boy 0,88 m'ye ölçeklendi,
    namlu -Z yönüne çevrildi. Yüzler uzunluk boyunca bölgeye göre ahşap (dipçik, el kundağı) ve metal
    olarak iki malzemeye ayrıldı; kutu izdüşümlü UV üretildi. Ahşap: Poly Haven `brown_planks_05`
    (Rob Tuytel, CC0, https://polyhaven.com/a/brown_planks_05) 512 px gömülü; metal: Poly Haven
    `metal_plate` (Rob Tuytel, CC0, https://polyhaven.com/a/metal_plate) pürüzlülük haritası 256 px gömülü.
- **models/m4a1-nisu.glb**
  - Kaynak URL: https://opengameart.org/content/m4a1-assault-rifle
  - Yazar: nisu
  - Lisans: CC0 1.0
  - Dönüştürme: FBX + PBR PNG haritaları, repo dışında `GLTFExporter` ile GLB'ye çevrildi; boy 0,84 m,
    namlu -Z; renk / normal / metallik / pürüzlülük haritaları 1024 px JPEG olarak gömülü.

## Dokular (`textures/`, Poly Haven 2K JPG)

- **textures/gravel_concrete_03_diff_2k.jpg**, **textures/gravel_concrete_03_nor_gl_2k.jpg**, **textures/gravel_concrete_03_arm_2k.jpg**
  - Kaynak URL: https://polyhaven.com/a/gravel_concrete_03
  - Yazar: Charlotte Baglioni
  - Lisans: CC0 1.0
- **textures/concrete_block_wall_diff_2k.jpg**, **textures/concrete_block_wall_nor_gl_2k.jpg**, **textures/concrete_block_wall_arm_2k.jpg**
  - Kaynak URL: https://polyhaven.com/a/concrete_block_wall
  - Yazar: Charlotte Baglioni
  - Lisans: CC0 1.0
- **textures/container_side_diff_2k.jpg**, **textures/container_side_nor_gl_2k.jpg**, **textures/container_side_arm_2k.jpg**
  - Kaynak URL: https://polyhaven.com/a/container_side
  - Yazar: Dimitrios Savva
  - Lisans: CC0 1.0
- **textures/wood_planks_grey_diff_2k.jpg**, **textures/wood_planks_grey_nor_gl_2k.jpg**, **textures/wood_planks_grey_arm_2k.jpg**
  - Kaynak URL: https://polyhaven.com/a/wood_planks_grey
  - Yazar: Rob Tuytel
  - Lisans: CC0 1.0
- **textures/metal_plate_diff_2k.jpg**, **textures/metal_plate_nor_gl_2k.jpg**, **textures/metal_plate_arm_2k.jpg**
  - Kaynak URL: https://polyhaven.com/a/metal_plate
  - Yazar: Rob Tuytel
  - Lisans: CC0 1.0

## Gökyüzü (`hdri/`)

- **hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr**
  - Kaynak URL: https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky
  - Yazar: Greg Zaal, Jarod Guest
  - Lisans: CC0 1.0
