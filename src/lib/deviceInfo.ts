// Which phone and browser a client log came from. Type, model and versions
// only: no serial number, advertising id, IP address or location.

export interface DeviceInfo {
  /** e.g. "Samsung SM-S911B", "iPhone", "Android phone", "Computer". */
  device: string;
  /** e.g. "Android 14", "iOS 18.2". */
  os: string;
  /** e.g. "Samsung Internet 27.0", "Chrome 143", "Safari 18.2". */
  browser: string;
  /** Opened from a home screen icon rather than a browser tab. */
  installed: boolean;
}

/** Real model and OS version, which Android browsers now hide from the user agent. */
interface Hints { model?: string; platformVersion?: string }

const BROWSERS: [RegExp, string][] = [
  [/SamsungBrowser\/(\d+(?:\.\d+)?)/, "Samsung Internet"],
  [/(?:EdgA|EdgiOS|Edg)\/(\d+)/, "Edge"],
  [/(?:OPR|OPT)\/(\d+)/, "Opera"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"],
  [/; wv\).*Chrome\/(\d+)/, "Android in-app browser"],
  [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"],
  [/Version\/(\d+(?:\.\d+)?).*Safari\//, "Safari"],
];

export function describeDevice(ua: string, hints: Hints = {}, touchPoints = 0): Omit<DeviceInfo, "installed"> {
  const hit = BROWSERS.map(([re, name]) => ({ name, m: re.exec(ua) })).find((b) => b.m);
  // An iPad says it is a Mac, but Macs have no touch screen.
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  const ios = ipad || /iPhone|iPod/.test(ua);
  // An app opened from the iPhone home screen leaves Safari's name out.
  const browser = hit ? `${hit.name} ${hit.m![1]}` : ios ? "Safari" : "unknown";

  if (ios) {
    const v = /OS (\d+[_\d]*) like Mac/.exec(ua)?.[1].replace(/_/g, ".");
    return { device: ipad ? "iPad" : "iPhone", os: v ? `iOS ${v}` : "iOS", browser };
  }
  if (/Android/.test(ua)) {
    const [, version, uaModel] = /Android (\d+[.\d]*)(?:; ([^;)]+))?/.exec(ua) ?? [];
    // "K" is the placeholder browsers send instead of the model.
    const model = (hints.model || (uaModel && uaModel.trim() !== "K" ? uaModel : "")).replace(/ Build\/.*/, "").replace(/^SAMSUNG /i, "").trim().slice(0, 40);
    const os = hints.platformVersion?.replace(/(\.0)+$/, "") || (uaModel?.trim() === "K" ? "" : version);
    return {
      device: !model ? "Android phone" : /^(SM|GT)-/.test(model) ? `Samsung ${model}` : model,
      os: os ? `Android ${os}` : "Android",
      browser,
    };
  }
  const os = /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "unknown";
  return { device: "Computer", os, browser };
}

type UaData = { getHighEntropyValues?: (keys: string[]) => Promise<Hints> };
let cached: Promise<DeviceInfo | null> | null = null;

async function read(): Promise<DeviceInfo | null> {
  if (typeof navigator === "undefined" || typeof window === "undefined") return null;
  let hints: Hints = {};
  try {
    const data = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
    // Never hold up a log for this.
    hints = (await Promise.race([
      data?.getHighEntropyValues?.(["model", "platformVersion"]),
      new Promise<undefined>((r) => setTimeout(r, 500)),
    ])) ?? {};
  } catch { /* the user agent alone still names the phone type and browser */ }
  return {
    ...describeDevice(navigator.userAgent, hints, navigator.maxTouchPoints),
    installed: window.matchMedia?.("(display-mode: standalone)")?.matches === true
      || (navigator as Navigator & { standalone?: boolean }).standalone === true,
  };
}

/** Read once per app start. Never rejects. */
export function getDeviceInfo(): Promise<DeviceInfo | null> {
  return (cached ??= read().catch(() => null));
}

/** One line for the error feed, or null for logs from before this was recorded. */
export function deviceLine(context: unknown): string | null {
  const d = (context as { device?: Partial<DeviceInfo> } | null)?.device;
  if (!d || typeof d !== "object" || !d.device) return null;
  return [d.device, d.os, d.browser, d.installed ? "home screen app" : "browser tab"].filter(Boolean).join(" · ");
}
