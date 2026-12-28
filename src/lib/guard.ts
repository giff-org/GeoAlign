import { useEffect, useState } from 'react';
import { formatCoord } from './utils';

export const providers = { ipwho: 'ipwho.is', geojs: 'GeoJS', ipinfo: 'IPinfo' };
export type Regional = { timeZone?: string | null; locale?: string | null };
export type Point = {
  regional?: Regional;
  latitude: number;
  longitude: number;
  ipProfile?: Regional & {
    countryCode?: string;
    providerTimeZone?: string;
    provider: keyof typeof providers;
    region: string;
    fetchedAt: string;
  };
};
export type CardPoint = Point & { id: string; name: string };
export const levels = ['low', 'medium', 'high'] as const;
export type Level = (typeof levels)[number];
export type Mode = Level | 'real' | 'fixed';
export const ruleModes = ['global', 'blacklist', 'whitelist'] as const;
export type RuleMode = (typeof ruleModes)[number];
export type PatternKind = 'domain' | 'ip' | 'cidr' | 'wildcard' | 'regex';
export type Rule = { mode: Mode; bookmarkId?: string; fixedPos?: Point };
export type Settings = {
  language: string;
  paused: boolean;
  defaultLevel: Mode;
  ruleMode: RuleMode;
  blacklistPatterns: string[];
  whitelistPatterns: string[];
  dnrUnsupportedPatterns?: string[];
  dnrPartialPatterns?: string[];
  fixedPos: Point;
  activeBookmarkId: string | null;
  savedFixedPositions: CardPoint[];
  levels: Record<Level, { radius: number; cacheTime: number }>;
  cachedPos: Partial<Record<Level, { epoch: number }>>;
  fixedPosNoAPI: boolean;
  updateAccuracy: boolean;
  hideIcon: boolean;
  epsilon: number;
};
export type Tab = { domain: string; url?: string; isWebPage?: boolean; tabId: number | null; apiCalls?: number };
type Policy = {
  effectiveMode: Mode;
  configuredMode: Mode;
  ruleMode: RuleMode;
  matchedFilterPattern: string;
  bypassedByMode: 'blacklist' | 'whitelist' | 'security' | null;
  regional: Regional;
  exitTimeZone?: string;
  fixedPos: Point;
  bookmark?: CardPoint;
  matchedDomain: string;
  isProtected: boolean;
};
declare global {
  interface Window {
    LocationGuardI18n: {
      init: (lang: string) => Promise<void>;
      t: (key: string, args?: unknown[]) => string;
      language: string;
    };
    LocationGuard: {
      Browser: {
        init: (name: string) => void;
        storage: { get: () => Promise<Settings> };
        rpc: { call: (tab: number | null, method: string, args: unknown[]) => Promise<unknown> };
        gui: {
          getActiveTabContext: (id: number | null) => Promise<Tab>;
          reloadTab: (id: number | null) => Promise<boolean>;
          showPage: (name: string) => void;
          refreshAllIcons: () => Promise<void>;
        };
      };
      Util: {
        DEFAULT_BLACKLIST_PATTERNS: string[];
        regionalFor: (point: Point) => Regional;
        classifyPattern: (pattern: string) => PatternKind;
        isDnrCompatiblePattern: (pattern: string) => boolean;
        parseTarget: (urlOrDomain: string) => unknown;
        matchPattern: (pattern: string, targetOrUrl: unknown) => boolean;
        findAllMatchingPatterns: (patterns: string[], targetOrUrl: unknown) => string[];
        formatPatternList: (patterns: string[]) => string[];
        suggestPatternsForHost: (urlOrDomain: string) => string[];
        getMergedDomainRules: (st: Settings) => Record<string, Rule>;
        resolveEffectivePolicy: (st: Settings, domain: string) => Policy;
      };
      PlanarLaplace: new () => { alphaDeltaAccuracy: (epsilon: number, probability: number) => number };
    };
  }
}
declare const chrome: {
  storage: {
    local: { onChanged: { addListener: (fn: () => void) => void; removeListener: (fn: () => void) => void } };
  };
};
export const { Browser, Util, PlanarLaplace } = window.LocationGuard;
export const i18n = window.LocationGuardI18n;
export const t = i18n.t;
export const coords = (p: Point) => formatCoord(p.latitude, p.longitude);
export const modeName = (m: Mode) => t(m === 'fixed' ? 'modeFixedTitle' : m === 'real' ? 'modeRealTitle' : m);
export const ruleModeName = (m: RuleMode) =>
  t(m === 'blacklist' ? 'ruleModeBlacklist' : m === 'whitelist' ? 'ruleModeWhitelist' : 'ruleModeGlobal');
export const patternKindName = (kind: PatternKind) =>
  t(
    kind === 'ip'
      ? 'patternTypeIp'
      : kind === 'cidr'
        ? 'patternTypeCidr'
        : kind === 'wildcard'
          ? 'patternTypeWildcard'
          : kind === 'regex'
            ? 'patternTypeRegex'
            : 'patternTypeDomain',
  );
export const profile = (mode: Mode, bookmarkId?: string): Rule => ({ mode, bookmarkId });
export function output(st: Settings, p: Policy) {
  const mode = p.effectiveMode;
  if (mode === 'fixed') return [p.bookmark?.name, coords(p.fixedPos)].filter(Boolean).join(' · ');
  if (mode === 'real') return modeName(mode);
  return [t('modeNoiseTitle'), modeName(mode), st.levels[mode].radius + ' m'].join(' · ');
}

// Storage events also cover edits made in another workspace or toolbar popup.
export function useSettings() {
  const [state, set] = useState<Settings>();
  useEffect(() => {
    let current = 0,
      language = '';
    async function refresh() {
      const request = ++current;
      const next = await Browser.storage.get();
      if (request !== current) return;
      if (language !== next.language) {
        await i18n.init(next.language);
        if (request !== current) return;
        document.documentElement.lang = i18n.language.replace('_', '-');
        language = next.language;
      }
      set(next);
    }
    chrome.storage.local.onChanged.addListener(refresh);
    refresh();
    return () => {
      current++;
      chrome.storage.local.onChanged.removeListener(refresh);
    };
  }, []);
  return state;
}

export async function rpc<T = void>(method: string, ...args: unknown[]): Promise<T> {
  const response = await Browser.rpc.call(null, method, args);
  if (response && typeof response === 'object' && 'error' in response) throw new Error(t(String(response.error)));
  return response as T;
}

export async function change(method: string, ...args: unknown[]) {
  try {
    await rpc(method, ...args);
    if (!['clearRequestLog', 'clearCache', 'clearLevelCache'].includes(method)) void Browser.gui.refreshAllIcons();
    return true;
  } catch (error) {
    alert((error as Error).message);
    return false;
  }
}
