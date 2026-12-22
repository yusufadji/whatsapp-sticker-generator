import type {
  AudioBitrate,
  FpsMode,
  FramingConfig,
  HealthResponse,
  JobProgressEvent,
  PackValidationResponse,
  TrayIconResponse,
  UploadResponse,
  WaveformPeaksResponse,
} from "../types/api";

async function parseError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data.detail === "string") return data.detail;
    if (data.detail?.message) {
      const errs = Array.isArray(data.detail.errors)
        ? ` (${data.detail.errors.join("; ")})`
        : "";
      return `${data.detail.message}${errs}`;
    }
    return `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function uploadVideos(
  files: File[],
  sessionId: string | null
): Promise<UploadResponse> {
  const formData = new FormData();
  if (sessionId) {
    formData.append("session_id", sessionId);
  }
  for (const file of files) {
    formData.append("files", file);
  }
  const res = await fetch("/api/media/upload", {
    method: "POST",
    body: formData,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function fetchWaveformPeaks(
  sessionId: string,
  storedFilename: string
): Promise<WaveformPeaksResponse> {
  const res = await fetch(
    `/api/media/${encodeURIComponent(sessionId)}/peaks/${encodeURIComponent(storedFilename)}`
  );
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export interface StartSingleRenderParams {
  session_id: string;
  stored_filename: string;
  base_name: string;
  start_time: number;
  end_time: number;
  framing: FramingConfig;
  fps_mode: FpsMode;
  manual_fps: number;
  initial_quality: number;
  comfort_quality_floor: number;
  include_audio: boolean;
  audio_bitrate: AudioBitrate;
  normalize_loudness: boolean;
  save_to_local_output: boolean;
}

export async function startSingleRender(
  params: StartSingleRenderParams
): Promise<{ job_id: string; status: string; events_url: string }> {
  const res = await fetch("/api/render/single", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export interface StartBatchRenderParams {
  session_id: string;
  items: Array<{
    stored_filename: string;
    original_name: string;
    start_time: number;
    end_time?: number;
  }>;
  framing: FramingConfig;
  fps_mode: FpsMode;
  manual_fps: number;
  initial_quality: number;
  comfort_quality_floor: number;
  include_audio: boolean;
  audio_bitrate: AudioBitrate;
  normalize_loudness: boolean;
  save_to_local_output: boolean;
}

export async function startBatchRender(
  params: StartBatchRenderParams
): Promise<{ job_id: string; status: string; events_url: string }> {
  const res = await fetch("/api/render/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function cancelJob(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
}

export function subscribeJobEvents(
  eventsUrl: string,
  onEvent: (event: JobProgressEvent) => void,
  onError: (errMsg: string) => void
): () => void {
  const es = new EventSource(eventsUrl);
  let closed = false;

  es.onmessage = (msg) => {
    try {
      const parsed: JobProgressEvent = JSON.parse(msg.data);
      onEvent(parsed);
      if (parsed.phase === "done") {
        closed = true;
        es.close();
      }
    } catch {
      // Abaikan frame yang tidak valid
    }
  };

  es.onerror = () => {
    if (!closed) {
      closed = true;
      es.close();
      onError("Koneksi pemantauan progres terputus.");
    }
  };

  return () => {
    closed = true;
    es.close();
  };
}

export async function uploadTrayIconFile(
  sessionId: string,
  file: File
): Promise<TrayIconResponse> {
  const formData = new FormData();
  formData.append("session_id", sessionId);
  formData.append("file", file);
  const res = await fetch("/api/pack/tray-icon/upload", {
    method: "POST",
    body: formData,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function createTrayIconFromSticker(
  sessionId: string,
  stickerFilename: string
): Promise<TrayIconResponse> {
  const res = await fetch("/api/pack/tray-icon/from-sticker", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      sticker_filename: stickerFilename,
    }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export interface PackApiPayload {
  session_id: string;
  identifier: string;
  name: string;
  publisher: string;
  image_data_version: string;
  tray_image_file: string;
  android_play_store_link: string;
  ios_app_store_link: string;
  stickers: Array<{
    image_file: string;
    sound_file: string | null;
    emojis: string[];
    accessibility_text: string;
  }>;
}

export async function validatePack(
  payload: PackApiPayload
): Promise<PackValidationResponse> {
  const res = await fetch("/api/pack/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function exportPackZipBlob(payload: PackApiPayload): Promise<Blob> {
  const res = await fetch("/api/pack/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.blob();
}
