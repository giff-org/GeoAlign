import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { ExternalLink, Plus, RefreshCw, ShieldOff, MapPin, Trash2 } from 'lucide-react';
import {
  Browser,
  Util,
  levels,
  ruleModes,
  modeName,
  coords,
  profile,
  t,
  useSettings,
  change,
  type Rule,
  type RuleMode,
  type Tab,
} from '@/lib/guard';
import { Brand, Status, IP, RegionalSummary, PatternKindBadge } from '@/components/shared';
import { TimeZoneCheck } from '@/components/TimeZoneCheck';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

function Popup({ tab }: { tab: Tab }) {
  const st = useSettings();
  const [domain, setDomain] = useState(tab.domain);
  const [showZone, setShowZone] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customPattern, setCustomPattern] = useState(tab.domain);
  if (!st) return null;
  const policyTarget = domain ? tab.url || domain : '';
  const policy = Util.resolveEffectivePolicy(st, policyTarget);
  const ruleMode: RuleMode = st.ruleMode || 'global';
  const exact = domain && policy.matchedDomain === domain;
  const activeListType = ruleMode === 'blacklist' || ruleMode === 'whitelist' ? ruleMode : null;
  const activePatterns =
    activeListType === 'blacklist'
      ? st.blacklistPatterns || []
      : activeListType === 'whitelist'
        ? st.whitelistPatterns || []
        : [];
  const matchedPatterns = policyTarget && activeListType ? Util.findAllMatchingPatterns(activePatterns, policyTarget) : [];
  const coveredByBroadRule = matchedPatterns.some((pat) => {
    const kind = Util.classifyPattern(pat);
    return kind === 'wildcard' || kind === 'cidr' || kind === 'regex';
  });
  const suggestedPatterns =
    domain && activeListType && !coveredByBroadRule
      ? Util.suggestPatternsForHost(domain).filter((pattern) => !activePatterns.includes(pattern))
      : [];

  async function runGuarded(action: () => Promise<boolean>) {
    if (busy) return false;
    setBusy(true);
    try {
      const ok = await action();
      if (ok) setUpdated(true);
      return ok;
    } finally {
      setBusy(false);
    }
  }

  // Never activate a global bookmark as a side effect of assigning it to a site.
  async function apply(rule: Rule | null) {
    await runGuarded(() =>
      domain ? change('setDomainRule', domain, rule) : change('setGlobalProfile', rule),
    );
  }
  async function switchRuleMode(next: RuleMode) {
    if (next === ruleMode) return;
    await runGuarded(() => change('setRuleMode', next));
  }
  async function addListPattern(listType: 'blacklist' | 'whitelist', pattern: string) {
    if (!pattern.trim()) return false;
    return runGuarded(() => change('addFilterPattern', listType, pattern));
  }
  async function removeListPattern(listType: 'blacklist' | 'whitelist', pattern: string) {
    if (!pattern) return false;
    return runGuarded(() => change('removeFilterPattern', listType, pattern));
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
      <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={t('ruleModeTitle')}>
        {ruleModes.map((m) => (
          <button
            key={m}
            type="button"
            disabled={busy}
            className="pick !py-1.5 !px-2 !text-center text-xs font-medium"
            aria-pressed={ruleMode === m}
            onClick={() => switchRuleMode(m)}
          >
            {t(
              m === 'global'
                ? 'ruleModeGlobalShort'
                : m === 'blacklist'
                  ? 'ruleModeBlacklistShort'
                  : 'ruleModeWhitelistShort',
            )}
          </button>
        ))}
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
        <Status st={st} domain={domain} target={policyTarget} />
        {domain && tab.tabId && (
          <details onToggle={(event) => setShowZone(event.currentTarget.open)}>
            <summary className="cursor-pointer text-xs font-medium">{t('zoneCheck')}</summary>
            {showZone && <TimeZoneCheck st={st} domain={policyTarget} tabId={tab.tabId} />}
          </details>
        )}
        {st.paused && (
          <Button
            disabled={busy}
            onClick={() => runGuarded(() => change('setPaused', false))}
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
      {domain && activeListType && (
        <section className="rounded-lg border bg-zinc-50/70 p-2.5 space-y-2">
          {policy.bypassedByMode === 'whitelist' && <p className="text-xs">{t('notInWhitelistHint')}</p>}
          {matchedPatterns.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-zinc-700">
                {t(
                  activeListType === 'blacklist' ? 'matchedBlacklistRule' : 'matchedWhitelistRule',
                  [matchedPatterns[0]],
                )}
              </div>
              <ul className="divide-y rounded-md border bg-white">
                {matchedPatterns.map((pat) => (
                  <li key={pat} className="row px-2.5 py-1.5 gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <code className="font-mono text-xs break-all">{pat}</code>
                      <PatternKindBadge pattern={pat} st={st} />
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs shrink-0 text-red-700 hover:text-red-800"
                      disabled={busy}
                      aria-label={t('removeRuleBtn') + ' ' + pat}
                      onClick={() => removeListPattern(activeListType, pat)}
                    >
                      <Trash2 className="size-3.5" />
                      {t('removeRuleBtn')}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {suggestedPatterns.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-zinc-700">
                {t(activeListType === 'blacklist' ? 'quickAddToBlacklist' : 'quickAddToWhitelist')}
              </div>
              <ul className="divide-y rounded-md border bg-white">
                {suggestedPatterns.map((pat) => (
                  <li key={pat} className="row px-2.5 py-1.5 gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <code className="font-mono text-xs break-all">{pat}</code>
                      <PatternKindBadge pattern={pat} st={st} />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs shrink-0"
                      disabled={busy}
                      aria-label={t('addRuleBtn') + ' ' + pat}
                      onClick={() => addListPattern(activeListType, pat)}
                    >
                      <Plus className="size-3.5" />
                      {t('addRuleBtn')}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <details className="pt-0.5">
            <summary className="cursor-pointer text-xs font-medium text-zinc-700">
              {t('customPatternSummary')}
            </summary>
            <form
              className="mt-2 flex gap-1.5"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await addListPattern(activeListType, customPattern)) {
                  setCustomPattern(domain);
                }
              }}
            >
              <Input
                required
                className="h-8 text-xs font-mono bg-white"
                aria-label={t('customPatternSummary')}
                placeholder={t('patternInputPlaceholder')}
                value={customPattern}
                onChange={(e) => setCustomPattern(e.target.value)}
              />
              <Button size="sm" className="h-8 px-2.5 text-xs shrink-0" disabled={busy}>
                <Plus className="size-3.5" />
                {t('addRuleBtn')}
              </Button>
            </form>
          </details>
          <Button
            size="sm"
            variant="ghost"
            className="w-full h-7 text-xs justify-center text-muted-foreground"
            onClick={() => Browser.gui.showPage('options.html#rules')}
          >
            {t('openRulesListBtn')}
            <ExternalLink className="size-3.5" />
          </Button>
        </section>
      )}
      {domain && !exact && policy.matchedDomain && <p>{t('wildcardApplied', [policy.matchedDomain])}</p>}
      {exact && (
        <Button className="w-full" variant="outline" disabled={busy} onClick={() => apply(null)}>
          {t('removeOverride')}
        </Button>
      )}
      <button
        className="pick flex items-center gap-2 w-full"
        disabled={busy}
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
          disabled={busy}
          aria-pressed={policy.configuredMode === 'fixed' && !policy.bookmark}
          onClick={() => apply({ mode: 'fixed', fixedPos: st.fixedPos })}
        >
          <MapPin className="inline mr-2 size-4" />
          {t('fixedLocation')} <small>{coords(st.fixedPos)}</small>
        </button>
        {st.savedFixedPositions.map((c) => (
          <button
            className="pick"
            key={c.id}
            disabled={busy}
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
            disabled={busy}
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
