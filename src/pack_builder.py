import json
import os
import re
import zipfile
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from PIL import Image

from src.config import (
    MAX_ANIMATED_ACCESSIBILITY_LENGTH,
    MAX_ANIMATED_WEBP_BYTES,
    MAX_DURATION_SECONDS,
    MAX_EMOJIS_PER_STICKER,
    MAX_FILENAME_LENGTH,
    MAX_IDENTIFIER_LENGTH,
    MAX_NAME_LENGTH,
    MAX_PACK_STICKERS,
    MAX_PUBLISHER_LENGTH,
    MAX_SOUND_BYTES,
    MAX_TRAY_ICON_BYTES,
    MIN_FRAME_DURATION_MS,
    MIN_PACK_STICKERS,
    STICKER_DIMENSION,
    TRAY_ICON_DIMENSION,
)
from src.helpers import safe_mkdir, sanitize_pack_identifier, sanitize_whatsapp_filename
from src.media_probe import probe_opus_info, probe_webp_info


@dataclass
class TrayIconResult:
    """
    Hasil pembuatan tray icon statis 96x96 piksel (<= 50 KB) untuk WhatsApp.

    Attributes:
        valid (bool): True jika tray icon memenuhi semua aturan WhatsApp.
        output_path (str): Path file tray_icon.png.
        size_bytes (int): Ukuran file dalam byte.
        size_kb (float): Ukuran file dalam KB.
        width (int): Lebar gambar (harus 96).
        height (int): Tinggi gambar (harus 96).
        error_message (str): Pesan error jika gagal.
    """

    valid: bool
    output_path: str = ""
    size_bytes: int = 0
    size_kb: float = 0.0
    width: int = 0
    height: int = 0
    error_message: str = ""


@dataclass
class ValidationCheck:
    """
    Satu baris hasil pemeriksaan validasi resmi WhatsApp Sticker Pack.

    Attributes:
        code (str): Kode identifikasi pemeriksaan.
        label (str): Nama ringkas pemeriksaan.
        passed (bool): True jika lulus aturan WhatsApp.
        severity (str): 'ok', 'warning', atau 'error'.
        detail (str): Penjelasan hasil atau langkah perbaikan.
    """

    code: str
    label: str
    passed: bool
    severity: str
    detail: str


@dataclass
class PackValidationReport:
    """
    Laporan kelayakan lengkap sebuah WhatsApp Sticker Pack sebelum ekspor ZIP.

    Attributes:
        is_valid (bool): True hanya jika seluruh aturan wajib WhatsApp lulus.
        sticker_count (int): Jumlah stiker dalam pack.
        sound_count (int): Jumlah stiker yang memiliki file audio .opus.
        checks (List[ValidationCheck]): Daftar lengkap hasil validasi per aturan.
        errors (List[str]): Ringkasan error penghalang ekspor.
        warnings (List[str]): Peringatan opsional non-penghalang.
    """

    is_valid: bool
    sticker_count: int = 0
    sound_count: int = 0
    checks: List[ValidationCheck] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


