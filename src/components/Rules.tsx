import { useState } from 'react';
import { Check, Globe, ListChecks, Plus, RotateCcw, ShieldBan, Trash2 } from 'lucide-react';
import {
  Util,
  t,
  levels,
  modeName,
  change,
  coords,
  type Settings,
  type Rule,
  type Level,
  type RuleMode,
} from '@/lib/guard';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Input } from './ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Choice, PatternKindBadge } from './shared';

function FilterListPanel({ st, listType }: { st: Settings; listType: 'blacklist' | 'whitelist' }) {
  const [patternInput, setPatternInput] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const isBlacklist = listType === 'blacklist';
  const patterns = isBlacklist ? st.blacklistPatterns || [] : st.whitelistPatterns || [];
  const trimmedQuery = query.trim();
  const testTarget = trimmedQuery ? Util.parseTarget(trimmedQuery) : null;
  const filtered = patterns.filter((pattern) => {
    if (!trimmedQuery) return true;
    if (pattern.toLowerCase().includes(trimmedQuery.toLowerCase())) return true;
    return !!(testTarget && Util.matchPattern(pattern, testTarget));
  });

  async function run(action: () => Promise<boolean>) {
    if (busy) return false;
    setBusy(true);
    try {
      return await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="row flex-wrap">
        <h2>
          {t(isBlacklist ? 'blacklistTitle' : 'whitelistTitle')} · {patterns.length}
        </h2>
        <div className="flex flex-wrap gap-2">
          {isBlacklist && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run(() => change('resetDefaultBlacklist'))}
            >
              <RotateCcw />
              {t('resetDefaultBlacklist')}
            </Button>
          )}
          {patterns.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                confirm(t(isBlacklist ? 'clearBlacklistConfirm' : 'clearWhitelistConfirm')) &&
                run(() => change('clearFilterPatterns', listType))
              }
            >
              {t('clearList')}
            </Button>
          )}
        </div>
      </div>
      <p>
        {t(isBlacklist ? 'blacklistDesc' : 'whitelistDesc')} {t('patternSyntaxHelp')}
      </p>
      <form
        className="grid gap-2 sm:grid-cols-[1fr_auto]"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => change('addFilterPattern', listType, patternInput))) {
            setPatternInput('');
            setQuery('');
          }
        }}
      >
        <Input
          required
          aria-label={t(isBlacklist ? 'blacklistTitle' : 'whitelistTitle')}
          placeholder={t('patternInputPlaceholder')}
          value={patternInput}
          onChange={(e) => setPatternInput(e.target.value)}
        />
        <Button disabled={busy}>
          <Plus />
          {t('addPattern')}
        </Button>
      </form>
      <Input
        type="search"
        className="max-w-md"
        aria-label={t('patternSearchPlaceholder')}
        placeholder={t('patternSearchPlaceholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!filtered.length ? (
        <p>{t(trimmedQuery ? 'noResults' : isBlacklist ? 'noBlacklistYet' : 'noWhitelistYet')}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {filtered.map((pattern) => {
            const matched = !!(testTarget && Util.matchPattern(pattern, testTarget));
            return (
              <li key={pattern} className="row px-3 py-2 gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <code className="font-mono text-xs sm:text-sm break-all">{pattern}</code>
                  <PatternKindBadge pattern={pattern} st={st} />
                  {matched && (
                    <Badge className="bg-emerald-100 text-emerald-900 hover:bg-emerald-100 text-[11px] px-1.5 py-0">
                      {t('patternMatchesTest')}
                    </Badge>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={t('delete') + ' ' + pattern}
                  onClick={() => run(() => change('removeFilterPattern', listType, pattern))}
                >
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function Rules({ st }: { st: Settings }) {
  const [domain, setDomain] = useState('');
  const [query, filter] = useState('');
  const [value, set] = useState('medium');
  const ruleMode: RuleMode = st.ruleMode || 'global';
  const rules = Object.entries(Util.getMergedDomainRules(st));
  const trimmedQuery = query.trim();
  const testTarget = trimmedQuery ? Util.parseTarget(trimmedQuery) : null;
  const filtered = rules.filter(
    ([key]) =>
      !trimmedQuery ||
      key.toLowerCase().includes(trimmedQuery.toLowerCase()) ||
      !!(testTarget && Util.matchPattern(key, testTarget)),
  );
  const items: [string, string][] = [['real', t('ruleWhitelistLabel')]];
  for (const level of levels) items.push([level, modeName(level) + ' · ' + st.levels[level].radius + ' m']);
  for (const c of st.savedFixedPositions) items.push(['card/' + c.id, t('ruleCardPrefix', [c.name])]);
  function save(host: string, id: string) {
    const rule: Rule = id.startsWith('card/')
      ? { mode: 'fixed', bookmarkId: id.slice(5) }
      : { mode: id as Level | 'real' };
    return change('setDomainRule', host, rule);
  }
  const modeCards = [
    ['global', 'ruleModeGlobal', 'ruleModeGlobalDesc', Globe, null],
    ['blacklist', 'ruleModeBlacklist', 'ruleModeBlacklistDesc', ShieldBan, (st.blacklistPatterns || []).length],
    ['whitelist', 'ruleModeWhitelist', 'ruleModeWhitelistDesc', ListChecks, (st.whitelistPatterns || []).length],
  ] as const;

  return (
    <div className="space-y-5">
      <section className="panel">
        <div>
          <h2>{t('ruleModeTitle')}</h2>
          <p>{t('ruleModeDesc')}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {modeCards.map(([id, titleKey, descKey, Icon, count]) => (
            <button
              key={id}
              type="button"
              className="pick !p-4"
              aria-pressed={ruleMode === id}
              onClick={() => change('setRuleMode', id)}
            >
              <span className="flex gap-2 items-center font-semibold text-base">
                <Icon size={18} />
                {t(titleKey)}
                {count !== null && (
                  <Badge variant="secondary" className="font-normal text-xs">
                    {count}
                  </Badge>
                )}
                {ruleMode === id && <Check className="ml-auto text-emerald-700" size={18} />}
              </span>
              <small className="block mt-2">{t(descKey)}</small>
            </button>
          ))}
        </div>
      </section>

      {ruleMode === 'blacklist' && <FilterListPanel st={st} listType="blacklist" />}
      {ruleMode === 'whitelist' && <FilterListPanel st={st} listType="whitelist" />}

      <section className="panel">
        <div className="row flex-wrap">
          <h2>
            {t('siteRulesTitle')} · {rules.length}
          </h2>
          {rules.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => confirm(t('clearAllRulesConfirm')) && change('clearDomainRules')}
            >
              {t('clearAllRules')}
            </Button>
          )}
        </div>
        <p>
          {t('siteRulesDesc')} {t('wildcardHelp')}
        </p>
        <form
          className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save(domain, value)) {
              setDomain('');
              filter('');
            }
          }}
        >
          <Input
            required
            aria-label={t('colDomain')}
            placeholder={t('domainInputPlaceholder')}
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
          />
          <Choice label={t('colAssignedProfile')} items={items} value={value} onChange={set} />
          <Button>
            <Plus />
            {t('addSiteRule')}
          </Button>
        </form>
        <Input
          type="search"
          className="max-w-xs"
          aria-label={t('search')}
          placeholder={t('search')}
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        {!filtered.length ? (
          <p>{t(query ? 'noResults' : 'noSiteRulesYet')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {['colDomain', 'colAssignedProfile', 'colActions'].map((k) => (
                  <TableHead key={k}>{t(k)}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map(([host, r]) => {
                const id = r.bookmarkId ? 'card/' + r.bookmarkId : r.mode;
                const options: [string, string][] =
                  id === 'fixed' ? [['fixed', coords(r.fixedPos || st.fixedPos)], ...items] : items;
                const matched = !!(testTarget && Util.matchPattern(host, testTarget));
                return (
                  <TableRow key={host}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="break-all">{host}</span>
                        <PatternKindBadge pattern={host} st={st} isSiteRule />
                        {matched && (
                          <Badge className="bg-emerald-100 text-emerald-900 hover:bg-emerald-100 text-[11px] px-1.5 py-0">
                            {t('patternMatchesTest')}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-44">
                      <Choice label={host} value={id} items={options} onChange={(v) => save(host, v)} />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('delete') + ' ' + host}
                        onClick={() => change('removeDomainRule', host)}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
