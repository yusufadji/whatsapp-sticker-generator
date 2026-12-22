export type AppLanguage = "id" | "en";
export type AppTheme = "dark" | "light";
export type ActiveTab = "single" | "batch" | "pack";
export type FramingMode = "center_crop" | "fit_pad" | "custom_crop";
export type FpsMode = "auto_smart" | "manual";
export type AudioBitrate = "16k" | "24k" | "32k" | "48k" | "64k";

export interface HealthResponse {
  status: string;
  app_mode: "local" | "public";
  ffmpeg_available: boolean;
  ffprobe_available: boolean;
  codecs: {
    libwebp_anim: boolean;
    libwebp: boolean;
    libopus: boolean;
  };
  max_upload_mb: number;
  save_to_local_output: boolean;
  whatsapp_limits: {
    dimension: number;
    tray_dimension: number;
    max_webp_kb: number;
    max_sound_kb: number;
    recommended_sound_kb: number;
    max_tray_kb: number;
    max_duration_seconds: number;
    min_pack_stickers: number;
    max_pack_stickers: number;
    fps_ladder: number[];
  };
}

export interface MediaUploadItem {
  file_id: string;
  original_name: string;
  stored_filename: string;
  preview_url: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  audio_codec: string | null;
  audio_sample_rate: number | null;
  audio_channels: number | null;
  file_size_bytes: number;
}

export interface UploadResponse {
  session_id: string;
  files: MediaUploadItem[];
}

export interface WaveformPeaksResponse {
  has_audio: boolean;
  duration: number;
  point_count: number;
  peaks: number[];
}

export interface FramingConfig {
  mode: FramingMode;
  crop_x: number;
  crop_y: number;
  crop_size: number;
}

export interface FpsHistoryEntry {
  fps: number;
  status: "skipped" | "locked";
  quality: number;
  size_kb: number;
}

export interface RenderResultItem {
  status: number;
  source_name: string;
  webp_filename: string;
  webp_url: string;
  opus_filename: string | null;
  opus_url: string | null;
  bundle_url: string;
  has_sound: boolean;
  audio_skipped_reason: string;
  webp_size_bytes: number;
  webp_size_kb: number;
  opus_size_bytes: number;
  opus_size_kb: number;
  final_fps: number;
  final_quality: number;
  target_duration: number;
  webp_duration: number;
  opus_duration: number;
  sync_drift_ms: number;
  frame_count: number;
  min_frame_ms: number;
  iterations: number;
  fps_history: FpsHistoryEntry[];
  local_output_paths: string[];
  error_message: string;
}

export interface BatchResultPayload {
  status: number;
  total: number;
  succeeded: number;
  failed: number;
  batch_zip_url: string;
  items: RenderResultItem[];
  error_message: string;
}

export interface JobProgressEvent {
  phase: string;
  iteration?: number;
  fps?: number;
  quality?: number;
  size_bytes?: number;
  size_kb?: number;
  opus_kb?: number;
  target_kb?: number;
  sync_drift_ms?: number;
  fps_history?: FpsHistoryEntry[];
  message?: string;
  status?: string;
  result?: RenderResultItem | BatchResultPayload;
  error?: string;
  index?: number;
  total?: number;
  batch_index?: number;
  batch_total?: number;
  filename?: string;
  item_result?: RenderResultItem;
}

export interface TrayIconResponse {
  valid: boolean;
  filename: string;
  preview_url: string;
  size_bytes: number;
  size_kb: number;
  width: number;
  height: number;
  error_message: string;
}

export interface PackStickerSlot {
  id: string;
  source_name: string;
  image_file: string;
  webp_url: string;
  sound_file: string | null;
  opus_url: string | null;
  webp_size_kb: number;
  opus_size_kb: number;
  duration: number;
  emojis: string[];
  accessibility_text: string;
}

export interface ValidationCheck {
  code: string;
  label: string;
  passed: boolean;
  severity: "ok" | "warning" | "error";
  detail: string;
}

export interface PackValidationResponse {
  is_valid: boolean;
  sticker_count: number;
  sound_count: number;
  checks: ValidationCheck[];
  errors: string[];
  warnings: string[];
}
