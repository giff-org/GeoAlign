const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const en = JSON.parse(fs.readFileSync('_locales/en/messages.json'));
const zh = JSON.parse(fs.readFileSync('_locales/zh_CN/messages.json'));
assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
for (const key of Object.keys(en)) {
  assert.notEqual(en[key].message, '');
  assert.notEqual(zh[key].message, '');
  const placeholders = (s) => [...String(s).matchAll(/\$\d+/g)].map((m) => m[0]).sort();
  assert.deepEqual(placeholders(en[key].message), placeholders(zh[key].message), key);
}
const context = vm.createContext({ console });
vm.runInContext(fs.readFileSync('js/i18n.js', 'utf8'), context);
const i18n = context.LocationGuardI18n;
assert.equal(i18n.resolveLanguage('auto', 'zh-CN'), 'zh_CN');
assert.equal(i18n.resolveLanguage('auto', 'zh-SG'), 'zh_CN');
assert.equal(i18n.resolveLanguage('auto', 'zh-Hans-CN'), 'zh_CN');
assert.equal(i18n.resolveLanguage('auto', 'en-US'), 'en');
assert.equal(i18n.resolveLanguage('en', 'zh-CN'), 'en');
assert.equal(i18n.resolveLanguage('zh_CN', 'en-US'), 'zh_CN');
console.log('i18n smoke ok');
for (const file of ['popup.html', 'options.html', 'demo.html', 'faq.html']) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(/data-i18n(?:-attr)?="([^"]+)"/g)) {
    for (const part of match[1].split(',')) {
      const key = part.includes(':') ? part.split(':')[1] : part;
      assert.ok(en[key] && zh[key] && en[key].message && zh[key].message, `${file} references missing i18n key ${key}`);
    }
  }
}
for (const file of fs.readdirSync('js', { recursive: true }).filter((name) => name.endsWith('.js'))) {
  const source = fs.readFileSync(`js/${file}`, 'utf8');
  for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
    assert.ok(en[match[1]] && zh[match[1]], `${file} references missing i18n key ${match[1]}`);
  }
}
for (const file of ['popup.html', 'options.html', 'demo.html', 'faq.html']) {
  const source = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(source, /<input\b[^>]*\bdata-i18n=/i, `${file} has an i18n attribute on input`);
  const untranslated = source.replace(/<[^>]*data-i18n[^>]*>[^<]*<\/[^>]+>/gi, '');
  assert.doesNotMatch(untranslated, /(?:Protection:|Accuracy:|Cache location for:)/, `${file} has an untranslated level label`);
  const divBalance = (source.match(/<div\b/gi) || []).length - (source.match(/<\/div>/gi) || []).length;
  assert.equal(divBalance, 0, `${file} div tags are unbalanced`);
  assert.doesNotMatch(source, /<[^>]+\s(?:data-i18n|data-i18n-attr)="[^"]*"[^>]*\sdata-i18n(?:-attr)?=/i, `${file} has malformed duplicate i18n attributes`);
}
for (const key of ['minute', 'minutes', 'hour', 'hours']) assert.notEqual(zh[key].message, en[key].message, `${key} must be translated`);
for (const file of ['popup.html', 'options.html', 'demo.html', 'faq.html']) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(/<([a-z][a-z0-9]*)\b[^>]*\bdata-i18n="[^"]+"[^>]*>([\s\S]*?)<\/\1>/gi)) {
    assert.doesNotMatch(match[2], /<\s*[a-z][^>]*>/i, `${file} has nested markup below data-i18n`);
  }
}

// React entry points and shared components use the same local dictionaries.
for (const file of fs.readdirSync('src', {recursive: true}).filter(name => /\.tsx?$/.test(name))) {
  const source = fs.readFileSync('src/' + file, 'utf8');
  for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]\s*[,)]/g)) {
    assert.ok(en[match[1]] && zh[match[1]], file + ' references missing key ' + match[1]);
  }
}

// The bundled fallback dictionaries must match both locale files exactly.
const fallback = fs.readFileSync('js/i18n.js', 'utf8');
for (const [name, locale] of [['en', en], ['zh', zh]]) {
  const prefix = 'const ' + name + ' = ';
  const start = fallback.indexOf(prefix) + prefix.length;
  const dict = JSON.parse(fallback.slice(start, fallback.indexOf('\n};', start) + 2));
  assert.deepEqual(dict, Object.fromEntries(Object.entries(locale).map(([key, value]) => [key, value.message])));
  assert.doesNotMatch(JSON.stringify(dict), /geocoder|mapPickHint|searchPlaceOrCoord|radiusPreview|previewOnly|customPinCard|openstreetmap|photon/i);
}
