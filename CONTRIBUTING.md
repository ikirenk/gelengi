# Katkı Rehberi

Gelengi'ye yeni özellik, hata düzeltmesi veya modül eklemek için aşağıdaki kurallara uyun:

1. **Kişisel veri ve kurum adı eklemeyin:** Kod, örnek veri veya dokümanlarda üniversite adı, gerçek kişi adı, e-posta veya gizli anahtar bırakmayın.
2. **Modüler kalın:** Yeni sunucu özelliklerini `backend/src/modules/<ad>/` altında ayrı bir yönlendirici olarak yazıp `registry.ts` üzerinden bağlayın.
3. **Test ekleyin:** Değiştirdiğiniz API uçları için `backend/src/app.test.ts` içine test ekleyin ve gönderim öncesi `npm test` ile `npm run build` komutlarının geçtiğini doğrulayın.
