import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import { ArrowRight, Check, Compass, Crosshair, Globe2, MapPin, Radio, ShieldOff, X } from 'lucide-react';
import { Browser, coords, change, ruleModeName, t, useSettings, type Settings } from '@/lib/guard';
import { Brand, Status, Pause } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
import { Fixed } from '@/components/Fixed';
import { Noise } from '@/components/Noise';
import { Rules } from '@/components/Rules';
import { TimeZoneCheck } from '@/components/TimeZoneCheck';
import { Activity } from '@/components/Activity';
import { Preferences } from '@/components/Settings';

const GUIDE_DISMISSED_KEY = 'geoalign:guide-dismissed:v1';

function readGuideDismissed() {
  try {
    return localStorage.getItem(GUIDE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGuideDismissed(dismissed: boolean) {
  try {
    if (dismissed) localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    else localStorage.removeItem(GUIDE_DISMISSED_KEY);
  } catch {
    /* Ignore restricted storage contexts. */
  }
}

function SelfTest({
  st,
  open,
  onOpenChange,
}: {
  st: Settings;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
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
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          set(undefined);
          show('');
        }
      }}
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
          <b className="tabular-nums">
            {coords(result)} · ±{Math.round(result.accuracy)} m
          </b>
        )}
        {error && <p role="alert">{error}</p>}
        <Button onClick={run} disabled={busy}>
          {t(busy ? 'selfTestRunning' : 'runSelfTest')}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function QuickStart({
  st,
  onUseIp,
  onUseFuzzy,
  onUseBlacklist,
  onOpenRules,
  onTestNow,
  onDismiss,
}: {
  st: Settings;
  onUseIp: () => void;
  onUseFuzzy: () => void;
  onUseBlacklist: () => void;
  onOpenRules: () => void;
  onTestNow: () => void;
  onDismiss: () => void;
}) {
  const isFixed = st.defaultLevel === 'fixed';
  const isBlacklist = st.ruleMode === 'blacklist';
  const currentScope = ruleModeName(st.ruleMode || 'global');
  return (
    <section
      aria-label={t('quickStartTitle')}
      className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 sm:p-5 space-y-4"
    >
      <div className="row flex-wrap items-start">
        <div className="space-y-1 min-w-0">
          <h2 className="flex items-center gap-2 text-emerald-950">
            <Compass className="size-4 text-emerald-800 shrink-0" />
            {t('quickStartTitle')}
          </h2>
          <p className="text-emerald-900/80">{t('quickStartDesc')}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="text-emerald-900 hover:bg-emerald-100/80 hover:text-emerald-950 shrink-0"
          onClick={onDismiss}
        >
          <X className="size-4" />
          {t('quickStartDismiss')}
        </Button>
      </div>
      <ol className="divide-y divide-emerald-200/80 rounded-lg border border-emerald-200/80 bg-white">
        <li className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-900">
              1
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium text-zinc-900">{t('quickStartStep1Title')}</div>
              <small className="block">{t('quickStartStep1Desc')}</small>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pl-9 sm:pl-0 shrink-0">
            <Button size="sm" variant={isFixed ? 'secondary' : 'default'} onClick={onUseIp}>
              {t('quickStartUseIp')}
            </Button>
            {isFixed && (
              <Button size="sm" variant="outline" onClick={onUseFuzzy}>
                {t('quickStartUseFuzzy')}
              </Button>
            )}
          </div>
        </li>
        <li className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-900">
              2
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-zinc-900">{t('quickStartStep2Title')}</span>
                <Badge variant="secondary" className="font-normal text-xs">
                  {currentScope}
                </Badge>
              </div>
              <small className="block">{t('quickStartStep2Desc')}</small>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pl-9 sm:pl-0 shrink-0">
            {!isBlacklist && (
              <Button size="sm" variant="outline" onClick={onUseBlacklist}>
                {t('quickStartUseBlacklist')}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onOpenRules}>
              {t('quickStartOpenRules')}
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </li>
        <li className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-900">
              3
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium text-zinc-900">{t('quickStartStep3Title')}</div>
              <small className="block">{t('quickStartStep3Desc')}</small>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pl-9 sm:pl-0 shrink-0">
            <Button size="sm" variant="outline" onClick={onTestNow}>
              <Crosshair className="size-3.5" />
              {t('quickStartTestNow')}
            </Button>
          </div>
        </li>
      </ol>
    </section>
  );
}

function Workspace({ st }: { st: Settings }) {
  const initialTab = location.hash === '#guide' ? 'guide' : location.hash === '#rules' ? 'rules' : 'cockpit';
  const [tab, setTab] = useState(initialTab);
  const [selfTestOpen, setSelfTestOpen] = useState(location.hash === '#self-test');
  const [guideDismissed, setGuideDismissed] = useState(readGuideDismissed);
  const detailRef = useRef<HTMLDivElement>(null);

  const mode = st.defaultLevel;
  const active = mode === 'fixed' || mode === 'real' ? mode : 'noise';
  const modes = [
    ['fixed', 'Fixed', MapPin],
    ['noise', 'Noise', Radio],
    ['real', 'Real', ShieldOff],
  ] as const;

  function toggleGuide(dismiss: boolean) {
    writeGuideDismissed(dismiss);
    setGuideDismissed(dismiss);
  }

  function scrollToDetail() {
    requestAnimationFrame(() => {
      detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  return (
    <main className="mx-auto max-w-6xl px-4 md:px-8 pb-12">
      <Tabs value={tab} onValueChange={setTab}>
        <header className="row flex-wrap py-5">
          <Brand />
          <div className="flex items-center gap-2 flex-wrap w-full md:w-auto justify-between md:justify-end">
            <TabsList className="grid w-full grid-cols-2 h-auto md:flex md:w-auto">
              {['cockpit', 'rules', 'activity', 'guide'].map((id, i) => (
                <TabsTrigger className="whitespace-normal px-1 text-xs sm:text-sm md:px-3" value={id} key={id}>
                  {t(['tabCockpit', 'tabSiteRules', 'tabActivity', 'tabSettingsGuide'][i])}
                </TabsTrigger>
              ))}
            </TabsList>
            {guideDismissed && tab === 'cockpit' && (
              <Button size="sm" variant="ghost" onClick={() => toggleGuide(false)}>
                <Compass className="size-4" />
                {t('quickStartReopen')}
              </Button>
            )}
          </div>
        </header>
        <Card className="row flex-wrap sticky top-0 z-10 bg-white px-5 py-4 mb-5 shadow-sm">
          <Status st={st} />
          <div className="flex gap-2 flex-wrap items-center">
            <Button variant="outline" size="sm" onClick={() => setTab('rules')}>
              <Globe2 className="size-3.5" />
              {t('scopeModePrefix')} · {ruleModeName(st.ruleMode || 'global')}
              {st.ruleMode === 'blacklist' && ` · ${(st.blacklistPatterns || []).length}`}
              {st.ruleMode === 'whitelist' && ` · ${(st.whitelistPatterns || []).length}`}
            </Button>
            <Pause st={st} />
            <SelfTest st={st} open={selfTestOpen} onOpenChange={setSelfTestOpen} />
          </div>
        </Card>
        <TabsContent value="cockpit" className="space-y-5">
          {!guideDismissed && (
            <QuickStart
              st={st}
              onUseIp={async () => {
                if (await change('setGlobalProfile', { mode: 'fixed' })) scrollToDetail();
              }}
              onUseFuzzy={async () => {
                if (await change('setGlobalProfile', { mode: active === 'noise' ? mode : 'medium' })) scrollToDetail();
              }}
              onUseBlacklist={async () => {
                if (await change('setRuleMode', 'blacklist')) setTab('rules');
              }}
              onOpenRules={() => setTab('rules')}
              onTestNow={() => setSelfTestOpen(true)}
              onDismiss={() => toggleGuide(true)}
            />
          )}
          <section className="space-y-3">
            <div>
              <h2>{t('locationStrategyTitle')}</h2>
              <p>{t('locationStrategyDesc')}</p>
            </div>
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
          </section>
          <div ref={detailRef}>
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
          </div>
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
