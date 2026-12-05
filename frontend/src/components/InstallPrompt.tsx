import React, { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const InstallPrompt: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    const ua = window.navigator.userAgent.toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua);
    const isSafari = /safari/.test(ua) && !/crios|fxios/.test(ua);
    if (isIos && isSafari) {
      setIsIosSafari(true);
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (dismissed || (!deferredPrompt && !isIosSafari)) return null;

  const installAndroid = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs text-stone-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-stone-200">
      <div className="flex items-center gap-3">
        <img src="/logo.svg" alt="Gelengi" className="h-8 w-8 rounded-lg" />
        <div>
          <p className="font-semibold">Gelengi’yi telefonuna uygulama olarak ekle</p>
          {deferredPrompt ? (
            <p className="text-stone-600 dark:text-stone-400">
              Çevrimdışı erişim ve tam ekran çalışma için tek dokunuşla kur.
            </p>
          ) : (
            <p className="flex items-center gap-1 text-stone-600 dark:text-stone-400">
              Safari’de <Share className="inline h-3.5 w-3.5" /> Paylaş düğmesine basıp &quot;Ana Ekrana Ekle&quot;yi seç.
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {deferredPrompt && (
          <button
            type="button"
            onClick={installAndroid}
            className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
          >
            <Download className="h-3.5 w-3.5" />
            Uygulamayı Kur
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Kapat"
          className="rounded-lg p-1 text-stone-500 hover:bg-stone-200/70 dark:hover:bg-stone-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
