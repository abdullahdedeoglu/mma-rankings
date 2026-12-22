# MMA Rankings

Şeffaf, yeniden üretilebilir ve tarihsel olarak sorgulanabilir MMA derecelendirmeleri.
Her aylık liste yalnızca o ayın sonuna kadar yapılmış maçlarla hesaplanır.

## Çalıştırma

```bash
uv sync
uv run mmarank build            # en son Fight Canon sürümünü indirir, build/site üretir
uv run mmarank build --tag db-2026-11-04-1837   # belirli bir sürüm
uv run mmarank backtest         # eski Glicko modelinin tahmin raporu (yeni modelinki sitede ve meta.json içinde)
uv run mmarank tune             # eski Glicko modelinin parametre taraması (yalnızca <=2015 verisiyle)
uv run pytest
python3 -m http.server 8765 --directory build/site
```

## Veri akışı

1. **Kaynak:** [Fight Canon](https://github.com/jadevit/fight-canon-db) SQLite sürümü (`data/raw/<tag>/`, git'e girmez).
   Kullanılan her ayın ilk sürümü bu deponun Releases bölümüne arşivlenir.
2. **Temizlik** (`data.py`): yalnızca profesyonel maçlar; NC, DQ, iptal edilen ve sonucu
   bilinmeyen maçlar çıkarılır. Aynı iki dövüşçünün 30 gün içinde farklı etkinliklerde aynı
   sonuçla görünen kayıtlarından yalnızca en detaylısı tutulur (`build/site/data/duplicates_removed.json`).
3. **Cinsiyet:** Fight Canon + Wikidata (`data/external/wikidata_sherdog_sex.csv`, CC0) başlangıç
   etiketleri, sonra rakipler üzerinden yayılım. Çelişkiler `sex_conflicts.json` dosyasına yazılır.
4. **Sıklet** (`divisions.py`, `mappings/weight_class_overrides.csv`): etiket metni kanonik sıklete
   çevrilir; PRIDE, DREAM ve 2001 öncesi UFC gibi farklı limit kullanan dönemler için elle eşleme.
5. **Model** (`site_model.py`, `research/ttt.py`): TrueSkill Through Time, tek global havuz. Yeni maçlar yalnızca bugünü
   değil, o güne kadarki geçmiş puanları da düzeltir; bu yüzden geçmiş her ay sonu listesinden önce yalnızca o tarihe kadarki
   maçlarla yeniden hesaplanır. Oybirliği olmayan kararlar daha az bilgi sayılır. Yeni dövüşçünün başlangıç puanı, ilk maçını
   yaptığı organizasyonun düzeyine göre belirlenir. Seçim ve sınama: `docs/EXPERIMENTS.md` (E3.4–E3.7).
   Rekor, sıklet ve inaktiflik kayıtlarını `engine.py` tutar; eski Glicko-1 modeli (`glicko.py`) yalnızca karşılaştırma içindir.
6. **Listeler** (`export.py`): ay sonu anlık görüntüleri, sıralama puanı μ − 2·RD.
7. **Dövüşçü sayfaları** (`export.py`): herhangi bir listeye girmiş her dövüşçü için aylık μ/RD geçmişi ve
   her maçın puan değişimi (`data/fighters/<id>.json`, arama için `index.json`).
8. **Ülke/bayrak** (`countries.py`): Fight Canon'un milliyet alanı; boşsa listede çıkan dövüşçüler için Sherdog'daki aynı alan elle
   okunur (`data/external/sherdog_nationality_manual.csv`); o da yoksa Wikidata (spor için ülke,
   yoksa tek vatandaşlık; `data/external/wikidata_sherdog_country.csv`, CC0, `scripts/wikidata_countries.py`
   ile yenilenir). Birden çok vatandaşlığı olup spor ülkesi belirtilmemiş dövüşçülerde bayrak gösterilmez.
   Bayraklar flag-icons (MIT), yazı tipi Barlow (OFL); ikisi de `site/` içinde, dış istek yok.

Tüm parametreler `config.py` içinde; sitedeki `params_hash` onların özetidir.

## Bilinen sınırlamalar

- 2000'ler bölgesel maçlarının çoğunda sıklet etiketi yok; bazı dövüşçülerin sıkleti sonraki
  bir maçlarından çıkarılır (sitede ≈ ile işaretli).
- Organizasyon önceliği küçük organizasyon şişirmesini azaltır ama tamamen yok etmez; ilk maçı
  bilinmeyen kayıtlar (eksik erken dönem verisi) yine 1500 civarından başlar.
- 2001 öncesi UFC'de unvan maçı olmayan "Lightweight" etiketleri belirsiz olduğu için yok sayılır.
- Kadın listeleri ve P4P yerine düşünülen "sıklet içi üstünlük endeksi" sonraki aşamada.
- Resmî bir sıralama değildir.
