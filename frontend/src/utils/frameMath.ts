export function getSafeFps(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? fps : 30;
}

export function getTotalFrames(duration: number, fps: number): number {
  const safeFps = getSafeFps(fps);
  return Math.max(1, Math.round(Math.max(0, duration) * safeFps));
}

export function timeToFrameNumber(
  seconds: number,
  fps: number,
  duration: number
): number {
  const safeFps = getSafeFps(fps);
  const totalFrames = getTotalFrames(duration, safeFps);
  const clampedSec = Math.max(0, Math.min(duration, seconds));
  return Math.min(totalFrames, Math.max(1, Math.round(clampedSec * safeFps) + 1));
}

export function getClipFrameCount(
  startTime: number,
  endTime: number,
  fps: number
): number {
  const safeFps = getSafeFps(fps);
  return Math.max(1, Math.round(Math.max(0, endTime - startTime) * safeFps));
}

export function snapTimeToFrame(
  seconds: number,
  fps: number,
  duration: number
): number {
  const safeFps = getSafeFps(fps);
  const clampedSec = Math.max(0, Math.min(duration, seconds));
  const frameIdx = Math.round(clampedSec * safeFps);
  const snapped = Math.min(duration, Math.max(0, frameIdx / safeFps));
  return Number(snapped.toFixed(6));
}

export function stepByFrames(
  seconds: number,
  deltaFrames: number,
  fps: number,
  minTime: number,
  maxTime: number
): number {
  const safeFps = getSafeFps(fps);
  const currentIdx = Math.round(seconds * safeFps);
  const targetSec = (currentIdx + deltaFrames) / safeFps;
  const clamped = Math.max(minTime, Math.min(maxTime, targetSec));
  return Number(clamped.toFixed(6));
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${secs.toFixed(2).padStart(5, "0")}`;
}
