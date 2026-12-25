/** Addresses and small constants the Super Admin pages share. */
import type { Tone } from "./orgHealth";

export const inPlatform = (pathname: string) => /^\/(control\/)?super-admin(\/|$)/.test(pathname);
export const orgHref = (id: string) => `/super-admin/orgs/${id}`;
export const TONE: Record<Tone, string> = { danger: "text-destructive", warning: "text-warning", success: "text-success", muted: "text-muted-foreground" };
export type Which = "all" | "key";
export const CHANGE_CHOICES: readonly (readonly [Which, string])[] = [["all", "All"], ["key", "Access and money"]];