def generate_tray_icon(source_path: str, output_path: str) -> TrayIconResult:
    """
    Membuat tray icon statis 96x96 PNG (<= 50 KB) dari file gambar atau
    frame pertama stiker Animated WebP.

    Args:
        source_path (str): Path gambar sumber atau file .webp.
        output_path (str): Path file PNG tujuan.

    Returns:
        TrayIconResult: Hasil pembuatan dan verifikasi ukuran tray icon.
    """
    if not os.path.isfile(source_path):
        return TrayIconResult(
            valid=False, error_message="File sumber tray icon tidak ditemukan."
        )

    safe_mkdir(os.path.dirname(os.path.abspath(output_path)))

    try:
        with Image.open(source_path) as raw_img:
            # Ambil frame pertama jika sumber berupa animasi WebP/GIF
            try:
                raw_img.seek(0)
            except EOFError:
                pass

            rgba: Image.Image = raw_img.convert("RGBA")
            w, h = rgba.size
            side: int = min(w, h)
            left: int = (w - side) // 2
            top: int = (h - side) // 2
            cropped: Image.Image = rgba.crop((left, top, left + side, top + side))
            resized: Image.Image = cropped.resize(
                (TRAY_ICON_DIMENSION, TRAY_ICON_DIMENSION),
                Image.Resampling.LANCZOS,
            )

            # Simpan PNG teroptimasi; kuantisasi warna jika ukuran masih > 50 KB
            resized.save(output_path, format="PNG", optimize=True, compress_level=9)
            size_b: int = os.path.getsize(output_path)

            if size_b > MAX_TRAY_ICON_BYTES:
                for color_count in (256, 128, 64, 32):
                    quantized: Image.Image = resized.quantize(
                        colors=color_count, method=Image.Quantize.FASTOCTREE
                    )
                    quantized.save(
                        output_path, format="PNG", optimize=True, compress_level=9
                    )
                    size_b = os.path.getsize(output_path)
                    if size_b <= MAX_TRAY_ICON_BYTES:
                        break
    except Exception as exc:
        return TrayIconResult(
            valid=False, error_message=f"Gagal memproses tray icon: {exc}"
        )

    is_ok: bool = size_b <= MAX_TRAY_ICON_BYTES
    return TrayIconResult(
        valid=is_ok,
        output_path=output_path,
        size_bytes=size_b,
        size_kb=round(size_b / 1024.0, 2),
        width=TRAY_ICON_DIMENSION,
        height=TRAY_ICON_DIMENSION,
        error_message=(
            "" if is_ok else f"Ukuran tray icon ({size_b / 1024.0:.1f} KB) melebihi 50 KB."
        ),
    )


def _is_valid_http_url(url: str) -> bool:
    """
    Memeriksa apakah tautan opsional diawali http:// atau https:// sesuai aturan WA.

    Args:
        url (str): Tautan opsional.

    Returns:
        bool: True jika kosong atau diawali http/https yang valid.
    """
    cleaned: str = url.strip()
    if not cleaned:
        return True
    return cleaned.startswith("http://") or cleaned.startswith("https://")


def _validate_whatsapp_filename(filename: str) -> bool:
    """
    Memvalidasi nama file aset agar <= 128 karakter tanpa '/' atau '..'.

    Args:
        filename (str): Nama file beserta ekstensi.

    Returns:
        bool: True jika nama file aman.
    """
    if not filename or len(filename) > MAX_FILENAME_LENGTH:
        return False
    if "/" in filename or "\\" in filename or ".." in filename:
        return False
    return True


