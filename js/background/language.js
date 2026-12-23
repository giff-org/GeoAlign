(function () {
  const { Browser, Util } = globalThis.LocationGuard;
  const dnr = chrome.declarativeNetRequest;
  const documents = ['main_frame', 'sub_frame'];
  const resources = [
    ...documents,
    'xmlhttprequest',
    'script',
    'stylesheet',
    'image',
    'font',
    'object',
    'media',
    'ping',
    'other',
  ];

  function rulesFor(st) {
    if (st.paused) return [];
    const rules = [];
    function add(domain, { locale, timeZone }) {
      const wildcard = domain.startsWith('*.');
      const host = wildcard ? domain.slice(2) : domain;
      const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regexFilter = domain ? '^https?://' + (wildcard ? '([^./:]+\\.)+' : '') + escaped + '/' : '^https?://';
      const priority = !domain ? 2 : wildcard ? 4 + 2 * host.split('.').length : 2000;
      function rule(rank, resourceTypes, action, conditions = {}) {
        rules.push({
          id: rules.length + 1,
          priority: rank,
          condition: { resourceTypes, regexFilter, ...conditions },
          action,
        });
      }

      // A more specific policy must also suppress inherited fields that it leaves native.
      if (domain) rule(priority - 1, resources, { type: 'allow' });
      if (locale)
        rule(priority, resources, {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'Accept-Language', operation: 'set', value: locale }],
        });
      if (locale || timeZone) {
        rule(
          priority,
          documents,
          {
            type: 'modifyHeaders',
            responseHeaders: [{ header: 'Server-Timing', operation: 'append', value: 'geoalign_worker' }],
          },
          { excludedResponseHeaders: [{ header: 'Content-Security-Policy' }] },
        );
        // Only document responses get the local bootstrap value. Appending preserves
        // the origin's timing entries. No IP address, coordinates or rule list is included.
        rule(priority, documents, {
          type: 'modifyHeaders',
          responseHeaders: [
            {
              header: 'Server-Timing',
              operation: 'append',
              value: 'geoalign_region;desc="' + (timeZone || '') + '|' + (locale || '') + '"',
            },
          ],
        });
      }
    }

    const global = Util.resolveEffectivePolicy(st, '').regional;
    add('', global);
    const domains = Object.keys(Util.getMergedDomainRules(st)).sort();
    const values = domains.map((domain) => Util.resolveEffectivePolicy(st, domain).regional);
    if (!rules.length && !values.some(({ locale, timeZone }) => locale || timeZone)) return [];
    domains.forEach((domain, index) => add(domain, values[index]));
    return rules;
  }

  // Chrome replaces this extension's dynamic rules in one atomic operation.
  async function replace(rules) {
    const current = await dnr.getDynamicRules();
    if (current.length || rules.length) {
      await dnr.updateDynamicRules({ removeRuleIds: current.map((rule) => rule.id), addRules: rules });
    }
  }

  Browser.languageRules = { rulesFor, replace };
})();
