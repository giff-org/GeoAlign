import { useState } from 'react';
import { RotateCw } from 'lucide-react';
import { levels, modeName, PlanarLaplace, t, change, type Settings, type Level } from '@/lib/guard';
import { formatCacheMinutes } from '@/lib/utils';
import { Button } from './ui/button';
import { Slider } from './ui/slider';
import { MapView } from './Map';

export function Noise({ st, level }: { st: Settings; level: Level }) {
  const [radius, setRadius] = useState(st.levels[level].radius);
  const [minutes, setMinutes] = useState(st.levels[level].cacheTime);
  const [cleared, setClear] = useState(false);
  const accuracy = Math.round(new PlanarLaplace().alphaDeltaAccuracy(st.epsilon / radius, 0.9));
  return (
    <div className="split">
      <section className="panel">
        <h2>{t('privacyTitle', [modeName(level)])}</h2>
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
        <Button className="w-full" variant="outline" onClick={async () => setClear(await change('clearLevelCache', level))}>
          <RotateCw />
          {t('refreshFakeCache')}
        </Button>
        {cleared && <p role="status">{t('cacheDeleted')}</p>}
      </section>
      <section className="panel flex flex-col">
        <div className="row flex-wrap">
          <h2>{t('radiusPreview')}</h2>
          <small>{t('previewOnly')}</small>
        </div>
        <div className="flex-1 min-h-80 grid">
          <MapView point={st.fixedPos} radius={radius} accuracy={accuracy} />
        </div>
        <div className="row flex-wrap font-medium">
          <span className="text-red-700">
            {t('protectionArea')} · {radius} m
          </span>
          <span className="text-blue-700">
            {t('accuracyArea')} · {accuracy} m
          </span>
        </div>
      </section>
    </div>
  );
}
