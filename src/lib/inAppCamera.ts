/**
 * Pure/DOM helpers for the in-app camera (components/InAppCamera.tsx).
 *
 * Why it exists: `<input type="file" capture>` hands over to the phone's own
 * camera app. On Android the browser can be killed while it waits in the
 * background; the page then restarts and the photo just taken is never
 * delivered to it, so no amount of draft saving can recover it. Taking the
 * photo inside the page means the app never leaves the foreground.
 *
 * Android only: iPhones do not show this fault and keep their own camera.
 */
import { CAPTURE_JPEG_QUALITY, fitWithin } from "@/lib/capturedPhoto";

export function shouldUseInAppCamera(
  nav: Pick<Navigator, "userAgent"> & { mediaDevices?: Partial<MediaDevices> } = navigator,
): boolean {
  return /Android/i.test(nav.userAgent) && typeof nav.mediaDevices?.getUserMedia === "function";
}

/** Rear camera, near the size the upload pipeline keeps anyway (1920 max). */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
};

export type Turn = 0 | 90 | 180 | 270;

/**
 * Anticlockwise turn needed to make a frame upright. The installed app is
 * locked to portrait, so with the phone held sideways the frame arrives on
 * its side. `x`/`y` are gravity readings from devicemotion (Android sign: the
 * edge pointing up reads positive); `screenAngle` is how far the browser has
 * already rotated. Phone flat or unclear: no turn.
 */
export function uprightTurn(x: number | null, y: number | null, screenAngle: number): Turn {
  if (x === null || y === null) return 0;
  const sideways = Math.abs(x) > 5 && Math.abs(x) > Math.abs(y) * 1.3;
  const upright = Math.abs(y) > 5 && Math.abs(y) > Math.abs(x) * 1.3;
  if (!sideways && !upright) return 0;
  const held = sideways ? (x > 0 ? 90 : 270) : y > 0 ? 0 : 180;
  return ((((held - screenAngle) % 360) + 360) % 360) as Turn;
}

/** Save the current video frame as an upright JPEG. Throws if it can't. */
export async function captureFrame(video: HTMLVideoElement, turn: Turn, name: string): Promise<File> {
  const { width, height } = fitWithin(video.videoWidth, video.videoHeight);
  if (!width || !height) throw new Error("Camera has no picture yet");
  const swap = turn === 90 || turn === 270;
  const canvas = document.createElement("canvas");
  canvas.width = swap ? height : width;
  canvas.height = swap ? width : height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((-turn * Math.PI) / 180);
    ctx.drawImage(video, -width / 2, -height / 2, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", CAPTURE_JPEG_QUALITY),
    );
    // Some mobile browsers return a 0-byte Blob under memory pressure.
    if (!blob || blob.size === 0) throw new Error("Empty photo");
    return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
