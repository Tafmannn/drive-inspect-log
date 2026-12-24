/** In-app camera: used on Android so the page never leaves the foreground. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const log = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logClientEvent: log }));

import { useInAppCamera } from "@/hooks/useInAppCamera";
import { shouldUseInAppCamera, uprightTurn } from "@/lib/inAppCamera";

const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
const onFile = vi.fn();
const stopTrack = vi.fn();
const getUserMedia = vi.fn();
const stream = () => ({ getTracks: () => [{ stop: stopTrack }], getVideoTracks: () => [{ getCapabilities: () => ({}) }] });

function Harness() {
  const { intercept, camera } = useInAppCamera("Phone camera");
  return (
    <>
      <label htmlFor="p">Capture</label>
      <input id="p" type="file" onClick={intercept("Driver Side", onFile)} />
      {camera}
    </>
  );
}
const setUa = (ua: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);

beforeEach(() => {
  vi.clearAllMocks();
  getUserMedia.mockImplementation(async () => stream());
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1440);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(1920);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    { translate() {}, rotate() {}, drawImage() {} } as unknown as RenderingContext as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob(["jpeg"], { type: "image/jpeg" })));
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

const openCamera = async () => {
  render(<Harness />);
  fireEvent.click(screen.getByText("Capture"));
  await act(async () => {});
};

describe("in-app camera", () => {
  it("is for Android with camera support only", () => {
    const md = { getUserMedia } as unknown as MediaDevices;
    expect(shouldUseInAppCamera({ userAgent: ANDROID, mediaDevices: md })).toBe(true);
    expect(shouldUseInAppCamera({ userAgent: IPHONE, mediaDevices: md })).toBe(false);
    expect(shouldUseInAppCamera({ userAgent: ANDROID })).toBe(false);
  });

  it("leaves the iPhone camera alone", async () => {
    setUa(IPHONE);
    await openCamera();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("takes the photo in the page, hands it over and releases the camera", async () => {
    setUa(ANDROID);
    await openCamera();
    const shutter = screen.getByRole("button", { name: "Take photo" });
    expect(shutter).toBeDisabled();
    fireEvent.playing(document.querySelector("video")!);
    fireEvent.click(shutter);
    await waitFor(() => expect(onFile).toHaveBeenCalledTimes(1));
    expect(onFile.mock.calls[0][0]).toMatchObject({ type: "image/jpeg", size: 4 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(stopTrack).toHaveBeenCalled();
  });

  it("keeps the camera open when a photo comes back empty", async () => {
    setUa(ANDROID);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob([])));
    await openCamera();
    fireEvent.playing(document.querySelector("video")!);
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/did not save/);
    expect(onFile).not.toHaveBeenCalled();
  });

  it("explains a blocked camera and still offers the phone camera", async () => {
    setUa(ANDROID);
    getUserMedia.mockRejectedValue(new DOMException("no", "NotAllowedError"));
    await openCamera();
    expect(screen.getByRole("alert")).toHaveTextContent(/access is blocked/);
    expect(log).toHaveBeenCalledWith("in_app_camera_unavailable", "warn", expect.anything());
    const native = vi.fn((e: Event) => e.defaultPrevented);
    document.addEventListener("click", (e) => { if (e.target === document.getElementById("p")) native(e); }, { once: false });
    fireEvent.click(screen.getByRole("button", { name: "Phone camera" }));
    expect(native).toHaveReturnedWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("uprightTurn", () => {
  it("turns sideways shots upright when the screen is locked to portrait", () => {
    expect(uprightTurn(0, 9.8, 0)).toBe(0);
    expect(uprightTurn(9.8, 0, 0)).toBe(90);
    expect(uprightTurn(-9.8, 0, 0)).toBe(270);
  });
  it("does nothing if the browser already rotated, or the phone is flat", () => {
    expect(uprightTurn(9.8, 0, 90)).toBe(0);
    expect(uprightTurn(-9.8, 0, 270)).toBe(0);
    expect(uprightTurn(1, 1, 0)).toBe(0);
    expect(uprightTurn(null, null, 0)).toBe(0);
  });
});
