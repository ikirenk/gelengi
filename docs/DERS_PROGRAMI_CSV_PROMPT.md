# Ders Programını Gelengi CSV Formatına Çevirme Promptu

Fakültenin paylaştığı staj veya kurul ders programı dosyasını (PDF, ekran görüntüsü, Word veya Excel) aşağıdaki metinle birlikte bir yapay zeka sohbetine (ChatGPT, Gemini, Claude vb.) verin. Çıkan CSV kodunu doğrudan `.csv` dosyası olarak kaydedebilir veya Gelengi içindeki **CSV Ders Programı İçe Aktar** kutusuna yapıştırabilirsiniz.

## Kopyalanacak Prompt

```text
Eklediğim staj/dönem ders programını incele ve Gelengi uygulamasına doğrudan içe aktarılacak tek bir UTF-8 CSV çıktısına dönüştür.

Çıktı formatı ve kurallar:
1. İlk satırda şu başlıklar birebir ve aynı sırayla yer alsın:
week_number,day_of_week,lesson_date,start_time,end_time,course_name,title,lecture_hours,requires_qr,is_high_yield

2. Sütun kuralları:
- week_number: Stajın/kurulun kaçıncı haftası olduğu (1, 2, 3...).
- day_of_week: Türkçe gün adı (Pazartesi, Salı, Çarşamba, Perşembe, Cuma, Cumartesi, Pazar).
- lesson_date: Tarih belli ise YYYY-MM-DD (ör. 2026-03-02). Belli değilse boş bırak.
- start_time: Başlangıç saati HH:MM 24 saat biçiminde (ör. 09:00).
- end_time: Bitiş saati HH:MM 24 saat biçiminde (ör. 09:50).
- course_name: Ana ders/branş adı (ör. Endokrinoloji, Kardiyoloji, Genel Cerrahi). Kısa ve tutarlı yaz.
- title: Ders konu başlığı. Başlıkta virgül varsa tüm alanı çift tırnak içine al ("Akut Koroner Sendromlar, EKG").
- lecture_hours: Ders saati sayısı (tam sayı, ör. 1 veya 2).
- requires_qr: Yoklama QR hatırlatması gereken teorik/pratik dersler için 1; serbest çalışma, öğle arası, sınav veya yoklamasız etkinlikler için 0.
- is_high_yield: Klinik açıdan temel/sık sorulan başlıklar için 1, diğerleri için 0 (emin değilsen 0 yaz).

3. Kesin gizlilik ve temizlik kuralları:
- Öğretim üyesi adlarını, ünvanlarını (Prof., Doç., Dr. vb.) ve üniversite/fakülte/hastane adlarını ÇIKARMA; CSV içinde hiçbir kişi veya kurum adı bulunmasın.
- Öğle arası, serbest saat, tatil ve boş satırları CSV'ye ekleme.
- Aynı ders arka arkaya 2 saat ise (ör. 09:00-09:50 ve 10:00-10:50) tek satırda start_time=09:00, end_time=10:50, lecture_hours=2 olarak birleştir. Farklı konularsa ayrı satır yaz.
- Sadece tek bir kod bloğu içinde ham CSV verisi döndür; açıklama veya yorum yazma.
```

## Örnek Çıktı

```csv
week_number,day_of_week,lesson_date,start_time,end_time,course_name,title,lecture_hours,requires_qr,is_high_yield
1,Pazartesi,2026-03-02,09:00,10:50,Endokrinoloji,"Diabetes Mellitus Tanı, Sınıflama ve DKA",2,1,1
1,Pazartesi,2026-03-02,11:00,11:50,Nefroloji,Akut Böbrek Hasarı Yaklaşımı,1,1,1
1,Salı,2026-03-03,13:30,15:20,Gastroenteroloji,Üst GİS Kanamalarında Acil Yönetim,2,1,1
```
