import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCoord(lat: number, lng: number, digits = 5): string {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return '0.00000, 0.00000';
  return `${la.toFixed(digits)}, ${lo.toFixed(digits)}`;
}

export function formatCacheMinutes(minutes: number, t: (key: string, args?: unknown[]) => string): string {
  if (!minutes || minutes <= 0) return t('dontCache');
  if (minutes < 60) {
    return `${minutes} ${t(minutes === 1 ? 'minute' : 'minutes')}`;
  }
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} ${t(hours === 1 ? 'hour' : 'hours')}`;
}
