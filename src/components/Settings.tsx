import { useRef } from 'react';
import { Download, Upload } from 'lucide-react';
import { rpc, t, change, type Settings } from '@/lib/guard';
import { Button } from './ui/button';
import { Switch } from './ui/switch';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './ui/accordion';
import { Choice } from './shared';

export function Preferences({ st }: { st: Settings }) {
  const file = useRef<HTMLInputElement>(null);
  const { language, defaultLevel, paused, hideIcon, updateAccuracy } = st;
  function save(update: Partial<Settings>) {
    return change('saveOptions', { language, defaultLevel, paused, hideIcon, updateAccuracy, ...update });
  }
  async function backup() {
    const data = await rpc('exportConfig');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = 'geoalign.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function restore(input: HTMLInputElement) {
    const selected = input.files?.[0];
    input.value = '';
    if (!selected) return;
    try {
      const data = JSON.parse(await selected.text());
      if (confirm(t('importConfirm'))) await change('importConfig', data);
    } catch {
      alert(t('invalidConfigFile'));
    }
  }
  const answers: Record<string, string[]> = {
    General: ['faqGeneral1', 'faqGeneral2'],
    Privacy: ['faqPrivacy1', 'faqPrivacy2'],
    Levels: ['faqLevels1', 'faqLevels2'],
    Fixed: ['faqFixed1'],
    Ip: ['faqIp3', 'faqIp4'],
    Profile: ['faqProfile1'],
    Info: ['faqInfo1'],
    Technology: ['faqTechnology1', 'faqCredits'],
  };
  return (
    <div className="split items-start">
      <div className="grid gap-5 min-w-0">
        <section className="panel">
          <h2>{t('options')}</h2>
          <div className="row">
            {t('language')}
            <div>
              <Choice
                label={t('language')}
                items={['auto', 'en', 'zh_CN'].map((v, i) => [v, t(['auto', 'english', 'simplifiedChinese'][i])])}
                value={language}
                onChange={(language) => save({ language })}
              />
            </div>
          </div>
          <label className="row">
            <span>
              {t('skipPrompt')}
              <small className="block">{t('noPermissionPromptHint')}</small>
            </span>
            <Switch checked={st.fixedPosNoAPI} onCheckedChange={(v) => change('setFixedPosNoAPI', v)} />
          </label>
          <label className="row">
            <span>
              {t('updateAccuracy')}
              <small className="block">{t('accuracyHelp')}</small>
            </span>
            <Switch checked={updateAccuracy} onCheckedChange={(updateAccuracy) => save({ updateAccuracy })} />
          </label>
        </section>
        <section className="panel">
          <h2>{t('backupTitle')}</h2>
          <p>{t('backupDesc')}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={backup}>
              <Download />
              {t('exportJson')}
            </Button>
            <Button variant="outline" onClick={() => file.current?.click()}>
              <Upload />
              {t('importJson')}
            </Button>
          </div>
          <input hidden ref={file} type="file" accept=".json" onChange={(e) => restore(e.target)} />
          <Button
            variant="ghost"
            className="text-red-700"
            onClick={() => confirm(t('restoreConfirm')) && change('restoreDefaults')}
          >
            {t('restoreDefaults')}
          </Button>
        </section>
      </div>
      <section className="panel">
        <h2>{t('faq')}</h2>
        <Accordion type="single" collapsible>
          {Object.entries(answers).map(([topic, keys]) => (
            <AccordionItem value={topic} key={topic}>
              <AccordionTrigger className="text-left">{t('faq' + topic + 'Title')}</AccordionTrigger>
              <AccordionContent>
                {keys.map((k) => (
                  <p key={k}>{t(k)}</p>
                ))}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>
    </div>
  );
}