def validate_sticker_pack(
    pack_spec: Dict[str, Any],
    resolve_asset_path: Any,
) -> PackValidationReport:
    """
    Memvalidasi seluruh struktur dan berkas WhatsApp Sticker Pack terhadap
    aturan resmi Android Stickers & Sound Stickers (v2.26.48.10+).

    Args:
        pack_spec (Dict[str, Any]): Spesifikasi metadata pack dan daftar stiker.
        resolve_asset_path (Callable[[str], str]): Fungsi pemetaan file_id ke path disk.

    Returns:
        PackValidationReport: Laporan validasi rinci untuk ditampilkan di UI dan API.
    """
    checks: List[ValidationCheck] = []
    errors: List[str] = []
    warnings: List[str] = []

    name: str = str(pack_spec.get("name", "")).strip()
    publisher: str = str(pack_spec.get("publisher", "")).strip()
    identifier: str = str(pack_spec.get("identifier", "")).strip()
    version: str = str(pack_spec.get("image_data_version", "1")).strip()
    tray_file: str = str(pack_spec.get("tray_image_file", "")).strip()
    stickers: List[Dict[str, Any]] = list(pack_spec.get("stickers", []))

    # 1. Validasi metadata pack
    meta_ok: bool = (
        bool(name)
        and len(name) <= MAX_NAME_LENGTH
        and bool(publisher)
        and len(publisher) <= MAX_PUBLISHER_LENGTH
        and bool(identifier)
        and len(identifier) <= MAX_IDENTIFIER_LENGTH
        and bool(re.fullmatch(r"[a-zA-Z0-9_.\- ]+", identifier))
        and bool(version)
    )
    if not meta_ok:
        err: str = (
            "Metadata pack (name, publisher, identifier alfanumerik < 128 char, "
            "image_data_version) wajib diisi dengan format yang valid."
        )
        errors.append(err)
        checks.append(
            ValidationCheck("pack_metadata", "Metadata Pack", False, "error", err)
        )
    else:
        checks.append(
            ValidationCheck(
                "pack_metadata",
                "Metadata Pack",
                True,
                "ok",
                f"{name} ({identifier}) · v{version}",
            )
        )

    # 2. Validasi URL opsional
    url_fields: Dict[str, str] = {
        "android_play_store_link": str(pack_spec.get("android_play_store_link", "")),
        "ios_app_store_link": str(pack_spec.get("ios_app_store_link", "")),
        "publisher_website": str(pack_spec.get("publisher_website", "")),
        "privacy_policy_website": str(pack_spec.get("privacy_policy_website", "")),
        "license_agreement_website": str(
            pack_spec.get("license_agreement_website", "")
        ),
    }
    bad_urls: List[str] = [
        key for key, val in url_fields.items() if not _is_valid_http_url(val)
    ]
    if bad_urls:
        err = f"Link opsional harus diawali http:// atau https://: {', '.join(bad_urls)}"
        errors.append(err)
        checks.append(
            ValidationCheck("optional_links", "Tautan Opsional", False, "error", err)
        )

    # 3. Validasi jumlah stiker (3 - 30)
    count: int = len(stickers)
    count_ok: bool = MIN_PACK_STICKERS <= count <= MAX_PACK_STICKERS
    if not count_ok:
        err = (
            f"Jumlah stiker saat ini {count}. WhatsApp mewajibkan minimal "
            f"{MIN_PACK_STICKERS} dan maksimal {MAX_PACK_STICKERS} stiker per pack."
        )
        errors.append(err)
        checks.append(
            ValidationCheck("sticker_count", "Jumlah Stiker (3-30)", False, "error", err)
        )
    else:
        checks.append(
            ValidationCheck(
                "sticker_count",
                "Jumlah Stiker (3-30)",
                True,
                "ok",
                f"{count} / {MAX_PACK_STICKERS} stiker siap ekspor.",
            )
        )

    # 4. Validasi Tray Icon (96x96, <= 50 KB)
    tray_ok: bool = False
    tray_detail: str = "Tray icon 96x96 belum dibuat."
    if tray_file:
        try:
            tray_path: str = resolve_asset_path(tray_file)
            if os.path.isfile(tray_path):
                tray_size: int = os.path.getsize(tray_path)
                with Image.open(tray_path) as timg:
                    tw, th = timg.size
                if (
                    tw == TRAY_ICON_DIMENSION
                    and th == TRAY_ICON_DIMENSION
                    and tray_size <= MAX_TRAY_ICON_BYTES
                ):
                    tray_ok = True
                    tray_detail = f"96x96 px · {tray_size / 1024.0:.1f} KB / 50 KB"
                else:
                    tray_detail = (
                        f"Tray icon tidak sesuai ({tw}x{th} px, {tray_size / 1024.0:.1f} KB). "
                        "Harus tepat 96x96 px dan <= 50 KB."
                    )
        except Exception as exc:
            tray_detail = f"Gagal membaca tray icon: {exc}"

    if not tray_ok:
        errors.append(tray_detail)
    checks.append(
        ValidationCheck(
            "tray_icon",
            "Tray Icon (96x96 <= 50 KB)",
            tray_ok,
            "ok" if tray_ok else "error",
            tray_detail,
        )
    )

    # 5. Validasi tiap stiker (.webp, .opus opsional, emoji, accessibility_text)
    sound_count: int = 0
    webp_failures: List[str] = []
    opus_failures: List[str] = []
    meta_item_failures: List[str] = []

    for idx, item in enumerate(stickers, start=1):
        img_name: str = str(item.get("image_file", "")).strip()
        snd_name: str = str(item.get("sound_file", "") or "").strip()
        emojis: List[str] = [
            str(e).strip() for e in item.get("emojis", []) if str(e).strip()
        ]
        acc_text: str = str(item.get("accessibility_text", "") or "").strip()

        if not emojis or len(emojis) > MAX_EMOJIS_PER_STICKER:
            meta_item_failures.append(
                f"Stiker #{idx}: wajib 1-{MAX_EMOJIS_PER_STICKER} emoji."
            )
        if len(acc_text) > MAX_ANIMATED_ACCESSIBILITY_LENGTH:
            meta_item_failures.append(
                f"Stiker #{idx}: teks aksesibilitas melebihi {MAX_ANIMATED_ACCESSIBILITY_LENGTH} karakter."
            )

        if not _validate_whatsapp_filename(img_name) or not img_name.lower().endswith(".webp"):
            webp_failures.append(f"Stiker #{idx}: nama file .webp tidak valid ({img_name}).")
        else:
            try:
                img_path: str = resolve_asset_path(img_name)
                winfo: Dict[str, Any] = probe_webp_info(img_path)
                if not winfo.get("valid"):
                    webp_failures.append(f"Stiker #{idx}: bukan format WebP valid.")
                elif (
                    winfo.get("width") != STICKER_DIMENSION
                    or winfo.get("height") != STICKER_DIMENSION
                ):
                    webp_failures.append(
                        f"Stiker #{idx}: dimensi {winfo.get('width')}x{winfo.get('height')}, wajib 512x512."
                    )
                elif int(winfo.get("size_bytes", 0)) > MAX_ANIMATED_WEBP_BYTES:
                    webp_failures.append(
                        f"Stiker #{idx}: ukuran {winfo.get('size_kb')} KB melebihi 500 KB."
                    )
                elif float(winfo.get("duration_seconds", 0.0)) > MAX_DURATION_SECONDS + 0.05:
                    webp_failures.append(
                        f"Stiker #{idx}: durasi {winfo.get('duration_seconds')}s melebihi 10s."
                    )
                elif (
                    int(winfo.get("min_frame_ms", 0)) > 0
                    and int(winfo.get("min_frame_ms", 0)) < MIN_FRAME_DURATION_MS
                ):
                    webp_failures.append(
                        f"Stiker #{idx}: frame terlalu cepat (< 8 ms)."
                    )
            except Exception as exc:
                webp_failures.append(f"Stiker #{idx}: file .webp bermasalah ({exc}).")

        if snd_name:
            sound_count += 1
            if not _validate_whatsapp_filename(snd_name) or not snd_name.lower().endswith(
                ".opus"
            ):
                opus_failures.append(
                    f"Stiker #{idx}: nama file suara harus .opus <= 128 char ({snd_name})."
                )
            else:
                try:
                    snd_path: str = resolve_asset_path(snd_name)
                    oinfo: Dict[str, Any] = probe_opus_info(snd_path)
                    if not oinfo.get("valid"):
                        opus_failures.append(
                            f"Stiker #{idx}: audio bukan container Ogg Opus yang valid."
                        )
                    elif int(oinfo.get("size_bytes", 0)) > MAX_SOUND_BYTES:
                        opus_failures.append(
                            f"Stiker #{idx}: ukuran audio {oinfo.get('size_kb')} KB melebihi 256 KB."
                        )
                    elif float(oinfo.get("duration_seconds", 0.0)) > MAX_DURATION_SECONDS + 0.05:
                        opus_failures.append(
                            f"Stiker #{idx}: durasi audio {oinfo.get('duration_seconds')}s melebihi 10s."
                        )
                    elif int(oinfo.get("size_bytes", 0)) > 100 * 1024:
                        warnings.append(
                            f"Stiker #{idx}: ukuran audio {oinfo.get('size_kb')} KB di atas rekomendasi 100 KB (masih di bawah batas 256 KB)."
                        )
                except Exception as exc:
                    opus_failures.append(f"Stiker #{idx}: audio .opus gagal dibaca ({exc}).")

    if webp_failures:
        errors.extend(webp_failures)
        checks.append(
            ValidationCheck(
                "webp_files",
                "Validasi Visual .webp (512x512 <= 500 KB)",
                False,
                "error",
                " ".join(webp_failures[:3]),
            )
        )
    else:
        checks.append(
            ValidationCheck(
                "webp_files",
                "Validasi Visual .webp (512x512 <= 500 KB)",
                True,
                "ok",
                f"Seluruh {count} file .webp lolos aturan dimensi, ukuran, dan durasi.",
            )
        )

    if opus_failures:
        errors.extend(opus_failures)
        checks.append(
            ValidationCheck(
                "opus_files",
                "Validasi Suara .opus (Ogg <= 256 KB <= 10s)",
                False,
                "error",
                " ".join(opus_failures[:3]),
            )
        )
    else:
        checks.append(
            ValidationCheck(
                "opus_files",
                "Validasi Suara .opus (Ogg <= 256 KB <= 10s)",
                True,
                "ok",
                (
                    f"{sound_count} file suara .opus terverifikasi Ogg Opus gapless."
                    if sound_count > 0
                    else "Pack tanpa audio (valid)."
                ),
            )
        )

    if meta_item_failures:
        errors.extend(meta_item_failures)
        checks.append(
            ValidationCheck(
                "sticker_tags",
                "Emoji & Teks Aksesibilitas",
                False,
                "error",
                " ".join(meta_item_failures[:3]),
            )
        )
    else:
        checks.append(
            ValidationCheck(
                "sticker_tags",
                "Emoji & Teks Aksesibilitas",
                True,
                "ok",
                "Seluruh stiker memiliki 1-3 emoji dan panjang teks valid.",
            )
        )

    return PackValidationReport(
        is_valid=len(errors) == 0,
        sticker_count=count,
        sound_count=sound_count,
        checks=checks,
        errors=errors,
        warnings=warnings,
    )


