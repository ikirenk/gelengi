import React, { useState } from 'react';
import { Calculator, Stethoscope, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
}

type ToolTab = 'alvarado' | 'gcs' | 'child' | 'parkland' | 'abg';

export const ClinicalToolsModal: React.FC<Props> = ({ open, onClose }) => {
  const [tab, setTab] = useState<ToolTab>('alvarado');

  // Alvarado (MANTRELS)
  const [alv, setAlv] = useState({
    migratory: false,
    anorexia: false,
    nausea: false,
    rlq: false,
    rebound: false,
    temp: false,
    wbc: false,
    leftShift: false,
  });

  // GKS
  const [eye, setEye] = useState(4);
  const [verbal, setVerbal] = useState(5);
  const [motor, setMotor] = useState(6);

  // Child-Pugh
  const [bili, setBili] = useState(1);
  const [alb, setAlb] = useState(1);
  const [inr, setInr] = useState(1);
  const [ascites, setAscites] = useState(1);
  const [enceph, setEnceph] = useState(1);

  // Parkland
  const [burnWeight, setBurnWeight] = useState(70);
  const [burnTbsa, setBurnTbsa] = useState(20);

  // Anion Gap & Düzeltilmiş Na
  const [na, setNa] = useState(140);
  const [cl, setCl] = useState(104);
  const [hco3, setHco3] = useState(24);
  const [glucose, setGlucose] = useState(100);

  if (!open) return null;

  const alvScore =
    (alv.migratory ? 1 : 0) +
    (alv.anorexia ? 1 : 0) +
    (alv.nausea ? 1 : 0) +
    (alv.rlq ? 2 : 0) +
    (alv.rebound ? 1 : 0) +
    (alv.temp ? 1 : 0) +
    (alv.wbc ? 2 : 0) +
    (alv.leftShift ? 1 : 0);

  const gcsTotal = eye + verbal + motor;
  const childTotal = bili + alb + inr + ascites + enceph;
  const childClass = childTotal <= 6 ? 'A' : childTotal <= 9 ? 'B' : 'C';

  const parklandTotal = Math.max(0, 4 * burnWeight * burnTbsa);
  const parklandFirst8 = Math.round(parklandTotal / 2);

  const anionGap = Number((na - (cl + hco3)).toFixed(1));
  const correctedNa = Number((na + 0.016 * Math.max(0, glucose - 100)).toFixed(1));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-3 sm:p-5">
      <div className="my-4 w-full max-w-2xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-3 flex items-center justify-between border-b border-stone-200 pb-3 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-clinic-teal" />
            <h2 className="text-base font-bold">Klinik Cep Referansı &amp; Hesaplayıcılar</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-3 text-[11px] text-stone-500">
          Yalnızca eğitim ve sınav hazırlığı amaçlı hızlı hesaplama aracıdır; klinik karar yerine geçmez.
        </p>

        <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ['alvarado', 'Alvarado (MANTRELS)'],
              ['gcs', 'GKS'],
              ['child', 'Child-Pugh'],
              ['parkland', 'Parkland Yanık'],
              ['abg', 'Kan Gazı & Anyon Açığı'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-xl px-3 py-1.5 font-semibold ${
                tab === id
                  ? 'bg-clinic-teal text-white'
                  : 'border border-stone-200 text-stone-700 dark:border-stone-700 dark:text-stone-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'alvarado' && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  ['migratory', 'Ağrının göbekten sağ alt kadrana göçü (+1)'],
                  ['anorexia', 'İştahsızlık (+1)'],
                  ['nausea', 'Bulantı / Kusma (+1)'],
                  ['rlq', 'Sağ alt kadranda hassasiyet (+2)'],
                  ['rebound', 'Rebound hassasiyet (+1)'],
                  ['temp', 'Ateş ≥ 37.3 °C (+1)'],
                  ['wbc', 'Lökositoz > 10.000/mm³ (+2)'],
                  ['leftShift', 'Sola kayma / Nötrofili > %75 (+1)'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 dark:border-stone-700"
                >
                  <input
                    type="checkbox"
                    checked={alv[key]}
                    onChange={(e) => setAlv((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="accent-clinic-teal"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div className="rounded-xl bg-emerald-50 p-3 font-semibold text-clinic-teal dark:bg-emerald-950/40 dark:text-emerald-300">
              Skor: <strong>{alvScore} / 10</strong> —{' '}
              {alvScore <= 4
                ? 'Düşük olasılık (0–4)'
                : alvScore <= 6
                  ? 'Şüpheli / Görüntüleme (USG-BT) değerlendir (5–6)'
                  : 'Yüksek akut apandisit olasılığı (7–10)'}
            </div>
          </div>
        )}

        {tab === 'gcs' && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block font-semibold">Göz Açma (E)</label>
                <select
                  value={eye}
                  onChange={(e) => setEye(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={4}>4 — Spontan</option>
                  <option value={3}>3 — Sesli uyarıyla</option>
                  <option value={2}>2 — Ağrılı uyarıyla</option>
                  <option value={1}>1 — Yanıt yok</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">Sözel Yanıt (V)</label>
                <select
                  value={verbal}
                  onChange={(e) => setVerbal(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={5}>5 — Oryante</option>
                  <option value={4}>4 — Konfüze</option>
                  <option value={3}>3 — Uygunsuz kelimeler</option>
                  <option value={2}>2 — Anlaşılmaz sesler</option>
                  <option value={1}>1 — Yanıt yok</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">Motor Yanıt (M)</label>
                <select
                  value={motor}
                  onChange={(e) => setMotor(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={6}>6 — Emirlere uyuyor</option>
                  <option value={5}>5 — Ağrıyı lokalize ediyor</option>
                  <option value={4}>4 — Ağrıdan çekiyor</option>
                  <option value={3}>3 — Dekortike fleksiyon</option>
                  <option value={2}>2 — Deserebre ekstansiyon</option>
                  <option value={1}>1 — Yanıt yok</option>
                </select>
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50 p-3 font-semibold text-clinic-teal dark:bg-emerald-950/40 dark:text-emerald-300">
              GKS Toplam: <strong>{gcsTotal} / 15</strong> (E{eye}V{verbal}M{motor}) —{' '}
              {gcsTotal >= 13
                ? 'Hafif kafa travması (13–15)'
                : gcsTotal >= 9
                  ? 'Orta şiddette (9–12)'
                  : 'Ağır (≤8 — hava yolu / entübasyon açısından değerlendirilir)'}
            </div>
          </div>
        )}

        {tab === 'child' && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold">Total Bilirubin (mg/dL)</label>
                <select
                  value={bili}
                  onChange={(e) => setBili(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={1}>&lt; 2 (+1)</option>
                  <option value={2}>2 – 3 (+2)</option>
                  <option value={3}>&gt; 3 (+3)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">Serum Albümin (g/dL)</label>
                <select
                  value={alb}
                  onChange={(e) => setAlb(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={1}>&gt; 3.5 (+1)</option>
                  <option value={2}>2.8 – 3.5 (+2)</option>
                  <option value={3}>&lt; 2.8 (+3)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">INR</label>
                <select
                  value={inr}
                  onChange={(e) => setInr(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={1}>&lt; 1.7 (+1)</option>
                  <option value={2}>1.7 – 2.3 (+2)</option>
                  <option value={3}>&gt; 2.3 (+3)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">Asit</label>
                <select
                  value={ascites}
                  onChange={(e) => setAscites(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={1}>Yok (+1)</option>
                  <option value={2}>Hafif / Diüretiğe yanıtlı (+2)</option>
                  <option value={3}>Orta-Ağır / Dirençli (+3)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold">Hepatik Ensefalopati</label>
                <select
                  value={enceph}
                  onChange={(e) => setEnceph(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={1}>Yok (+1)</option>
                  <option value={2}>Evre 1–2 (+2)</option>
                  <option value={3}>Evre 3–4 (+3)</option>
                </select>
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50 p-3 font-semibold text-clinic-teal dark:bg-emerald-950/40 dark:text-emerald-300">
              Child-Pugh Puanı: <strong>{childTotal}</strong> — Sınıf <strong>{childClass}</strong>
            </div>
          </div>
        )}

        {tab === 'parkland' && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-semibold">Ağırlık (kg)</label>
                <input
                  type="number"
                  min={1}
                  max={250}
                  value={burnWeight}
                  onChange={(e) => setBurnWeight(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">Yanık Yüzdesi (%TBSA)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={burnTbsa}
                  onChange={(e) => setBurnTbsa(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                />
              </div>
            </div>
            <div className="space-y-1 rounded-xl bg-amber-50 p-3 font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <div>
                <Calculator className="mr-1 inline h-3.5 w-3.5" />
                24 Saat Toplam (Ringer Laktat = 4 × kg × %): <strong>{parklandTotal} mL</strong>
              </div>
              <div>
                İlk 8 saat (yanık anından itibaren): <strong>{parklandFirst8} mL</strong> (
                {Math.round(parklandFirst8 / 8)} mL/saat)
              </div>
              <div>
                Sonraki 16 saat: <strong>{parklandTotal - parklandFirst8} mL</strong> (
                {Math.round((parklandTotal - parklandFirst8) / 16)} mL/saat)
              </div>
            </div>
          </div>
        )}

        {tab === 'abg' && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div>
                <label className="mb-1 block font-semibold">Na (mEq/L)</label>
                <input
                  type="number"
                  value={na}
                  onChange={(e) => setNa(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 dark:border-stone-700 dark:bg-stone-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">Cl (mEq/L)</label>
                <input
                  type="number"
                  value={cl}
                  onChange={(e) => setCl(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 dark:border-stone-700 dark:bg-stone-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">HCO₃ (mEq/L)</label>
                <input
                  type="number"
                  value={hco3}
                  onChange={(e) => setHco3(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 dark:border-stone-700 dark:bg-stone-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">Glukoz (mg/dL)</label>
                <input
                  type="number"
                  value={glucose}
                  onChange={(e) => setGlucose(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 dark:border-stone-700 dark:bg-stone-900"
                />
              </div>
            </div>

            <div className="rounded-xl bg-emerald-50 p-3 font-semibold text-clinic-teal dark:bg-emerald-950/40 dark:text-emerald-300">
              Anyon Açığı (Na - [Cl + HCO₃]): <strong>{anionGap} mEq/L</strong> (Normal: 8–12) ·
              Düzeltilmiş Na: <strong>{correctedNa} mEq/L</strong>
            </div>

            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-stone-200 p-3 text-[11px] sm:grid-cols-3 dark:border-stone-700">
              <span><strong>pH:</strong> 7.35 – 7.45</span>
              <span><strong>PaCO₂:</strong> 35 – 45 mmHg</span>
              <span><strong>HCO₃⁻:</strong> 22 – 26 mEq/L</span>
              <span><strong>K⁺:</strong> 3.5 – 5.1 mEq/L</span>
              <span><strong>Ca²⁺:</strong> 8.5 – 10.2 mg/dL</span>
              <span><strong>Laktat:</strong> &lt; 2.0 mmol/L</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
