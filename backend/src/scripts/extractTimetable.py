#!/usr/bin/env python3
"""
Haftalık staj ders programı PDF'ini (pdftotext -bbox çıktısı üzerinden) Gelengi CSV
formatına dönüştürür. Öğretim üyesi isimlerini ve pratik/vizit/boş saatleri temizler.
"""

from __future__ import annotations

import argparse
import csv
import io
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

DAY_MAP = {
    "Pazartesi": 1,
    "Salı": 2,
    "Çarşamba": 3,
    "Perşembe": 4,
    "Cuma": 5,
}

SKIP_KEYWORDS = (
    "VİZİT",
    "ÖĞLE ARASI",
    "BAĞIMSIZ ÖĞRENME",
    "SERVİS-KONSEY-AMELİYATHANE",
    "DANIŞMAN SAATİ",
    "RESMİ TATİL",
    "TELAFİ DERSİ",
    "YAZILI SINAV",
    "SÖZLÜ SINAV",
    "PREC:",
    "ÇC AMELİYATHANE",
    "ÇC POLİKLİNİK",
)

PEDIATRIC_SURGERY_PATTERNS = (
    r"\bÇOCUKLARDA\b",
    r"^ÜRİNER SİSTEM ANOMALİLERİ",
    r"^KONJENİTAL DİYAFRAGMA HERNİLERİ$",
    r"^ANOREKTAL MALFORMASYONLAR$",
    r"^GASTROİNTESTİNAL SİSTEM ATREZİLERİ$",
    r"^HİRSCHSPRUNG HASTALIĞI",
)

PLASTIC_SURGERY_PATTERNS = (
    r"^PLASTİK CERRAHİYE GİRİŞ$",
    r"^DUDAK-DAMAK YARIKLARI$",
    r"^YUMUŞAK DOKU DEFEKTLERİ",
    r"^BASI YARASI VE BACAK ÜLSERLERİ$",
    r"^TERMAL YARALANMALAR",
    r"^KİMYASAL VE ELEKTRİK YARALANMALARI$",
    r"^MAKSİLLOFASİYAL YUMUŞAK DOKU",
    r"^PLASTİK CERRAHİ AÇISINDAN",
    r"^DERİNİN BENİGN LEZYONLARI",
    r"^DERİNİN MALİGN TÜMÖRLERİ",
    r"^ESTETİK CERRAHİYE GENEL BAKIŞ$",
    r"^YARA İYİLEŞMESİNİ KÖTÜ ETKİLEYEN FAKTÖRLER$",
)

HIGH_YIELD_HINTS = (
    "APANDİSİT",
    "İNTESTİNAL OBSTRÜKSİYON",
    "HERNİ",
    "MEME",
    "TİROİT",
    "MİDE",
    "KOLON",
    "PANKREATİT",
    "KOLESİSTİT",
    "SARILIK",
    "TRAVMA",
    "ŞOK",
    "PERİTONİT",
    "GİS KANAMA",
    "YANIK",
    "TERMAL YARALANMA",
    "MALİGN MELANOM",
)

NS = {"x": "http://www.w3.org/1999/xhtml"}


def tr_upper(text: str) -> str:
    return text.replace("i", "İ").replace("ı", "I").upper()


def classify_course(title: str) -> str:
    upper = tr_upper(title)
    for pat in PEDIATRIC_SURGERY_PATTERNS:
        if re.search(pat, upper):
            return "Çocuk Cerrahisi"
    for pat in PLASTIC_SURGERY_PATTERNS:
        if re.search(pat, upper):
            return "Plastik ve Rekonstrüktif Cerrahi"
    return "Genel Cerrahi"


def is_high_yield(title: str) -> int:
    upper = tr_upper(title)
    return 1 if any(hint in upper for hint in HIGH_YIELD_HINTS) else 0


