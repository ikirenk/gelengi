import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WORKER_SCRIPT_PATH } from './service.js';
import {
  normalizeMedicalMarkdownForTts,
  splitIntoTtsChunks,
  splitMarkdownIntoBlocks,
} from './textNormalizer.js';

describe('Türkçe tıbbi TTS ön işleme katmanı', () => {
  it('tıbbi birimleri, kısaltmaları, mikroorganizmaları ve klinik sembolleri Türkçeye çevirir', () => {
    const md = [
      '## Diyabetik Ketoasidoz',
      '- **KBY** hastalarında TA 120/80 mmHg ve HbA1c %9.5 ölçülür.',
      '- Serum glukozu ≥ 250 mg/dL, kan pH 7.15-7.30 ve keton (+).',
      '- H. pylori gastritinde PPİ ve Tip II DM takibi gerekir.',
      '- İnsülin ↓ → lipoliz ↑ → keton üretimi ↑↑.',
    ].join('\n');

    const out = normalizeMedicalMarkdownForTts(md);

    expect(out).toContain('Diyabetik Ketoasidoz.');
    expect(out).toContain('kronik böbrek yetmezliği');
    expect(out).toContain('tansiyon arteryel 120 bölü 80 milimetre cıva');
    expect(out).toContain('hemoglobin A bir c yüzde 9 virgül 5');
    expect(out).toContain('büyük veya eşit 250 miligram bölü desilitre');
    expect(out).toContain('7 virgül 15 ile 7 virgül 30 arası');
    expect(out).toContain('pozitif');
    expect(out).toContain('Helikobakter pilori');
    expect(out).toContain('proton pompa inhibitörü');
    expect(out).toContain('Tip 2 diabetes mellitus');
    expect(out).toContain('azalmış');
    expect(out).toContain('sonuç olarak');
    expect(out).toContain('belirgin artmış');
  });

  it('küçük harfli Türkçe soru eklerini ve kelimeleri tıbbi kısaltmalarla karıştırmaz', () => {
    const text = 'Bu tanı doğru mu, yoksa yanlış mı? Bu da bir belirti mi? Akut MI sonrası BT çekilir.';
    const out = normalizeMedicalMarkdownForTts(text);

    expect(out).toContain('doğru mu, yoksa yanlış mı?');
    expect(out).toContain('bir belirti mi?');
    expect(out).toContain('Akut miyokard enfarktüsü sonrası bilgisayarlı tomografi çekilir.');
  });

  it('markdown tablolarını, linkleri ve genel Türkçe kısaltmaları temizler', () => {
    const md = [
      '| Parametre | Değer |',
      '| --- | --- |',
      '| GFR | 45 mL/dk/1.73m² |',
      '',
      'Detaylar için [kılavuza](https://example.com) bkz. ve ör. 15 dk. takip et.',
    ].join('\n');

    const out = normalizeMedicalMarkdownForTts(md);
    expect(out).not.toContain('https://example.com');
    expect(out).not.toContain('|');
    expect(out).toContain('glomerüler filtrasyon hızı, 45 mililitre bölü dakika bölü bir virgül yetmiş üç metrekare.');
    expect(out).toContain('kılavuza bakınız ve örneğin 15 dakika takip et.');
  });

  it('uzun metni cümle ve karakter sınırlarına göre parçalara böler', () => {
    const longText = Array.from({ length: 12 }, (_, i) => `Bu ${i + 1}. klinik değerlendirme cümlesidir.`).join(' ');
    const chunks = splitIntoTtsChunks(longText, 120);

    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
    }
  });

  it('TTS worker betik yolunu repo kökünden doğru çözümler', () => {
    expect(fs.existsSync(WORKER_SCRIPT_PATH)).toBe(true);
  });

  it('markdown içeriğini başlık, liste, tablo ve paragraf bloklarına ayırır', () => {
    const md = [
      '# Akut Koroner Sendrom',
      '',
      'Göğüs ağrısı ile başvuran hastada hızlı EKG çekilir.',
      '',
      '- STEMI tanısında ST elevasyonu görülür.',
      '  - İlk 10 dakika içinde EKG değerlendirilmelidir.',
      '- NSTEMI tanısında troponin yükselir.',
      '',
      '| Test | Yorum |',
      '| --- | --- |',
      '| Troponin | Miyokard hasarı |',
    ].join('\n');

    const blocks = splitMarkdownIntoBlocks(md);
    expect(blocks.length).toBe(5);
    expect(blocks[0].markdown).toBe('# Akut Koroner Sendrom');
    expect(blocks[1].markdown).toContain('Göğüs ağrısı');
    expect(blocks[2].markdown).toContain('İlk 10 dakika');
    expect(blocks[3].markdown).toContain('NSTEMI');
    expect(blocks[4].markdown).toContain('| Troponin |');
    expect(blocks.map((b) => b.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it('iyonları, kimyasal formülleri ve yalnızca sayı sonrası L birimini doğru çevirir', () => {
    const text =
      'Na+, K+, Ca2+, Mg2+, Cl-, HCO3-, H+, CO2 ve O2 dengesi NaCl ile 2 L/dk veya 1.5 L (2-3 L) verilir; L-dopa, L4-L5, Tip L, Meme Ca ve K vitamini bozulmaz.';
    const out = normalizeMedicalMarkdownForTts(text);

    expect(out).toContain('sodyum, potasyum, kalsiyum, magnezyum, klor, bikarbonat, hidrojen iyonu, karbondioksit ve oksijen');
    expect(out).toContain('sodyum klorür ile 2 litre bölü dakika veya 1 virgül 5 litre (2 ile 3 arası litre)');
    expect(out).toContain('L-dopa');
    expect(out).toContain('L4-L5');
    expect(out).toContain('Tip L');
    expect(out).toContain('Meme Ca');
    expect(out).toContain('K vitamini');
  });
});
