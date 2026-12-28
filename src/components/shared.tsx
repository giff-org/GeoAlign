import { useState } from 'react';
import { Globe2, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Util, providers, t, i18n, change, coords, rpc, output, patternKindName, type Point, type Settings } from '@/lib/guard';
import '@/styles/globals.css';

export function Choice({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="bg-white min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function Brand() {
  return (
    <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
      <img className="size-8" src="images/pin_128.png" alt="" />
      {t('extensionName')}
    </h1>
  );
}
export function RegionalSummary({ point }: { point: Point }) {
  const { timeZone, locale } = Util.regionalFor(point);
  return timeZone || locale ? (
    <small className="block">
      {timeZone || t('regionalBrowser')} · {locale || t('regionalBrowser')}
    </small>
  ) : null;
}

export function PatternKindBadge({
  pattern,
  st,
  isSiteRule = false,
}: {
  pattern: string;
  st?: Settings;
  isSiteRule?: boolean;
}) {
  const kind = Util.classifyPattern(pattern);
  const dnrSupported = Util.isDnrCompatiblePattern(pattern) && !st?.dnrUnsupportedPatterns?.includes(pattern);
  const dnrPartial = dnrSupported && isSiteRule && st?.ruleMode === 'whitelist' && Boolean(st?.dnrPartialPatterns?.includes(pattern));
  return (
    <>
      <Badge variant="secondary" className="shrink-0 font-normal text-[11px] px-1.5 py-0">
        {patternKindName(kind)}
      </Badge>
      {!dnrSupported && (
        <Badge className="shrink-0 font-normal text-[11px] px-1.5 py-0 bg-amber-100 text-amber-900 hover:bg-amber-100">
          {t('patternGeoOnly')}
        </Badge>
      )}
      {dnrPartial && (
        <Badge className="shrink-0 font-normal text-[11px] px-1.5 py-0 bg-amber-100 text-amber-900 hover:bg-amber-100">
          {t('patternPartialHeader')}
        </Badge>
      )}
    </>
  );
}

export function Status({ st, domain = '', target }: { st: Settings; domain?: string; target?: string }) {
  const evalTarget = target ?? domain;
  const p = Util.resolveEffectivePolicy(st, evalTarget);
  const Icon = p.isProtected ? ShieldCheck : ShieldOff;
  const statusKey = st.paused
    ? 'statusPaused'
    : p.bypassedByMode === 'blacklist'
      ? 'statusBlacklistBypassed'
      : p.bypassedByMode === 'whitelist'
        ? 'statusWhitelistBypassed'
        : p.isProtected
          ? 'statusActive'
          : evalTarget && p.matchedDomain
            ? 'statusWhitelist'
            : 'statusRealExposed';
  const scopeLabel = evalTarget
    ? p.bypassedByMode === 'blacklist'
      ? p.matchedFilterPattern
      : p.bypassedByMode === 'whitelist'
        ? t('ruleModeWhitelist')
        : p.matchedDomain || p.matchedFilterPattern || t('statusGlobalBadge')
    : t('scopeGlobal');
  return (
    <div aria-live="polite" className="min-w-0 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Badge
          className={
            p.isProtected
              ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-100'
              : 'bg-amber-100 text-amber-900 hover:bg-amber-100'
          }
        >
          <Icon className="mr-1 size-4" />
          {t(statusKey)}
        </Badge>
        <small>{scopeLabel}</small>
      </div>
      <strong className="block text-lg tracking-tight tabular-nums">{output(st, p)}</strong>
      {p.effectiveMode === 'fixed' && <RegionalSummary point={{ ...p.fixedPos, regional: p.regional }} />}
    </div>
  );
}
export function Pause({ st }: { st: Settings }) {
  return (
    <Button variant="outline" size="sm" onClick={() => change('setPaused', !st.paused)}>
      {t(st.paused ? 'resumeLocation' : 'pause')}
    </Button>
  );
}
type Result = Point & { timezone?: string; city?: string; country: string; ip: string; providerLabel: string };
export function IP({
  apply,
  open = false,
  disabled = false,
}: {
  apply: (p: Point, name: string) => void;
  open?: boolean;
  disabled?: boolean;
}) {
  const [provider, setProvider] = useState('ipwho');
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function lookup() {
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      setResult(await rpc<Result>('lookupIp', provider, i18n.language));
    } catch {
      setError(t('queryFailed'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details open={open} className={open ? undefined : 'border-t pt-3'}>
      <summary className="cursor-pointer font-medium">
        <Globe2 className="inline size-4 mx-1" />
        {t('currentIPQuick')}
      </summary>
      <p className="my-2">{t('privacyIP')}</p>
      <div className="flex gap-2">
        <Choice
          label={t('source')}
          value={provider}
          onChange={(v) => {
            setProvider(v);
            setResult(undefined);
          }}
          items={Object.entries(providers)}
        />
        <Button disabled={busy || disabled} onClick={lookup}>
          {busy ? '…' : t('queryCurrentIP')}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && !busy && (
        <div className="mt-2 space-y-2">
          <p>
            {result.providerLabel} · {result.ip} · {result.city} {result.country}
            <br />
            {coords(result)}
            <small className="block">
              {t('zoneProvider')} · {typeof result.timezone === 'string' ? result.timezone : t('zoneUnavailable')}
            </small>
            <RegionalSummary point={result} />
            <small className="block">{t('regionalPreview')}</small>
          </p>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() =>
              apply(
                { latitude: result.latitude, longitude: result.longitude, ipProfile: result.ipProfile },
                result.city || result.country || result.providerLabel,
              )
            }
          >
            {t('applyFixed')}
          </Button>
        </div>
      )}
    </details>
  );
}
