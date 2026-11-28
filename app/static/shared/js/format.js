import { CONFIG } from "./config.js";

const TZ = CONFIG.timeZone;

const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const partsFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const longPartsFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  weekday: "long",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const weekdayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short" });

const hourFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hour: "numeric",
  hourCycle: "h23",
});

export function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatTime(value) {
  const date = toDate(value);
  return date ? timeFmt.format(date) : "—";
}

function partsMap(date, formatter) {
  const map = {};
  for (const part of formatter.formatToParts(date)) map[part.type] = part.value;
  return map;
}

/** "Wed 18 Nov 2026" */
export function formatDate(value) {
  const date = toDate(value);
  if (!date) return "—";
  const p = partsMap(date, partsFmt);
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
}

/** "Wednesday 18 Nov 2026" */
export function formatLongDate(value) {
  const date = toDate(value);
  if (!date) return "—";
  const p = partsMap(date, longPartsFmt);
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
}

export function dayKey(value) {
  const date = toDate(value);
  return date ? dayKeyFmt.format(date) : "";
}

function relativeDayLabel(date) {
  const key = dayKey(date);
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86400000));
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return weekdayFmt.format(date);
}

/** "Today, 8:04 AM" — used in session lists. */
export function formatWhen(value) {
  const date = toDate(value);
  if (!date) return "—";
  return `${relativeDayLabel(date)}, ${timeFmt.format(date)}`;
}

export function isToday(value) {
  return dayKey(value) === dayKey(new Date());
}

export function greeting(value = new Date()) {
  const date = toDate(value) || new Date();
  const hour = Number(partsMap(date, hourFmt).hour);
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** 252 -> "04:12" */
export function clockFromSeconds(totalSeconds) {
  const safe = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function initials(name) {
  const words = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
}

export function plural(count, singular, pluralWord) {
  return Number(count) === 1 ? singular : pluralWord || `${singular}s`;
}

export function percent(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number)}%` : "—";
}

export function firstName(fullName) {
  const trimmed = String(fullName || "").trim();
  return trimmed.split(/\s+/)[0] || "";
}
