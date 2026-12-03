import { nyInstant } from "./shows.ts";

/** A single showtime, shared by both menu styles. Off keeps the time for later. */
export type MenuCountdown = { on: boolean; startsAt: string };
export const DEFAULT_MENU_COUNTDOWN: MenuCountdown = { on: false, startsAt: "" };

const object = (raw: unknown): raw is Record<string, unknown> => Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Require an explicit offset, then keep one unambiguous UTC representation. */
function instant(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(raw);
  if (!match || !calendarDate(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59) return "";
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return "";
  const canonical = date.toISOString();
  return /^\d{4}-/.test(canonical) ? canonical : "";
}

/** Tolerant when loading old or manually edited records; invalid times never run. */
export function readMenuCountdown(raw: unknown): MenuCountdown {
  if (!object(raw)) return { ...DEFAULT_MENU_COUNTDOWN };
  const startsAt = instant(raw.startsAt);
  return { on: raw.on === true && Boolean(startsAt), startsAt };
}

export function validateMenuCountdown(raw: unknown): { countdown: MenuCountdown } | { error: string } {
  if (!object(raw) || !Object.hasOwn(raw, "on") || !Object.hasOwn(raw, "startsAt")
    || typeof raw.on !== "boolean" || typeof raw.startsAt !== "string"
    || Object.keys(raw).some((key) => key !== "on" && key !== "startsAt")) {
    return { error: "The showtime countdown didn't come through. Reload and try again." };
  }
  const startsAt = instant(raw.startsAt);
  if (raw.startsAt && !startsAt || raw.on && !startsAt) {
    return { error: "Set a valid show date and time before turning on the countdown." };
  }
  return { countdown: { on: raw.on, startsAt } };
}

/** Form fields always show New York time, whatever timezone the host's phone uses. */
export function menuCountdownLocal(startsAt: string): { date: string; time: string } {
  const parsed = instant(startsAt);
  if (!parsed) return { date: "", time: "" };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(parsed));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

/** Reject impossible calendar dates and local times skipped by daylight saving. */
export function menuCountdownAt(date: string, time: string): string | null {
  if (!calendarDate(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const result = nyInstant(date, time);
  if (!result) return null;
  const startsAt = result.toISOString();
  const local = menuCountdownLocal(startsAt);
  return local.date === date && local.time === time ? startsAt : null;
}

/** Never announces showtime early, goes negative, or rolls on to another day. */
export function menuCountdownText(startsAt: string, now: number): string {
  const parsed = instant(startsAt);
  if (!parsed || !Number.isFinite(now)) return "--:--:--";
  const seconds = Math.max(0, Math.ceil((Date.parse(parsed) - now) / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}
