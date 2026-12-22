from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Respons pemeriksaan kesehatan server dan ketersediaan codec FFmpeg."""

    status: str
    app_mode: str
    ffmpeg_available: bool
    ffprobe_available: bool
    codecs: Dict[str, bool]
    max_upload_mb: int
    save_to_local_output: bool
    whatsapp_limits: Dict[str, Any]


class FramingPayload(BaseModel):
    """Parameter framing bingkai 512x512 dari editor antarmuka."""

    mode: Literal["center_crop", "fit_pad", "custom_crop"] = "center_crop"
    crop_x: float = Field(default=0.0, ge=0.0, le=1.0)
    crop_y: float = Field(default=0.0, ge=0.0, le=1.0)
    crop_size: float = Field(default=1.0, ge=0.1, le=1.0)


class MediaUploadItem(BaseModel):
    """Metadata satu file video yang berhasil diunggah ke sesi."""

    file_id: str
    original_name: str
    stored_filename: str
    preview_url: str
    duration: float
    width: int
    height: int
    fps: float
    has_audio: bool
    audio_codec: Optional[str] = None
    audio_sample_rate: Optional[int] = None
    audio_channels: Optional[int] = None
    file_size_bytes: int


class UploadResponse(BaseModel):
    """Respons endpoint unggah video tunggal maupun multi-file."""

    session_id: str
    files: List[MediaUploadItem]


class WaveformPeaksResponse(BaseModel):
    """Respons puncak amplitudo audio resolusi tinggi untuk timeline zoomable."""

    has_audio: bool
    duration: float
    point_count: int
    peaks: List[int]


class SingleRenderRequest(BaseModel):
    """Permintaan render stiker sinkron (.webp + .opus) untuk satu video."""

    session_id: str
    stored_filename: str
    base_name: Optional[str] = None
    start_time: float = Field(default=0.0, ge=0.0)
    end_time: Optional[float] = Field(default=None, ge=0.0)
    framing: FramingPayload = Field(default_factory=FramingPayload)
    fps_mode: Literal["auto_smart", "manual"] = "auto_smart"
    manual_fps: float = Field(default=24.0, ge=4.0, le=60.0)
    initial_quality: int = Field(default=75, ge=1, le=100)
    comfort_quality_floor: int = Field(default=1, ge=1, le=95)
    include_audio: bool = True
    audio_bitrate: Literal["16k", "24k", "32k", "48k", "64k"] = "32k"
    normalize_loudness: bool = True
    save_to_local_output: bool = False


class BatchRenderItem(BaseModel):
    """Satu item video di dalam permintaan antrean batch."""

    stored_filename: str
    original_name: str
    start_time: float = Field(default=0.0, ge=0.0)
    end_time: Optional[float] = Field(default=None, ge=0.0)


class BatchRenderRequest(BaseModel):
    """Permintaan render antrean batch multi-video dengan preset seragam."""

    session_id: str
    items: List[BatchRenderItem] = Field(min_length=1, max_length=30)
    framing: FramingPayload = Field(default_factory=FramingPayload)
    fps_mode: Literal["auto_smart", "manual"] = "auto_smart"
    manual_fps: float = Field(default=24.0, ge=4.0, le=60.0)
    initial_quality: int = Field(default=75, ge=1, le=100)
    comfort_quality_floor: int = Field(default=1, ge=1, le=95)
    include_audio: bool = True
    audio_bitrate: Literal["16k", "24k", "32k", "48k", "64k"] = "32k"
    normalize_loudness: bool = True
    save_to_local_output: bool = False


class JobCreatedResponse(BaseModel):
    """Respons awal setelah job render dimasukkan ke antrean worker."""

    job_id: str
    status: str
    events_url: str


class JobSnapshotResponse(BaseModel):
    """Status snapshot job render beserta hasil akhir jika sudah selesai."""

    job_id: str
    session_id: str
    kind: str
    status: str
    events: List[Dict[str, Any]]
    result: Optional[Dict[str, Any]] = None
    error: str = ""


class TrayIconFromStickerRequest(BaseModel):
    """Permintaan pembuatan tray icon 96x96 dari stiker .webp yang sudah dirender."""

    session_id: str
    sticker_filename: str


class TrayIconResponse(BaseModel):
    """Respons hasil pembuatan tray icon 96x96."""

    valid: bool
    filename: str
    preview_url: str
    size_bytes: int
    size_kb: float
    width: int
    height: int
    error_message: str = ""


class StickerPackItemPayload(BaseModel):
    """Satu slot stiker di dalam WhatsApp Sticker Pack."""

    image_file: str
    sound_file: Optional[str] = None
    emojis: List[str] = Field(default_factory=lambda: ["😂"])
    accessibility_text: Optional[str] = None


class StickerPackPayload(BaseModel):
    """Spesifikasi lengkap WhatsApp Sticker Pack untuk validasi dan ekspor ZIP."""

    session_id: str
    identifier: str = "my_sound_pack"
    name: str = "My Sound Stickers"
    publisher: str = "Sticker Studio Creator"
    image_data_version: str = "1"
    tray_image_file: str = ""
    android_play_store_link: str = ""
    ios_app_store_link: str = ""
    publisher_email: str = ""
    publisher_website: str = ""
    privacy_policy_website: str = ""
    license_agreement_website: str = ""
    stickers: List[StickerPackItemPayload] = Field(default_factory=list)


class ValidationCheckResponse(BaseModel):
    """Satu baris indikator hasil validasi resmi WhatsApp."""

    code: str
    label: str
    passed: bool
    severity: str
    detail: str


class PackValidationResponse(BaseModel):
    """Respons laporan validasi menyeluruh Sticker Pack."""

    is_valid: bool
    sticker_count: int
    sound_count: int
    checks: List[ValidationCheckResponse]
    errors: List[str]
    warnings: List[str]
