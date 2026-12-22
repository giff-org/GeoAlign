import { useEffect, useState } from 'react';
import { Clock3, History, Trash2 } from 'lucide-react';
import { change, coords, i18n, levels, modeName, t, type Mode, type Point, type Settings } from '@/lib/guard';
import { Button } from './ui/button';
import { Badge } from './ui/badge';

type Entry = {
  time: number;
  domain: string;
  mode: Mode;
  paused: boolean;
  scope: 'site' | 'global';
  success: boolean;
  coords?: Point;
};
type LogChange = (changes: { requestLog?: { newValue?: Entry[] } }) => void;
declare const chrome: {
  storage: {
    session: {
      get(key: string): Promise<{ requestLog?: Entry[] }>;
      onChanged: { addListener(fn: LogChange): void; removeListener(fn: LogChange): void };
    };
  };
};

function Cache({ st }: { st: Settings }) {
  const [now, setNow] = useState(Date.now);
  // The clock drives only the display. Expiry is determined by the original cache epoch.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="panel">
      <div className="row flex-wrap">
        <h2 className="flex items-center gap-2">
          <Clock3 size={18} />
          {t('noiseCache')}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          disabled={!levels.some((level) => st.cachedPos[level])}
          onClick={() => change('clearCache')}
        >
          {t('clearCaches')}
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {levels.map((level) => {
          const entry = st.cachedPos[level];
          const { cacheTime, radius } = st.levels[level];
          const seconds = entry
            ? Math.max(0, Math.ceil((cacheTime * 60000 - Math.max(0, now - entry.epoch)) / 1000))
            : 0;
          const remaining = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
          return (
            <div key={level} className="rounded-lg border p-3">
              <div className="row">
                <b>
                  {modeName(level)} · {radius} m
                </b>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!entry}
                  aria-label={t('clearOne') + ' ' + modeName(level)}
                  onClick={() => change('clearLevelCache', level)}
                >
                  {t('clearOne')}
                </Button>
              </div>
              <span className={seconds ? 'text-emerald-800 tabular-nums' : 'text-muted-foreground'}>
                {cacheTime === 0
                  ? t('dontCache')
                  : !entry
                    ? t('cacheEmpty')
                    : seconds
                      ? t('cacheRemaining', [remaining])
                      : t('cacheExpired')}
              </span>
            </div>
          );
        })}
      </div>
      <p>{t('cacheHint')}</p>
    </section>
  );
}

function RequestLog() {
  const [rows, setRows] = useState<Entry[]>([]);
  useEffect(() => {
    let initial = true;
    const session = chrome.storage.session;
    const update: LogChange = (changes) => {
      if (changes.requestLog) {
        initial = false;
        setRows(changes.requestLog.newValue ?? []);
      }
    };
    session.onChanged.addListener(update);
    session.get('requestLog').then((data) => {
      if (initial) setRows(data.requestLog ?? []);
    });
    return () => {
      initial = false;
      session.onChanged.removeListener(update);
    };
  }, []);
  const date = new Intl.DateTimeFormat(i18n.language.replace('_', '-'), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return (
    <section className="panel">
      <div className="row flex-wrap">
        <h2 className="flex items-center gap-2">
          <History size={18} />
          {t('requestLog')}
          <Badge variant="secondary">{rows.length} / 50</Badge>
        </h2>
        <Button variant="ghost" size="sm" disabled={!rows.length} onClick={() => change('clearRequestLog')}>
          <Trash2 />
          {t('clearLog')}
        </Button>
      </div>
      <p>{t('logHint')}</p>
      {!rows.length ? (
        <p className="py-6 text-center border-t">{t('noRequests')}</p>
      ) : (
        <ol className="divide-y border-t">
          {rows.map((row, index) => (
            <li key={index} className="grid gap-1 py-3 md:grid-cols-[1.3fr_1fr_1fr] items-center">
              <div className="min-w-0">
                <b>{row.domain}</b>
                <small className="block tabular-nums">{date.format(row.time)}</small>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{t(row.scope === 'site' ? 'statusSiteRuleBadge' : 'scopeGlobal')}</Badge>
                {row.paused ? t('statusPaused') : modeName(row.mode)}
              </div>
              <span className="tabular-nums md:text-right">
                {!row.success ? t('requestFailed') : row.coords ? coords(row.coords) : t('realHidden')}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
export function Activity({ st }: { st: Settings }) {
  return (
    <div className="space-y-5">
      <Cache st={st} />
      <RequestLog />
    </div>
  );
}
