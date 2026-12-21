(function (root) {
  const zh = {
    extensionName: 'Location Guard（V3）', extensionDescription: '隐藏网站获取的地理位置。', actionTitle: 'Location Guard（V3）',
    options: '选项', levels: '隐私级别', fixedLocation: '固定位置', savedLocations: '常用位置', language: '界面语言', auto: '自动（跟随浏览器）', english: 'English', simplifiedChinese: '简体中文',
    defaultLevel: '默认级别', useFixed: '使用固定位置', high: '高', medium: '中', low: '低', real: '使用真实位置', pause: '暂停', hideIcon: '隐藏图标', updateAccuracy: '更新精度', deleteCache: '删除虚假位置缓存', restoreDefaults: '恢复默认选项', faq: '常见问题', demo: '演示', reportIssue: '报告问题',
    fixedLocationNoAPI: '固定位置会停用定位', warning: '警告', savedLocation: '保存的位置', selectSaved: '选择常用位置……', name: '名称', exampleHome: '例如：家', saveNew: '新建保存', update: '更新', delete: '删除', copy: '复制坐标',
    queryCurrentIP: '查询当前 IP 位置', applyFixed: '应用到固定位置', applyAndDefault: '应用并设为默认固定位置', applyAndSave: '应用并保存为常用位置', retry: '重试', useGeoJS: '改用 GeoJS', useIPinfo: '改用 IPinfo', openOptions: '在选项页打开', currentIPQuick: '按当前 IP 快捷定位',
    privacyIP: '点击后将向第三方查询当前出口 IP（可能是代理或 VPN 出口）。结果是 IP 粗略定位，不是 GPS。', ip: 'IP', location: '归属地', coordinates: '经纬度', isp: 'ISP/组织', timezone: '时区', source: '数据源', fetchedAt: '查询时间', currentMode: '当前保护级别', noResult: '尚未查询', queryFailed: '查询失败', saved: '已保存', copied: '已复制',
    pausedTitle: 'Location Guard 已暂停', realTitle: '正在使用真实位置', fixedTitle: '正在使用固定位置', privacyTitle: '隐私级别：$1', chooseSaved: '选择常用位置', pauseLocation: '暂停 Location Guard', resumeLocation: '恢复 Location Guard', close: '关闭', setLevelFor: '设置此站点级别：',
    errorTimeout: '请求超时', errorNetwork: '网络错误', errorRate: '服务请求次数已达上限', errorHTTP: '服务返回错误', errorInvalid: '服务返回的数据无效', errorCoordinates: '服务返回的坐标无效',
  };
  const en = {
    extensionName:'Location Guard (V3)', extensionDescription:'Hide your geographic location from websites.', actionTitle:'Location Guard (V3)', options:'Options', levels:'Privacy Levels', fixedLocation:'Fixed Location', savedLocations:'Saved locations', language:'Language', auto:'Automatic (browser language)', english:'English', simplifiedChinese:'Simplified Chinese', defaultLevel:'Default level', useFixed:'Use fixed location', high:'High', medium:'Medium', low:'Low', real:'Use real location', pause:'Pause', hideIcon:'Hide icon', updateAccuracy:'Update accuracy', deleteCache:'Delete fake location cache', restoreDefaults:'Restore default options', faq:'FAQ', demo:'Demo', reportIssue:'Report an issue', fixedLocationNoAPI:'Fixed location disables geolocation', warning:'warning', savedLocation:'Saved location', selectSaved:'Select a saved location...', name:'Name', exampleHome:'For example: Home', saveNew:'Save new', update:'Update', delete:'Delete', copy:'Copy coordinates', queryCurrentIP:'Query current IP location', applyFixed:'Apply to fixed location', applyAndDefault:'Apply and make default fixed location', applyAndSave:'Apply and save as saved location', retry:'Retry', useGeoJS:'Use GeoJS', useIPinfo:'Use IPinfo', openOptions:'Open in Options', currentIPQuick:'Quick locate by current IP', privacyIP:'Clicking this sends your current exit IP (which may be a proxy or VPN exit) to a third party. This is an approximate IP location, not GPS.', ip:'IP', location:'Location', coordinates:'Coordinates', isp:'ISP/organization', timezone:'Timezone', source:'Data source', fetchedAt:'Queried at', currentMode:'Current protection level', noResult:'No lookup yet', queryFailed:'Lookup failed', saved:'Saved', copied:'Copied', pausedTitle:'Location Guard is paused', realTitle:'Using your real location', fixedTitle:'Using a fixed location', privacyTitle:'Privacy level: $1', chooseSaved:'Choose saved location', pauseLocation:'Pause Location Guard', resumeLocation:'Resume Location Guard', close:'Close', setLevelFor:'Set level for', errorTimeout:'Request timed out', errorNetwork:'Network error', errorRate:'The service rate limit was reached', errorHTTP:'The service returned an error', errorInvalid:'The service returned invalid data', errorCoordinates:'The service returned invalid coordinates'
  };
  let lang='en', messages=en;
  function resolveLanguage(preference, uiLanguage) { if(preference==='en'||preference==='zh_CN') return preference; const value=String(uiLanguage||'').toLowerCase(); return value==='zh'||value.startsWith('zh-cn')||value.startsWith('zh-sg')||value.startsWith('zh-hans') ? 'zh_CN' : 'en'; }
  async function loadMessages(preference='auto', uiLanguage) {
    lang=resolveLanguage(preference,uiLanguage || (root.chrome && chrome.i18n && chrome.i18n.getUILanguage ? chrome.i18n.getUILanguage() : 'en'));
    messages=lang==='zh_CN'?Object.assign({},en,zh):Object.assign({},en);
    try {
      if (root.chrome && chrome.runtime && chrome.runtime.getURL && root.fetch) {
        const response=await root.fetch(chrome.runtime.getURL('_locales/'+lang+'/messages.json'));
        if (response && response.ok) { const loaded=await response.json(); Object.keys(loaded).forEach((key)=>{ if(loaded[key] && loaded[key].message) messages[key]=loaded[key].message; }); }
        if (lang !== 'en') {
          const fallback=await root.fetch(chrome.runtime.getURL('_locales/en/messages.json'));
          if (fallback && fallback.ok) { const loaded=await fallback.json(); Object.keys(loaded).forEach((key)=>{ if(!messages[key] && loaded[key] && loaded[key].message) messages[key]=loaded[key].message; }); }
        }
      }
    } catch (_) { /* bundled dictionaries remain available offline */ }
    return messages;
  }
  function t(key,args) { let value=messages[key] || en[key] || key; (Array.isArray(args)?args:[args]).forEach((arg,i)=>{ if(arg!==undefined) value=value.replace('$'+(i+1),String(arg)); }); return value; }
  function apply(scope=document) { scope.querySelectorAll('[data-i18n]').forEach((node)=>{node.textContent=t(node.getAttribute('data-i18n'));}); scope.querySelectorAll('[data-i18n-attr]').forEach((node)=>{node.getAttribute('data-i18n-attr').split(',').forEach((pair)=>{const [attr,key]=pair.split(':'); node.setAttribute(attr,t(key));});}); }
  async function init(preference='auto') { return loadMessages(preference); }
  root.LocationGuardI18n={init,loadMessages,resolveLanguage,t,apply,get language(){return lang;}};
  if(typeof module !== 'undefined' && module.exports) module.exports=root.LocationGuardI18n;
})(typeof globalThis !== 'undefined' ? globalThis : this);