def infer_lesson_date(dd_mm: str, base_year: int) -> str:
    m = re.match(r"^(\d{2})\.(\d{2})$", dd_mm.strip())
    if not m:
        return ""
    day, month = int(m.group(1)), int(m.group(2))
    # Kasım/Aralık -> base_year; Ocak/Şubat -> base_year + 1
    year = base_year + 1 if month <= 6 else base_year
    return f"{year:04d}-{month:02d}-{day:02d}"


def clean_cell_lines(words: list[tuple[float, float, str]]) -> str:
    if not words:
        return ""
    # Y koordinatına göre satırlara böl
    words_sorted = sorted(words, key=lambda w: (w[1], w[0]))
    lines: list[list[tuple[float, str]]] = []
    current_y = None
    for x, y, text in words_sorted:
        if current_y is None or abs(y - current_y) > 3.2:
            lines.append([(x, text)])
            current_y = y
        else:
            lines[-1].append((x, text))

    kept_lines: list[str] = []
    for line_words in lines:
        line_words.sort(key=lambda item: item[0])
        line = " ".join(t for _, t in line_words).strip()
        if not line:
            continue
        # Öğretim üyesi isimlerini çıkar
        if re.match(r"^(Prof\.|Doç\.|Dr\.|Arş\.|Öğr\.)", line, flags=re.IGNORECASE):
            continue
        line = re.sub(r"\s*[-—]?\s*(Prof\.|Doç\.|Dr\.)\s+.*$", "", line, flags=re.IGNORECASE).strip()
        if line:
            kept_lines.append(line)

    title = ""
    for part in kept_lines:
        if title.endswith("-"):
            title += part
        elif title:
            title += " " + part
        else:
            title = part
    title = re.sub(r"\s+", " ", title).strip()
    return title


def should_skip(text: str) -> bool:
    if not text or text in {"—", "-", "*"}:
        return True
    upper = tr_upper(text)
    return any(kw in upper for kw in SKIP_KEYWORDS)


