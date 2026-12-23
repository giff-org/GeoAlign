import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { Crosshair, MapPin, Radio, ShieldOff, Check } from 'lucide-react';
import { Browser, coords, change, t, useSettings, type Settings } from '@/lib/guard';
import { Brand, Status, Pause } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog';
import { MapView } from '@/components/Map';
import { Fixed } from '@/components/Fixed';
import { Noise } from '@/components/Noise';
import { Rules } from '@/components/Rules';
import { TimeZoneCheck } from '@/components/TimeZoneCheck';
import { Activity } from '@/components/Activity';
import { Preferences } from '@/components/Settings';

function SelfTest({ st }: { st: Settings }) {
  const [result, set] = useState<GeolocationCoordinates>();
  const [busy, wait] = useState(false);
  const [error, show] = useState('');
  function run() {
    wait(true);
    show('');
    set(undefined);
    // The workspace uses the same interception and cache as an unlisted site.
    navigator.geolocation.getCurrentPosition(
      (p) => {
        set(p.coords);
        wait(false);
      },
      (e) => {
        show(e.message || t('queryFailed'));
        wait(false);
      },
      { timeout: 15000 },
    );
  }
  return (
    <Dialog
      onOpenChange={() => {
        set(undefined);
        show('');
      }}
      defaultOpen={location.hash === '#self-test'}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Crosshair />
          {t('selfTestTitle')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('selfTestTitle')}</DialogTitle>
          <DialogDescription>{t('testHint')}</DialogDescription>
        </DialogHeader>
        <TimeZoneCheck st={st} />
        {result && (
          <>
            <b className="tabular-nums">
              {coords(result)} · ±{Math.round(result.accuracy)} m
            </b>
            <MapView point={result} />
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <Button onClick={run} disabled={busy}>
          {t(busy ? 'selfTestRunning' : 'runSelfTest')}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Workspace({ st }: { st: Settings }) {
  const [tab, setTab] = useState(location.hash === '#guide' ? 'guide' : 'cockpit');
  const mode = st.defaultLevel;
  const active = mode === 'fixed' || mode === 'real' ? mode : 'noise';
  const modes = [
    ['fixed', 'Fixed', MapPin],
    ['noise', 'Noise', Radio],
    ['real', 'Real', ShieldOff],
  ] as const;
  return (
    <main className="mx-auto max-w-6xl px-4 md:px-8 pb-12">
      <Tabs value={tab} onValueChange={setTab}>
        <header className="row flex-wrap py-5">
          <Brand />
          <TabsList className="grid w-full grid-cols-2 h-auto md:flex md:w-auto">
            {['cockpit', 'rules', 'activity', 'guide'].map((id, i) => (
              <TabsTrigger className="whitespace-normal px-1 text-xs sm:text-sm md:px-3" value={id} key={id}>
                {t(['tabCockpit', 'tabSiteRules', 'tabActivity', 'tabSettingsGuide'][i])}
              </TabsTrigger>
            ))}
          </TabsList>
        </header>
        <Card className="row flex-wrap sticky top-0 z-10 bg-white px-5 py-4 mb-5 shadow-sm">
          <Status st={st} />
          <div className="flex gap-2 flex-wrap">
            <Pause st={st} />
            <SelfTest st={st} />
          </div>
        </Card>
        <TabsContent value="cockpit" className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            {modes.map(([id, key, Icon]) => (
              <button
                key={id}
                className="pick !p-4"
                aria-pressed={active === id && !st.paused}
                onClick={() =>
                  change('setGlobalProfile', { mode: id === 'noise' ? (active === 'noise' ? mode : 'medium') : id })
                }
              >
                <span className="flex gap-2 items-center font-semibold text-base">
                  <Icon size={19} />
                  {t('mode' + key + 'Title')}
                  {active === id && !st.paused && <Check className="ml-auto text-emerald-700" size={18} />}
                </span>
                <small className="block mt-2">{t('mode' + key + 'Desc')}</small>
              </button>
            ))}
          </div>
          {mode === 'fixed' ? (
            <Fixed st={st} />
          ) : mode === 'real' ? (
            <section className="panel bg-amber-50 border-amber-200">
              <h2>{t('modeRealTitle')}</h2>
              <p>{t('realModeBannerWarn')}</p>
              <Button onClick={() => setTab('rules')}>{t('tabSiteRules')}</Button>
            </section>
          ) : (
            <Noise key={mode + JSON.stringify(st.levels[mode])} st={st} level={mode} />
          )}
          <p>{t('effectiveTimingHint')}</p>
        </TabsContent>
        <TabsContent value="rules">
          <Rules st={st} />
        </TabsContent>
        <TabsContent value="activity">
          <Activity st={st} />
        </TabsContent>
        <TabsContent value="guide">
          <Preferences st={st} />
        </TabsContent>
      </Tabs>
    </main>
  );
}
function App() {
  const st = useSettings();
  if (!st) return null;
  document.title = t('workspaceTitle');
  return <Workspace st={st} />;
}
Browser.init('options');
createRoot(document.getElementById('root')!).render(<App />);