def export_pack_zip(
    pack_spec: Dict[str, Any],
    resolve_asset_path: Any,
    output_zip_path: str,
) -> PackValidationReport:
    """
    Memvalidasi dan mengemas WhatsApp Sticker Pack lengkap ke dalam file ZIP
    siap pakai untuk Android SampleStickerApp (contents.json + folder aset).

    Args:
        pack_spec (Dict[str, Any]): Spesifikasi metadata pack dan daftar stiker.
        resolve_asset_path (Callable[[str], str]): Fungsi pemetaan file ke path disk.
        output_zip_path (str): Path tujuan file .zip.

    Returns:
        PackValidationReport: Laporan validasi; jika is_valid True maka ZIP dibuat.
    """
    report: PackValidationReport = validate_sticker_pack(pack_spec, resolve_asset_path)
    if not report.is_valid:
        return report

    safe_mkdir(os.path.dirname(os.path.abspath(output_zip_path)))

    identifier: str = sanitize_pack_identifier(str(pack_spec["identifier"]))
    tray_filename: str = "tray_icon.png"
    tray_src: str = resolve_asset_path(str(pack_spec["tray_image_file"]))

    stickers_json: List[Dict[str, Any]] = []
    files_to_pack: List[tuple[str, str]] = [
        (tray_src, f"{identifier}/{tray_filename}")
    ]

    for idx, item in enumerate(pack_spec.get("stickers", []), start=1):
        img_src: str = resolve_asset_path(str(item["image_file"]))
        clean_img_name: str = sanitize_whatsapp_filename(
            f"sticker_{idx:02d}", ".webp"
        )
        files_to_pack.append((img_src, f"{identifier}/{clean_img_name}"))

        entry: Dict[str, Any] = {
            "image_file": clean_img_name,
            "emojis": [str(e).strip() for e in item.get("emojis", []) if str(e).strip()][
                :MAX_EMOJIS_PER_STICKER
            ],
        }

        acc_text: str = str(item.get("accessibility_text", "") or "").strip()
        if acc_text:
            entry["accessibility_text"] = acc_text[:MAX_ANIMATED_ACCESSIBILITY_LENGTH]

        snd_ref: str = str(item.get("sound_file", "") or "").strip()
        if snd_ref:
            snd_src: str = resolve_asset_path(snd_ref)
            clean_snd_name: str = sanitize_whatsapp_filename(
                f"sticker_{idx:02d}", ".opus"
            )
            files_to_pack.append((snd_src, f"{identifier}/{clean_snd_name}"))
            entry["sound_file"] = clean_snd_name

        stickers_json.append(entry)

    pack_entry: Dict[str, Any] = {
        "identifier": identifier,
        "name": str(pack_spec["name"]).strip()[:MAX_NAME_LENGTH],
        "publisher": str(pack_spec["publisher"]).strip()[:MAX_PUBLISHER_LENGTH],
        "tray_image_file": tray_filename,
        "image_data_version": str(pack_spec.get("image_data_version", "1")).strip(),
        "animated_sticker_pack": True,
        "stickers": stickers_json,
    }

    for optional_key in (
        "publisher_email",
        "publisher_website",
        "privacy_policy_website",
        "license_agreement_website",
    ):
        val: str = str(pack_spec.get(optional_key, "") or "").strip()
        if val:
            pack_entry[optional_key] = val

    contents_payload: Dict[str, Any] = {
        "android_play_store_link": str(
            pack_spec.get("android_play_store_link", "") or ""
        ).strip(),
        "ios_app_store_link": str(
            pack_spec.get("ios_app_store_link", "") or ""
        ).strip(),
        "sticker_packs": [pack_entry],
    }

    readme_import: str = (
        "WhatsApp Sound Sticker Pack - Panduan Impor Android SampleStickerApp\n"
        "=====================================================================\n"
        f"Nama Pack   : {pack_entry['name']}\n"
        f"Identifier  : {identifier}\n"
        f"Publisher   : {pack_entry['publisher']}\n"
        f"Versi Data  : {pack_entry['image_data_version']}\n"
        f"Total Stiker: {len(stickers_json)} ({report.sound_count} dengan audio .opus)\n\n"
        "Langkah penggunaan:\n"
        "1. Ekstrak contents.json dan folder '" + identifier + "/' ke dalam:\n"
        "   SampleStickerApp/app/src/main/assets/\n"
        "2. Pastikan app/build.gradle menyertakan: noCompress \"webp\", \"opus\", \"m4a\"\n"
        "3. Pastikan perangkat uji menggunakan WhatsApp Android versi 2.26.48.10 atau lebih baru.\n"
        "4. Build dan jalankan aplikasi dari Android Studio lalu tekan 'Add to WhatsApp'.\n"
    )

    try:
        with zipfile.ZipFile(
            output_zip_path, mode="w", compression=zipfile.ZIP_DEFLATED
        ) as zf:
            zf.writestr(
                "contents.json",
                json.dumps(contents_payload, ensure_ascii=False, indent=2),
            )
            zf.writestr("README_IMPORT.txt", readme_import)
            for src_file, arc_name in files_to_pack:
                zf.write(src_file, arcname=arc_name)
    except Exception as exc:
        report.is_valid = False
        report.errors.append(f"Gagal membuat arsip ZIP pack: {exc}")

    return report
