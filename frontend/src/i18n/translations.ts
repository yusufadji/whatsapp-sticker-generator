import type { AppLanguage } from "../types/api";

export interface TranslationMap {
  appName: string;
  tabSingle: string;
  tabBatch: string;
  tabPack: string;
  ffmpegReady: string;
  ffmpegMissing: string;
  themeDark: string;
  themeLight: string;
  dropTitle: string;
  dropSub: string;
  dropButton: string;
  dropSpecLine: string;
  orSwitchTo: string;
  uploading: string;
  changeVideo: string;
  dropReplaceTitle: string;
  dropReplaceSub: string;
  dropBlockedRendering: string;
  framingCenter: string;
  framingFit: string;
  framingCustom: string;
  customCropHint: string;
  cropZoomLabel: string;
  specProofTitle: string;
  labelDimensions: string;
  labelDuration: string;
  labelLockedFps: string;
  labelAudioTrack: string;
  labelSyncDrift: string;
  noAudioInSource: string;
  audioPresent: string;
  chatBgLabel: string;
  bgDark: string;
  bgLight: string;
  bgPattern: string;
  bgTransparent: string;
  inspectorTitle: string;
  budgetWebp: string;
  budgetOpus: string;
  fpsLadderTitle: string;
  fpsAutoBadge: string;
  fpsManualBadge: string;
  audioToggleLabel: string;
  audioToggleSub: string;
  advancedToggle: string;
  fpsModeLabel: string;
  fpsModeAuto: string;
  fpsModeManual: string;
  manualFpsLabel: string;
  initialQualityLabel: string;
  comfortFloorLabel: string;
  floorPresetMaxFps: string;
  floorPresetBalanced: string;
  floorPresetSharp: string;
  floorHelpNote: string;
  audioBitrateLabel: string;
  loudnormLabel: string;
  saveLocalLabel: string;
  renderCta: string;
  renderingBtn: string;
  cancelBtn: string;
  trimStart: string;
  trimEnd: string;
  trimDuration: string;
  playClip: string;
  loopClip: string;
  pauseClip: string;
  firstFrameTag: string;
  trimOverLimitTitle: string;
  trimOverLimitReason: string;
  clampToTenBtn: string;
  shortcutsHint: string;
  setStartHere: string;
  setEndHere: string;
  zoomIn: string;
  zoomOut: string;
  zoomToClip: string;
  zoomReset: string;
  playheadLabel: string;
  loadingWaveform: string;
  minimapHint: string;
  resultTitle: string;
  playSyncedBtn: string;
  stopSyncedBtn: string;
  downloadWebp: string;
  downloadOpus: string;
  downloadZipPair: string;
  addToPackBtn: string;
  addedToPackBadge: string;
  liveLogTitle: string;
  batchTitle: string;
  batchDropHint: string;
  batchAddVideos: string;
  batchStartBtn: string;
  batchClearBtn: string;
  batchDownloadAll: string;
  batchSendAllToPack: string;
  batchEmpty: string;
  batchColFile: string;
  batchColDuration: string;
  batchColStatus: string;
  batchColOutput: string;
  batchColActions: string;
  undoLabel: string;
  itemRemoved: string;
  packTitle: string;
  packMetaSection: string;
  packNameLabel: string;
  packIdentifierLabel: string;
  packPublisherLabel: string;
  packVersionLabel: string;
  packTraySection: string;
  trayUploadBtn: string;
  trayFromFirstBtn: string;
  trayNotSet: string;
  packSlotsTitle: string;
  packEmptyTitle: string;
  packEmptyBody: string;
  packGoSingle: string;
  emojisLabel: string;
  accessibilityLabel: string;
  accessibilityPlaceholder: string;
  validatorTitle: string;
  exportPackCta: string;
  exportingPack: string;
  packReadyBanner: string;
  packNeedFixBanner: string;
  whatsappCompatNote: string;
}