def extract_timetable_rows(pdf_path: Path) -> list[dict[str, object]]:
    xml_bytes = subprocess.check_output(
        ["pdftotext", "-bbox", "-f", "2", "-l", "10", str(pdf_path), "-"]
    )
    root = ET.fromstring(xml_bytes)

    raw_rows: list[dict[str, object]] = []

    for page in root.findall(".//x:page", NS):
        all_words = [
            (
                float(w.attrib["xMin"]),
                float(w.attrib["yMin"]),
                float(w.attrib["xMax"]),
                float(w.attrib["yMax"]),
                (w.text or "").strip(),
            )
            for w in page.findall(".//x:word", NS)
            if (w.text or "").strip()
        ]

        top_text = " ".join(t for _, y, _, _, t in all_words if y < 37.5)
        wk_match = re.search(r"(\d+)\.\s*HAFTA", top_text)
        if not wk_match:
            continue
        week_number = int(wk_match.group(1))
        year_match = re.search(r"\b(20\d{2})\b", top_text)
        base_year = int(year_match.group(1)) if year_match else 2026

        # Gün başlıkları (y ~ 38..46)
        header_words = [(x1, y1, x2, t) for x1, y1, x2, _, t in all_words if 38.0 <= y1 <= 46.5]
        day_cols: list[tuple[int, str, float]] = []
        for idx, (x1, y1, x2, t) in enumerate(header_words):
            if t in DAY_MAP:
                dd_mm = ""
                if idx + 1 < len(header_words) and re.match(r"^\d{2}\.\d{2}$", header_words[idx + 1][3]):
                    dd_mm = header_words[idx + 1][3]
                center_x = (x1 + x2) / 2.0
                day_cols.append((DAY_MAP[t], infer_lesson_date(dd_mm, base_year), center_x))

        day_cols.sort(key=lambda c: c[2])
        if len(day_cols) != 5:
            raise RuntimeError(f"Hafta {week_number} için 5 gün sütunu bulunamadı: {day_cols}")

        col_bounds: list[tuple[int, str, float, float]] = []
        for i, (day_num, lesson_date, center_x) in enumerate(day_cols):
            left = 88.0 if i == 0 else (day_cols[i - 1][2] + center_x) / 2.0
            right = 900.0 if i == len(day_cols) - 1 else (center_x + day_cols[i + 1][2]) / 2.0
            col_bounds.append((day_num, lesson_date, left, right))

        # Saat dilimleri (x1 < 88)
        time_slots: list[tuple[str, str, float]] = []
        for x1, y1, x2, y2, t in all_words:
            if x1 < 88.0:
                m = re.match(r"^(\d{2}:\d{2})-(\d{2}:\d{2})$", t)
                if m:
                    time_slots.append((m.group(1), m.group(2), (y1 + y2) / 2.0))

        time_slots.sort(key=lambda s: s[2])
        row_bounds: list[tuple[str, str, float, float]] = []
        for i, (st, et, cy) in enumerate(time_slots):
            top = 47.0 if i == 0 else (time_slots[i - 1][2] + cy) / 2.0
            bottom = 590.0 if i == len(time_slots) - 1 else (cy + time_slots[i + 1][2]) / 2.0
            row_bounds.append((st, et, top, bottom))

        for day_num, lesson_date, x_left, x_right in col_bounds:
            for start_time, end_time, y_top, y_bottom in row_bounds:
                cell_words = [
                    (x1, y1, t)
                    for x1, y1, x2, y2, t in all_words
                    if x_left <= ((x1 + x2) / 2.0) < x_right and y_top <= ((y1 + y2) / 2.0) < y_bottom
                ]
                title = clean_cell_lines(cell_words)
                if should_skip(title):
                    continue
                course_name = classify_course(title)
                raw_rows.append(
                    {
                        "week_number": week_number,
                        "day_of_week": day_num,
                        "lesson_date": lesson_date,
                        "start_time": start_time,
                        "end_time": end_time,
                        "course_name": course_name,
                        "title": title,
                        "lecture_hours": 1,
                        "requires_qr": 1,
                        "is_high_yield": is_high_yield(title),
                    }
                )

    # Aynı gün ardışık saatlerdeki aynı başlığı tek bir 2+ saatlik konu olarak birleştir
    raw_rows.sort(
        key=lambda r: (
            int(r["week_number"]),
            int(r["day_of_week"]),
            str(r["start_time"]),
        )
    )
    merged: list[dict[str, object]] = []
    for row in raw_rows:
        if (
            merged
            and merged[-1]["lesson_date"] == row["lesson_date"]
            and merged[-1]["course_name"] == row["course_name"]
            and merged[-1]["title"] == row["title"]
        ):
            merged[-1]["end_time"] = row["end_time"]
            merged[-1]["lecture_hours"] = int(merged[-1]["lecture_hours"]) + int(row["lecture_hours"])
        else:
            merged.append(dict(row))

    return merged


def write_csv(rows: list[dict[str, object]], out_stream) -> None:
    fieldnames = [
        "week_number",
        "day_of_week",
        "lesson_date",
        "start_time",
        "end_time",
        "course_name",
        "title",
        "lecture_hours",
        "requires_qr",
        "is_high_yield",
    ]
    writer = csv.DictWriter(out_stream, fieldnames=fieldnames)
    writer.writeheader()
    for row in rows:
        writer.writerow(row)


def main() -> int:
    parser = argparse.ArgumentParser(description="Staj PDF ders programını Gelengi CSV formatına dönüştürür.")
    parser.add_argument(
        "pdf_path",
        nargs="?",
        default="dontuploadtestdata/2026-2027 Cerrahi Blok-1- A Grubu Programı.pdf",
        help="PDF ders programı dosya yolu",
    )
    parser.add_argument("--out", help="Çıktı CSV dosya yolu (belirtilmezse stdout)")
    args = parser.parse_args()

    pdf = Path(args.pdf_path)
    if not pdf.is_file():
        print(f"PDF bulunamadı: {pdf}", file=sys.stderr)
        return 1

    rows = extract_timetable_rows(pdf)
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="") as f:
            write_csv(rows, f)
    else:
        buf = io.StringIO()
        write_csv(rows, buf)
        sys.stdout.write(buf.getvalue())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
