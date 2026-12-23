import { useState } from 'react';
import { Globe2 } from 'lucide-react';
import { change, t, type Point, type Regional } from '@/lib/guard';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Choice } from './shared';

const zones = ['UTC', ...Intl.supportedValuesOf('timeZone')];
const locales = [
  'en-US',
  'en-GB',
  'zh-CN',
  'zh-TW',
  'zh-HK',
  'ja-JP',
  'ko-KR',
  'de-DE',
  'fr-FR',
  'es-ES',
  'pt-BR',
  'it-IT',
  'nl-NL',
  'ru-RU',
  'ar-SA',
  'hi-IN',
  'th-TH',
  'vi-VN',
  'id-ID',
  'tr-TR',
];
const fields = ['timeZone', 'locale'] as const;

export function RegionalEditor({ point, id, name }: { point: Point; id: string | null; name?: string }) {
  const [stored, setStored] = useState(point.regional);
  const [values, setValues] = useState<Regional>(point.regional || {});
  const [saved, setSaved] = useState(false);

  // Storage reads return new objects even for unrelated edits. Only sync changed fields.
  if (fields.some((field) => stored?.[field] !== point.regional?.[field])) {
    setStored(point.regional);
    setValues(point.regional || {});
    if (fields.some((field) => values[field] !== point.regional?.[field])) setSaved(false);
  }

  function update(field: keyof Regional, value: string | null | undefined) {
    const next = { ...values, [field]: value };
    if (value === undefined) delete next[field];
    setValues(next);
    setSaved(false);
  }

  return (
    <form
      className="border-t pt-4 space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaved(await change('setRegional', id, values));
      }}
    >
      <div className="row flex-wrap">
        <h2 className="flex items-center gap-2">
          <Globe2 size={17} />
          {t('regionalTitle')}
        </h2>
        <small>{name || t('fixedLocation')}</small>
      </div>
      {fields.map((field) => {
        const title = t(field === 'timeZone' ? 'regionalTimeZone' : 'regionalLanguage');
        const automatic = point.ipProfile?.[field];
        const value = values[field];
        const source = value === undefined && point.ipProfile ? 'ip' : typeof value === 'string' ? 'manual' : 'browser';
        const items: [string, string][] = [
          ['browser', t('regionalBrowser')],
          ['manual', t('regionalManual')],
        ];
        if (point.ipProfile) items.unshift(['ip', t('regionalIp') + ' · ' + (automatic || t('regionalBrowser'))]);
        return (
          <div className="space-y-2" key={field}>
            <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-3">
              <span>{title}</span>
              <Choice
                label={title}
                value={source}
                items={items}
                onChange={(mode) =>
                  update(field, mode === 'ip' ? undefined : mode === 'browser' ? null : automatic || '')
                }
              />
            </div>
            {source === 'manual' && (
              <Input
                required
                aria-label={title + ' · ' + t('regionalManual')}
                list={field}
                maxLength={100}
                placeholder={field === 'timeZone' ? 'Asia/Tokyo' : 'ja-JP'}
                value={value || ''}
                onChange={(e) => update(field, e.target.value)}
              />
            )}
          </div>
        );
      })}
      <datalist id="timeZone">
        {zones.map((zone) => (
          <option value={zone} key={zone} />
        ))}
      </datalist>
      <datalist id="locale">
        {locales.map((locale) => (
          <option value={locale} key={locale} />
        ))}
      </datalist>
      <small className="block">{t('regionalHelp')}</small>
      <div className="row flex-wrap">
        <Button variant="outline" size="sm">
          {t('saveRegional')}
        </Button>
        {saved && <small role="status">{t('regionalSaved')}</small>}
      </div>
    </form>
  );
}
