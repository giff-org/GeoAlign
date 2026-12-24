import { useState } from 'react';
import { RotateCw } from 'lucide-react';
import { levels, modeName, PlanarLaplace, t, change, type Settings, type Level } from '@/lib/guard';
import { formatCacheMinutes } from '@/lib/utils';
import { Button } from './ui/button';
import { Slider } from './ui/slider';

export function Noise({ st, level }: { st: Settings; level: Level }) {
  const [radius, setRadius] = useState(st.levels[level].radius);
  const [minutes, setMinutes] = useState(st.levels[level].cacheTime);
  const [cleared, setClear] = useState(false);
  const accuracy = Math.round(new PlanarLaplace().alphaDeltaAccuracy(st.epsilon / radius, 0.9));
  return (
    <section className="panel">
      <div className="space-y-1.5">
        <h2>{t('privacyTitle', [modeName(level)])}</h2>
        <p className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-700">
          {t('noiseRealBasisNote')}
        </p>
      </div>
      <div className="grid gap-2">
        {levels.map((m, i) => (
          <button
            className="pick"
            key={m}
            aria-pressed={level === m}
            onClick={() => change('setGlobalProfile', { mode: m })}
          >
            <span className="row font-semibold">
              {modeName(m)}
              <span className="tabular-nums">{st.levels[m].radius} m</span>
            </span>
            <small>{t(['noiseLowScene', 'noiseMediumScene', 'noiseHighScene'][i])}</small>
          </button>
        ))}
      </div>
      <div className="row">
        {t('protectionLabel')}
        <b>{radius} m</b>
      </div>
      <Slider
        aria-label={t('protectionLabel')}
        value={[radius]}
        min={40}
        max={10000}
        step={10}
        onValueChange={([v]) => setRadius(v)}
        onValueCommit={([v]) => change('saveLevel', level, v, minutes)}
      />
      <div className="row">
        {t('accuracyArea')}
        <b>{accuracy} m</b>
      </div>
      <div className="row">
        {t('cacheLabel')}
        <b>{formatCacheMinutes(minutes, t)}</b>
      </div>
      <Slider
        aria-label={t('cacheLabel')}
        value={[minutes]}
        min={0}
        max={1440}
        onValueChange={([v]) => setMinutes(v)}
        onValueCommit={([v]) => change('saveLevel', level, radius, v)}
      />
      <Button
        className="w-full"
        variant="outline"
        onClick={async () => setClear(await change('clearLevelCache', level))}
      >
        <RotateCw />
        {t('refreshFakeCache')}
      </Button>
      {cleared && <p role="status">{t('cacheDeleted')}</p>}
    </section>
  );
}
