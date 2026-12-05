import React, { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: 'kvkk' | 'disclaimer';
}

export const LegalNoticeModal: React.FC<ModalProps> = ({
  open,
  onClose,
  initialTab = 'kvkk',
}) => {
  const [tab, setTab] = useState<'kvkk' | 'disclaimer'>(initialTab);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="KVKK Aydınlatma ve Sorumluluk Reddi"
    >
      <div className="my-4 w-full max-w-2xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex items-center justify-between border-b border-stone-200 pb-3 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-clinic-teal" />
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100">
              KVKK Aydınlatma Metni &amp; Sorumluluk Reddi
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 flex gap-2">
          <button
            type="button"
            onClick={() => setTab('kvkk')}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
              tab === 'kvkk'
                ? 'bg-clinic-teal text-white'
                : 'border border-stone-200 text-stone-700 dark:border-stone-700 dark:text-stone-300'
            }`}
          >
            KVKK Aydınlatma &amp; Açık Rıza
          </button>
          <button
            type="button"
            onClick={() => setTab('disclaimer')}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
              tab === 'disclaimer'
                ? 'bg-clinic-amber text-white'
                : 'border border-stone-200 text-stone-700 dark:border-stone-700 dark:text-stone-300'
            }`}
          >
            Yüklenen Metinler &amp; Sorumluluk Reddi
          </button>
        </div>

        {tab === 'kvkk' ? (
          <div className="space-y-3 text-xs leading-relaxed text-stone-700 dark:text-stone-300">
            <p className="rounded-xl bg-stone-50 p-3 dark:bg-stone-900/60">
              <strong>1. Veri Sorumlusu ve İşleme Amacı (6698 Sayılı KVKK):</strong> Gelengi, tıp
              öğrencilerinin ders tekrarı, flashcard ve sözlü hazırlık süreçlerini kolaylaştırmak
              amacıyla geliştirilmiş gönüllü bir eğitim platformudur.
            </p>
            <p>
              <strong>2. İşlenen Asgari Veriler:</strong> Kayıt sırasında T.C. kimlik no, ad-soyad,
              e-posta veya telefon istenmez. Yalnızca seçtiğiniz takma ad (<code>username</code>),
              <code>scrypt</code> özetli parola, seçili dönem/staj bilgisi, çalışma ilerlemeniz
              (okunan konular, SM-2 kart/sözlü tekrar verileri) ve kendi eklediğiniz kişisel notlar
              saklanır. Gerçek ad-soyadınızı takma ad olarak yazmamanız önerilir.
            </p>
            <p>
              <strong>3. Yurt Dışı Sunucu Aktarımı (KVKK m. 9):</strong> Uygulama veritabanı
              yurt dışında (Avrupa Birliği bölgesi) barındırılan sunucuda tutulmaktadır. Hesap
              oluşturarak verilerinizin bu sunucuda işlenmesine ve barındırılmasına açık rıza vermiş
              olursunuz. Dilerseniz hiç hesap açmadan anonim olarak (yalnız cihazınızda tutulacak
              biçimde) da kullanabilirsiniz.
            </p>
            <p>
              <strong>4. Haklarınız ve Hesap Silme (KVKK m. 11):</strong> Verilerinize erişme,
              düzeltme veya hesabınızın ve kişisel verilerinizin kalıcı olarak silinmesini talep
              etme hakkına sahipsiniz.
            </p>
          </div>
        ) : (
          <div className="space-y-3 text-xs leading-relaxed text-stone-700 dark:text-stone-300">
            <p className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900 dark:bg-amber-950/30">
              <strong>Tıbbi Tavsiye Değildir:</strong> Gelengi&apos;de yer alan özetler, kartlar
              ve sorular yalnızca öğrencilerin sınav/ders tekrarını desteklemeye yönelik gönüllü
              eğitim materyalleridir. Hiçbir içerik tıbbi tanı, tedavi veya klinik karar yerine
              geçmez; doğruluğu ders kaynaklarıyla teyit edilmelidir.
            </p>
            <p>
              <strong>Yüklenen Metin ve İçeriklerde Sorumluluk:</strong> Platforma gönderilen ders
              özetleri, ek notlar, sınav soruları, flashcard önerileri ve ses/metin dosyalarından
              doğabilecek her türlü hukuki sorumluluk (5846 sayılı FSEK telif hakkı, 6698 sayılı
              KVKK, kişilik hakları ve hasta gizliliği) içeriği yükleyen kullanıcıya aittir.
            </p>
            <p>
              <strong>Yasak İçerikler:</strong> Başkalarının telifli slayt/kitap metinlerini
              izinsiz birebir kopyalamak, hasta/üçüncü kişi kişisel verisi paylaşmak ve öğretim
              üyesinin açık izni olmadan alınmış ders ses kayıtlarını yüklemek yasaktır (TCK m.
              132–134, KVKK, FSEK).
            </p>
            <p>
              <strong>İçerik Kaldırma:</strong> Moderatör ekibi ve yöneticiler hukuka veya telif
              kurallarına aykırı olduğu bildirilen metinleri önceden bildirim yapmaksızın yayından
              kaldırma yetkisini saklı tutar.
            </p>
          </div>
        )}

        <div className="mt-5 flex justify-end border-t border-stone-200 pt-3 dark:border-stone-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-clinic-teal px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Anladım
          </button>
        </div>
      </div>
    </div>
  );
};

interface DisclaimerBoxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
}

export const ContentDisclaimerBox: React.FC<DisclaimerBoxProps> = ({
  checked,
  onChange,
  label,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 text-[11px] leading-relaxed text-stone-700 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-stone-300">
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            required
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            className="mt-0.5 shrink-0 accent-clinic-teal"
          />
          <span>
            <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            {label ||
              'Gönderdiğim metin/içeriğin telif hakkı, KVKK ve kişilik haklarını ihlal etmediğini; hasta verisi veya izinsiz kayıt içermediğini ve doğabilecek sorumluluğun bana ait olduğunu kabul ediyorum.'}{' '}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                setOpen(true);
              }}
              className="font-semibold text-clinic-teal underline"
            >
              Sorumluluk Reddi Metni
            </button>
          </span>
        </label>
      </div>
      <LegalNoticeModal open={open} onClose={() => setOpen(false)} initialTab="disclaimer" />
    </>
  );
};
