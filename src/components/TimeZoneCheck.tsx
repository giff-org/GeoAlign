import { useEffect, useState } from 'react';
import { Browser, Util, t, type Settings } from '@/lib/guard';

type Reading = { zone: string; initial: string; offset: number };
function zoneOffset(zone: string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts();
  const name = parts.find((p) => p.type === 'timeZoneName')?.value;
  return name === 'GMT' ? 'UTC+00:00' : name?.replace('GMT', 'UTC');
}
function label(zone: string) {
  return zone + ' (' + zoneOffset(zone) + ')';
}

// The workspace tests its global policy in a local frame. The popup asks the
// current page's MAIN world so an extension-origin clock is never shown as the site's.
export function TimeZoneCheck({ st, domain = '', tabId }: { st: Settings; domain?: string; tabId?: number }) {
  const policy = Util.resolveEffectivePolicy(st, domain);
  const regional = JSON.stringify(policy.regional);
  const expected = policy.regional.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ip = policy.exitTimeZone;
  const [reading, setReading] = useState<Reading>();
  useEffect(() => {
    let live = true;
    setReading(undefined);
    if (tabId !== undefined) {
      Browser.rpc
        .call(tabId, 'readTimeZone', [])
        .then((value) => {
          if (live && value && typeof value === 'object' && 'zone' in value) setReading(value as Reading);
        })
        .catch(() => {
          /* A closed or restricted tab has no page reading. */
        });
      return () => {
        live = false;
      };
    }
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.onload = () => {
      const view = frame.contentWindow as (Window & typeof globalThis) | null;
      if (!live || !view) return;
      view.dispatchEvent(new view.CustomEvent('geoalign-regional', { detail: regional }));
      const zone = view.Intl.DateTimeFormat().resolvedOptions().timeZone;
      setReading({ zone, initial: zone, offset: new view.Date().getTimezoneOffset() });
    };
    frame.src = 'js/regional-test.html';
    document.body.append(frame);
    return () => {
      live = false;
      frame.remove();
    };
  }, [tabId, regional]);
  const mismatch = reading && (reading.zone !== expected || offsetText(reading.offset) !== zoneOffset(expected));
  return (
    <div className="space-y-1 rounded-md border bg-white p-3 text-xs">
      <h3 className="font-semibold">{t('zoneCheck')}</h3>
      <dl className="grid gap-y-1 sm:grid-cols-[auto_1fr] sm:gap-x-3">
        <dt className="text-muted-foreground">{t(tabId === undefined ? 'zoneTest' : 'zonePage')}</dt>
        <dd>{reading ? reading.zone + ' (' + offsetText(reading.offset) + ')' : t('zoneUnavailable')}</dd>
        <dt className="text-muted-foreground">{t('zoneConfig')}</dt>
        <dd>{label(expected)}</dd>
        <dt className="text-muted-foreground">{t('zoneExit')}</dt>
        <dd>{ip ? label(ip) : t('zoneUnavailable')}</dd>
      </dl>
      {mismatch && <p className="text-amber-800">{t('zoneMismatch')}</p>}
      {reading && !mismatch && reading.initial !== reading.zone && (
        <p className="text-amber-800">{t('zoneInitial', [reading.initial])}</p>
      )}
      {ip && new Intl.DateTimeFormat('en', { timeZone: ip }).resolvedOptions().timeZone !== expected && (
        <p className="text-amber-800">{t('zoneOverride')}</p>
      )}
      <small className="block">{t('zoneSource')}</small>
    </div>
  );
}
function offsetText(minutes: number) {
  const abs = Math.abs(minutes);
  return (
    'UTC' +
    (minutes > 0 ? '-' : '+') +
    String(Math.floor(abs / 60)).padStart(2, '0') +
    ':' +
    String(abs % 60).padStart(2, '0')
  );
}