export const TRANSLATIONS: Record<AppLanguage, TranslationMap> = {
  id: {
    appName: "Sticker Sound Studio",
    tabSingle: "Single Studio",
    tabBatch: "Batch Queue",
    tabPack: "Pack Builder",
    ffmpegReady: "FFmpeg · libopus",
    ffmpegMissing: "FFmpeg tidak terdeteksi",
    themeDark: "Gelap",
    themeLight: "Terang",
    dropTitle: "Jatuhkan video ke meja studio",
    dropSub: "MP4, MOV, MKV, WEBM, AVI, atau GIF — langsung diproses tanpa CLI",
    dropButton: "Pilih File Video",
    dropSpecLine: "Batas resmi WA: 512×512 · <= 500 KB .webp · <= 10.0s · Audio .opus <= 256 KB",
    orSwitchTo: "Atau langsung buka:",
    uploading: "Membaca metadata video...",
    changeVideo: "Ganti Video",
    dropReplaceTitle: "Lepaskan untuk mengganti video aktif",
    dropReplaceSub: "Klip baru akan langsung dimuat ke meja studio",
    dropBlockedRendering: "Tunggu atau batalkan proses render sebelum mengganti video",
    framingCenter: "Potong Tengah",
    framingFit: "Pas + Transparan",
    framingCustom: "Atur Area",
    customCropHint: "Geser kotak 1:1 pada video untuk menentukan area potong",
    cropZoomLabel: "Skala Area",
    specProofTitle: "Bukti Spesifikasi WA",
    labelDimensions: "Dimensi",
    labelDuration: "Durasi Klip",
    labelLockedFps: "FPS Terkunci",
    labelAudioTrack: "Track Audio",
    labelSyncDrift: "Selisih Sinkron",
    noAudioInSource: "Video bisu (tanpa audio)",
    audioPresent: "Opus 48 kHz Mono",
    chatBgLabel: "Latar uji chat:",
    bgDark: "Gelap",
    bgLight: "Terang",
    bgPattern: "Pola",
    bgTransparent: "Transparan",
    inspectorTitle: "Output Stiker & Audio",
    budgetWebp: "Kuota Visual (.webp)",
    budgetOpus: "Kuota Audio (.opus)",
    fpsLadderTitle: "Auto Smart FPS Ladder",
    fpsAutoBadge: "OTOMATIS",
    fpsManualBadge: "MANUAL",
    audioToggleLabel: "Sertakan Suara (.opus)",
    audioToggleSub: "Mono · Normalisasi volume · Bebas gap timestamp Ogg",
    advancedToggle: "Opsi Lanjutan (Manual FPS, Kualitas, Bitrate, Log)",
    fpsModeLabel: "Strategi FPS",
    fpsModeAuto: "Auto Smart Ladder",
    fpsModeManual: "Manual Preset",
    manualFpsLabel: "Preset FPS Manual",
    initialQualityLabel: "Kualitas Awal WebP",
    comfortFloorLabel: "Batas Min Kualitas (Floor)",
    floorPresetMaxFps: "FPS Maks (Q1)",
    floorPresetBalanced: "Seimbang (Q15)",
    floorPresetSharp: "Tajam (Q35)",
    floorHelpNote: "Q1 = prioritas penuh FPS tinggi di chat WA; naikkan jika ingin frame lebih tajam dengan FPS lebih rendah.",
    audioBitrateLabel: "Bitrate Audio Opus",
    loudnormLabel: "Normalisasi Loudness (loudnorm)",
    saveLocalLabel: "Simpan salinan ke folder output/ lokal",
    renderCta: "Render Stiker & Audio",
    renderingBtn: "Merender...",
    cancelBtn: "Batalkan",
    trimStart: "MULAI",
    trimEnd: "AKHIR",
    trimDuration: "DURASI",
    playClip: "Putar",
    loopClip: "Loop Klip",
    pauseClip: "Jeda",
    firstFrameTag: "FRAME #1",
    trimOverLimitTitle: "Durasi klip melebihi batas WhatsApp 10.0 detik.",
    trimOverLimitReason: "WhatsApp menolak stiker animasi dan suara di atas 10 detik.",
    clampToTenBtn: "Potong ke 10.0s",
    shortcutsHint: "Spasi: Putar · Shift+Spasi: Loop Klip · Panah: ±1f · [ / ]: Mulai/Akhir · Seret Ruler: Scrub",
    setStartHere: "Set Mulai",
    setEndHere: "Set Akhir",
    zoomIn: "Perbesar",
    zoomOut: "Perkecil",
    zoomToClip: "Fokus Klip",
    zoomReset: "Reset 1×",
    playheadLabel: "POSISI",
    loadingWaveform: "Memuat waveform...",
    minimapHint: "Seret lensa mini-map untuk pindah posisi · Seret blok hijau untuk geser klip",
    resultTitle: "Hasil Render Sinkron",
    playSyncedBtn: "Putar WebP + Opus",
    stopSyncedBtn: "Hentikan",
    downloadWebp: "Unduh .webp",
    downloadOpus: "Unduh .opus",
    downloadZipPair: "Unduh ZIP Pair",
    addToPackBtn: "Tambah ke Pack Builder",
    addedToPackBadge: "Sudah di Pack",
    liveLogTitle: "Log Kompresi Real-Time",
    batchTitle: "Antrean Batch Multi-Video",
    batchDropHint: "Jatuhkan beberapa video sekaligus (maks 30) — durasi > 10s otomatis dipotong ke 10.0s",
    batchAddVideos: "Tambah Video Batch",
    batchStartBtn: "Render Semua Antrean",
    batchClearBtn: "Bersihkan",
    batchDownloadAll: "Unduh Semua (.zip)",
    batchSendAllToPack: "Masukkan Semua ke Pack Builder",
    batchEmpty: "Belum ada video di antrean batch. Unggah beberapa klip sekaligus untuk memprosesnya otomatis.",
    batchColFile: "Video",
    batchColDuration: "Durasi",
    batchColStatus: "Status",
    batchColOutput: "Hasil (.webp / .opus)",
    batchColActions: "Aksi",
    undoLabel: "Urungkan",
    itemRemoved: "Item dihapus.",
    packTitle: "WhatsApp Sticker Pack Builder",
    packMetaSection: "Metadata Pack (contents.json)",
    packNameLabel: "Nama Pack",
    packIdentifierLabel: "Identifier Pack",
    packPublisherLabel: "Publisher",
    packVersionLabel: "Versi Data (image_data_version)",
    packTraySection: "Tray Icon (96×96 <= 50 KB)",
    trayUploadBtn: "Unggah Gambar Tray",
    trayFromFirstBtn: "Ambil dari Stiker #1",
    trayNotSet: "Belum ada tray icon 96×96",
    packSlotsTitle: "Daftar Stiker Pack (3–30)",
    packEmptyTitle: "Pack masih kosong",
    packEmptyBody: "Render stiker di Single Studio atau Batch Queue lalu tekan 'Tambah ke Pack Builder'. Minimal 3 stiker dibutuhkan oleh WhatsApp.",
    packGoSingle: "Buka Single Studio",
    emojisLabel: "Emoji (1–3)",
    accessibilityLabel: "Teks Aksesibilitas (opsional, maks 255)",
    accessibilityPlaceholder: "Contoh: Kucing oranye kaget melompat sambil berseru",
    validatorTitle: "Validator Resmi WhatsApp (Android 2.26.48.10+)",
    exportPackCta: "Ekspor WhatsApp Pack (.zip)",
    exportingPack: "Mengemas ZIP...",
    packReadyBanner: "Semua aturan resmi WhatsApp lulus. Pack siap diekspor ke Android SampleStickerApp.",
    packNeedFixBanner: "Perbaiki item bertanda merah di bawah sebelum mengekspor Pack ZIP.",
    whatsappCompatNote: "Sound Stickers membutuhkan WhatsApp Android v2.26.48.10+. Jika satu file .opus gagal validasi, seluruh pack ditolak.",
  },
  en: {
    appName: "Sticker Sound Studio",
    tabSingle: "Single Studio",
    tabBatch: "Batch Queue",
    tabPack: "Pack Builder",
    ffmpegReady: "FFmpeg · libopus",
    ffmpegMissing: "FFmpeg missing",
    themeDark: "Dark",
    themeLight: "Light",
    dropTitle: "Drop a video onto the studio desk",
    dropSub: "MP4, MOV, MKV, WEBM, AVI, or GIF — instant browser preview, zero CLI",
    dropButton: "Choose Video File",
    dropSpecLine: "Official WA limits: 512×512 · <= 500 KB .webp · <= 10.0s · .opus audio <= 256 KB",
    orSwitchTo: "Or jump directly to:",
    uploading: "Probing video metadata...",
    changeVideo: "Replace Video",
    dropReplaceTitle: "Drop to replace active video",
    dropReplaceSub: "The new clip will immediately load onto the studio desk",
    dropBlockedRendering: "Wait for or cancel the active render before replacing the video",
    framingCenter: "Center Crop",
    framingFit: "Fit + Transparent",
    framingCustom: "Custom Crop",
    customCropHint: "Drag the 1:1 square frame over the video to choose the crop region",
    cropZoomLabel: "Crop Scale",
    specProofTitle: "WA Spec Proof",
    labelDimensions: "Dimensions",
    labelDuration: "Clip Duration",
    labelLockedFps: "Locked FPS",
    labelAudioTrack: "Audio Track",
    labelSyncDrift: "Sync Drift",
    noAudioInSource: "Silent video (no audio)",
    audioPresent: "Opus 48 kHz Mono",
    chatBgLabel: "Chat preview bg:",
    bgDark: "Dark",
    bgLight: "Light",
    bgPattern: "Pattern",
    bgTransparent: "Transparent",
    inspectorTitle: "Sticker & Sound Output",
    budgetWebp: "Visual Budget (.webp)",
    budgetOpus: "Audio Budget (.opus)",
    fpsLadderTitle: "Auto Smart FPS Ladder",
    fpsAutoBadge: "AUTO",
    fpsManualBadge: "MANUAL",
    audioToggleLabel: "Include Sound (.opus)",
    audioToggleSub: "Mono · Loudness normalized · Gapless Ogg timestamps",
    advancedToggle: "Advanced Options (Manual FPS, Quality, Bitrate, Logs)",
    fpsModeLabel: "FPS Strategy",
    fpsModeAuto: "Auto Smart Ladder",
    fpsModeManual: "Manual Preset",
    manualFpsLabel: "Manual FPS Preset",
    initialQualityLabel: "Initial WebP Quality",
    comfortFloorLabel: "Min Quality Floor",
    floorPresetMaxFps: "Max FPS (Q1)",
    floorPresetBalanced: "Balanced (Q15)",
    floorPresetSharp: "Sharp (Q35)",
    floorHelpNote: "Q1 = full high-FPS priority for chat size; raise if you prefer sharper individual frames at lower FPS.",
    audioBitrateLabel: "Opus Audio Bitrate",
    loudnormLabel: "Normalize Loudness (loudnorm)",
    saveLocalLabel: "Save copy to local output/ folder",
    renderCta: "Render Sticker & Sound",
    renderingBtn: "Rendering...",
    cancelBtn: "Cancel",
    trimStart: "START",
    trimEnd: "END",
    trimDuration: "DURATION",
    playClip: "Play",
    loopClip: "Loop Clip",
    pauseClip: "Pause",
    firstFrameTag: "FRAME #1",
    trimOverLimitTitle: "Clip duration exceeds WhatsApp's 10.0s limit.",
    trimOverLimitReason: "WhatsApp rejects animated stickers and sounds longer than 10 seconds.",
    clampToTenBtn: "Clamp to 10.0s",
    shortcutsHint: "Space: Play · Shift+Space: Loop Clip · Arrows: ±1f · [ / ]: Start/End · Drag Ruler: Scrub",
    setStartHere: "Set Start",
    setEndHere: "Set End",
    zoomIn: "Zoom In",
    zoomOut: "Zoom Out",
    zoomToClip: "Zoom Clip",
    zoomReset: "Reset 1×",
    playheadLabel: "PLAYHEAD",
    loadingWaveform: "Loading waveform...",
    minimapHint: "Drag mini-map lens to jump · Drag green selection body to slide clip",
    resultTitle: "Synced Render Output",
    playSyncedBtn: "Play WebP + Opus",
    stopSyncedBtn: "Stop",
    downloadWebp: "Download .webp",
    downloadOpus: "Download .opus",
    downloadZipPair: "Download ZIP Pair",
    addToPackBtn: "Add to Pack Builder",
    addedToPackBadge: "In Pack",
    liveLogTitle: "Real-Time Compression Log",
    batchTitle: "Multi-Video Batch Queue",
    batchDropHint: "Drop multiple videos at once (max 30) — clips > 10s auto-clamp to 10.0s",
    batchAddVideos: "Add Batch Videos",
    batchStartBtn: "Render All Queued",
    batchClearBtn: "Clear",
    batchDownloadAll: "Download All (.zip)",
    batchSendAllToPack: "Send All to Pack Builder",
    batchEmpty: "No videos queued yet. Upload multiple clips to batch-render them automatically.",
    batchColFile: "Video",
    batchColDuration: "Duration",
    batchColStatus: "Status",
    batchColOutput: "Output (.webp / .opus)",
    batchColActions: "Actions",
    undoLabel: "Undo",
    itemRemoved: "Item removed.",
    packTitle: "WhatsApp Sticker Pack Builder",
    packMetaSection: "Pack Metadata (contents.json)",
    packNameLabel: "Pack Name",
    packIdentifierLabel: "Pack Identifier",
    packPublisherLabel: "Publisher",
    packVersionLabel: "Data Version (image_data_version)",
    packTraySection: "Tray Icon (96×96 <= 50 KB)",
    trayUploadBtn: "Upload Tray Image",
    trayFromFirstBtn: "Use Sticker #1",
    trayNotSet: "No 96×96 tray icon yet",
    packSlotsTitle: "Pack Stickers (3–30)",
    packEmptyTitle: "Your pack is empty",
    packEmptyBody: "Render stickers in Single Studio or Batch Queue and click 'Add to Pack Builder'. WhatsApp requires at least 3 stickers per pack.",
    packGoSingle: "Open Single Studio",
    emojisLabel: "Emojis (1–3)",
    accessibilityLabel: "Accessibility Label (optional, max 255)",
    accessibilityPlaceholder: "Example: Startled orange cat jumping with a surprised yell",
    validatorTitle: "Official WhatsApp Spec Validator (Android 2.26.48.10+)",
    exportPackCta: "Export WhatsApp Pack (.zip)",
    exportingPack: "Building ZIP...",
    packReadyBanner: "All official WhatsApp requirements passed. Ready to export for Android SampleStickerApp.",
    packNeedFixBanner: "Fix the red items below before exporting the Pack ZIP.",
    whatsappCompatNote: "Sound Stickers require WhatsApp Android v2.26.48.10+. If any single .opus file fails validation, WhatsApp rejects the entire pack.",
  },
};
