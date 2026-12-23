import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { ExternalLink, RefreshCw, ShieldOff, MapPin } from 'lucide-react';
import {
  Browser,
  Util,
  levels,
  modeName,
  coords,
  profile,
  t,
  useSettings,
  change,
  type Rule,
  type Tab,
} from '@/lib/guard';
import { Brand, Status, IP, RegionalSummary } from '@/components/shared';
import { TimeZoneCheck } from '@/components/TimeZoneCheck';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

function Popup({ tab }: { tab: Tab }) {
  const st = useSettings();
  const [domain, setDomain] = useState(tab.domain);
  const [showZone, setShowZone] = useState(false);
  const [updated, setUpdated] = useState(false);
  if (!st) return null;
  const policy = Util.resolveEffectivePolicy(st, domain);
  const exact = domain && policy.matchedDomain === domain;
  // Never activate a global bookmark as a side effect of assigning it to a site.
  async function apply(rule: Rule | null) {
    const ok = domain ? await change('setDomainRule', domain, rule) : await change('setGlobalProfile', rule);
    if (ok) setUpdated(true);
  }
  return (
    <main className="p-4 space-y-3 bg-white">
      <div className="row">
        <Brand />
        <Button size="sm" variant="ghost" onClick={() => Browser.gui.showPage('options.html')}>
          {t('openWorkspace')}
          <ExternalLink />
        </Button>
      </div>
      {tab.domain ? (
        <Tabs value={domain ? 'site' : 'global'} onValueChange={(v) => setDomain(v === 'site' ? tab.domain : '')}>
          <TabsList className="w-full">
            <TabsTrigger className="flex-1" value="site">
              {t('scopeCurrentSite')}
            </TabsTrigger>
            <TabsTrigger className="flex-1" value="global">
              {t('scopeGlobal')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : (
        <small>{t('scopeSystemTab')}</small>
      )}
      <div className="rounded-lg bg-zinc-50 p-3 space-y-2">
        {domain && <b className="block">{domain}</b>}
        <Status st={st} domain={domain} />
        {domain && tab.tabId && (
          <details onToggle={(event) => setShowZone(event.currentTarget.open)}>
            <summary className="cursor-pointer text-xs font-medium">{t('zoneCheck')}</summary>
            {showZone && <TimeZoneCheck st={st} domain={domain} tabId={tab.tabId} />}
          </details>
        )}
        {st.paused && (
          <Button
            onClick={async () => {
              if (await change('setPaused', false)) setUpdated(true);
            }}
          >
            {t('resumeLocation')}
          </Button>
        )}
      </div>
      {updated && tab.domain && (
        <Button
          className="w-full"
          onClick={async () => {
            if (await Browser.gui.reloadTab(tab.tabId)) setUpdated(false);
          }}
        >
          <RefreshCw />
          {t('reloadTabBtn')}
        </Button>
      )}
      {domain && !exact && policy.matchedDomain && <p>{t('wildcardApplied', [policy.matchedDomain])}</p>}
      {exact && (
        <Button className="w-full" variant="outline" onClick={() => apply(null)}>
          {t('removeOverride')}
        </Button>
      )}
      <button
        className="pick flex items-center gap-2 w-full"
        aria-pressed={policy.configuredMode === 'real'}
        onClick={() => apply(profile('real'))}
      >
        <ShieldOff size={17} />
        {t(domain ? 'whitelistSiteAction' : 'modeRealTitle')}
      </button>
      <h2 className="!text-sm">{t('modeFixedTitle')}</h2>
      <div className="grid gap-2 max-h-36 overflow-auto p-0.5">
        <button
          className="pick"
          aria-pressed={policy.configuredMode === 'fixed' && !policy.bookmark}
          onClick={() => apply({ mode: 'fixed', fixedPos: st.fixedPos })}
        >
          <MapPin className="inline mr-2 size-4" />
          {t('customPinCard')} <small>{coords(st.fixedPos)}</small>
        </button>
        {st.savedFixedPositions.map((c) => (
          <button
            className="pick"
            key={c.id}
            aria-pressed={policy.configuredMode === 'fixed' && policy.bookmark?.id === c.id}
            onClick={() => apply(profile('fixed', c.id))}
          >
            {c.name} <small>{coords(c)}</small>
            <RegionalSummary point={c} />
          </button>
        ))}
      </div>
      <h2 className="!text-sm">{t('modeNoiseTitle')}</h2>
      <div className="grid grid-cols-3 gap-2">
        {levels.map((level) => (
          <button
            key={level}
            className="pick !text-center !py-2"
            aria-pressed={policy.configuredMode === level}
            onClick={() => apply(profile(level))}
          >
            {modeName(level)}
            <small className="block">{st.levels[level].radius} m</small>
          </button>
        ))}
      </div>
      <IP apply={(fixedPos) => apply({ mode: 'fixed', fixedPos })} />
    </main>
  );
}
Browser.init('popup');
const id = Number(new URLSearchParams(location.search).get('tabId')) || null;
Browser.gui
  .getActiveTabContext(id)
  .then((tab) => createRoot(document.getElementById('root')!).render(<Popup tab={tab} />));
