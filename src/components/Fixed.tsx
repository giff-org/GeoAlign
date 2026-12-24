import { useState } from 'react';
import { Check, Copy, MapPin, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { change, coords, profile, providers, i18n, t, type CardPoint, type Point, type Settings } from '@/lib/guard';
import { RegionalEditor } from './Regional';
import { IP, RegionalSummary } from './shared';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';

export function Fixed({ st }: { st: Settings }) {
  const [query, filter] = useState('');
  const [name, setName] = useState('');
  const [editingId, edit] = useState('');
  const [refreshing, setRefreshing] = useState('');
  const [notice, show] = useState('');
  const editing = st.savedFixedPositions.find((card) => card.id === editingId);
  // A deletion here or in another workspace also discards the rename draft.
  if (editingId && !editing) {
    edit('');
    setName('');
  }
  const cards = st.savedFixedPositions.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));
  async function refresh(card: CardPoint) {
    const meta = card.ipProfile;
    if (!meta || !confirm(t('refreshIpConfirm', [providers[meta.provider], card.name]))) return;
    setRefreshing(card.id);
    show('');
    if (await change('refreshIpProfile', card.id, i18n.language)) show(t('locationUpdated'));
    setRefreshing('');
  }

  async function pick(p: Point, title = '') {
    if (await change('saveFixedPos', p)) {
      setName(title);
      edit('');
      show('');
    }
  }
  return (
    <div className="grid gap-5 items-start md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <section className="panel">
        <div className="space-y-1">
          <h2>{t('fixedSetupTitle')}</h2>
          <p>{t('fixedSetupHint')}</p>
        </div>
        <IP apply={pick} open disabled={!!editing} />
        <div className="row flex-wrap">
          <h2>{t('coordinates')}</h2>
          <span className="tabular-nums">{coords(st.fixedPos)}</span>
        </div>
        {!editing && (
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await change('upsertFixedPositionBookmark', null, name, st.fixedPos)) {
                setName('');
                filter('');
                show(t('locationSaved'));
              }
            }}
          >
            <Input
              required
              maxLength={80}
              placeholder={t('newCardPlaceholder')}
              aria-label={t('name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button>{t('saveAsCard')}</Button>
          </form>
        )}
        <details>
          <summary className="cursor-pointer font-medium">{t('manualCoordinates')}</summary>
          <form
            className="mt-3 grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              // Empty number inputs yield NaN, so neither blank field can silently become zero.
              const form = event.currentTarget;
              const lat = form.latitude.valueAsNumber;
              const lng = form.longitude.valueAsNumber;
              if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) return;
              // Reapplying the same coordinates must not replace a profile with a bare point.
              if (lat === st.fixedPos.latitude && lng === st.fixedPos.longitude) return;
              pick({ latitude: lat, longitude: lng });
            }}
          >
            <label>
              {t('latitude')}
              <Input name="latitude" type="number" required step="any" min={-90} max={90} />
            </label>
            <label>
              {t('longitude')}
              <Input name="longitude" type="number" required step="any" min={-180} max={180} />
            </label>
            <Button disabled={!!editing}>{t('applyFixed')}</Button>
          </form>
        </details>
        <RegionalEditor
          key={JSON.stringify([
            st.activeBookmarkId,
            st.fixedPos.latitude,
            st.fixedPos.longitude,
            st.fixedPos.ipProfile?.fetchedAt,
          ])}
          point={st.fixedPos}
          id={st.activeBookmarkId}
          name={st.savedFixedPositions.find((c) => c.id === st.activeBookmarkId)?.name}
        />
      </section>
      <aside className="rounded-xl border bg-zinc-50/70 p-4 space-y-3 min-w-0">
        <div className="row">
          <h2 className="text-sm font-semibold text-zinc-700">{t('locationCardsTitle')}</h2>
          <small>{st.savedFixedPositions.length}</small>
        </div>
        {st.savedFixedPositions.length > 0 && (
          <Input
            type="search"
            className="bg-white"
            aria-label={t('search')}
            placeholder={t('search')}
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        )}
        <TooltipProvider>
          <div className="space-y-2 max-h-96 overflow-auto p-0.5">
            {!cards.length &&
              (query ? (
                <p>{t('noResults')}</p>
              ) : (
                <div className="rounded-lg border border-dashed bg-white/80 p-4 text-center space-y-1.5">
                  <MapPin className="mx-auto size-4 text-zinc-400" />
                  <div className="text-sm font-medium text-zinc-700">{t('noSavedCardsEmptyTitle')}</div>
                  <p className="text-xs">{t('noSavedCardsYet')}</p>
                </div>
              ))}
            {cards.map((card) => (
              <div className="flex flex-wrap items-center justify-end sm:flex-nowrap" key={card.id}>
                <button
                  className="pick w-full min-w-0 sm:flex-1"
                  aria-pressed={st.activeBookmarkId === card.id}
                  onClick={() => {
                    edit('');
                    setName('');
                    change('setGlobalProfile', profile('fixed', card.id));
                  }}
                >
                  <b>{card.name}</b>
                  {st.activeBookmarkId === card.id && <Check className="inline ml-1 size-4" />}
                  <small className="block tabular-nums">{coords(card)}</small>
                  <RegionalSummary point={card} />
                  {card.ipProfile && (
                    <small className="block mt-1">
                      {providers[card.ipProfile.provider]} · {card.ipProfile.region}
                      <br />
                      {t('zoneProvider')} ·{' '}
                      {card.ipProfile.providerTimeZone || card.ipProfile.timeZone || t('zoneUnavailable')}
                      <br />
                      {t('profileUpdated')}{' '}
                      {new Date(card.ipProfile.fetchedAt).toLocaleString(i18n.language.replace('_', '-'))}
                    </small>
                  )}
                </button>
                {card.ipProfile && (
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={!!refreshing || !!editing}
                    aria-label={t('refreshIpProfile') + ' ' + card.name}
                    title={t('refreshIpProfile')}
                    onClick={() => refresh(card)}
                  >
                    <RefreshCw className={refreshing === card.id ? 'animate-spin' : ''} />
                  </Button>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t('copy')}
                      onClick={async () => {
                        await navigator.clipboard.writeText(card.latitude + ', ' + card.longitude);
                        show(t('copied'));
                      }}
                    >
                      <Copy />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('copy')}</TooltipContent>
                </Tooltip>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('rename')}
                  onClick={() => {
                    edit(card.id);
                    setName(card.name);
                  }}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('delete')}
                  onClick={() => {
                    if (confirm(t('deleteConfirm', [card.name]))) change('deleteFixedPositionBookmark', card.id);
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        </TooltipProvider>
        {editing && (
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await change('upsertFixedPositionBookmark', editing.id, name, editing)) {
                edit('');
                setName('');
              }
            }}
          >
            <Input
              aria-label={t('name')}
              className="bg-white"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button>{t('rename')}</Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                edit('');
                setName('');
              }}
            >
              {t('close')}
            </Button>
          </form>
        )}
        {notice && <small role="status">{notice}</small>}
      </aside>
    </div>
  );
}
