import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Util, t, levels, modeName, change, coords, type Settings, type Rule, type Level } from '@/lib/guard';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Choice } from './shared';

export function Rules({ st }: { st: Settings }) {
  const [domain, setDomain] = useState('');
  const [query, filter] = useState('');
  const [value, set] = useState('medium');
  const rules = Object.entries(Util.getMergedDomainRules(st));
  const filtered = rules.filter(([key]) => key.includes(query.trim().toLowerCase()));
  const items: [string, string][] = [['real', t('ruleWhitelistLabel')]];
  for (const level of levels) items.push([level, modeName(level) + ' · ' + st.levels[level].radius + ' m']);
  for (const c of st.savedFixedPositions) items.push(['card/' + c.id, t('ruleCardPrefix', [c.name])]);
  function save(host: string, id: string) {
    const rule: Rule = id.startsWith('card/')
      ? { mode: 'fixed', bookmarkId: id.slice(5) }
      : { mode: id as Level | 'real' };
    return change('setDomainRule', host, rule);
  }
  return (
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
              return (
                <TableRow key={host}>
                  <TableCell className="font-medium">{host}</TableCell>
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
  );
}
