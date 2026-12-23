# GeoAlign Privacy Policy

[简体中文](#简体中文) · Version 1.1.2 · Last updated December 23, 2026

GeoAlign lets you choose the location a website receives through the browser’s Geolocation API. It runs without an account. The extension has no developer-operated data collection server, advertising SDK or usage analytics. It does not change your network route or conceal your public IP.

## What happens when a website asks for your location

GeoAlign runs on supported pages and frames from the start of page loading. It uses the page address locally to identify which site rule applies. A frame request may use the top-level site’s policy. GeoAlign does not send your site rules or request log to the developer.

- **Fixed location.** The website receives the chosen coordinates. By default GeoAlign skips the device location request and the normal permission prompt. With that option turned off, the browser must first obtain your location, but the site still receives the fixed point.
- **Fuzzy protection.** GeoAlign obtains a browser location subject to permission, applies a random offset locally and returns the adjusted position. Sites using the same level can receive the same cached position. The browser may still obtain a fresh device location during the cache period.
- **Real location or global pause.** The requesting site can receive the original browser location if permission is granted. Only enable this for sites you trust.
- **Self-test.** Starting a test uses your global policy. When a result is available, the preview requests map tiles around it. With real location enabled, this may reveal the area around your actual position to the tile service.

Browser or operating system location services may contact their own providers. Websites that receive a location handle it under their own policies.

## Time zone and website language

Applying an IP result uses the provider’s time zone and estimates a language from the exit country code on your device. These values and any manual overrides are stored with the fixed location and included in configuration backups. You may choose browser defaults independently for both fields. No extra IP lookup is needed. A site can read the selected language and time zone through web APIs. Chrome applies local request rules to send the selected language in the Accept-Language header to matching HTTP and HTTPS destinations, including embedded resources. On macOS, Safari applies regional settings locally after reading extension storage and uses local request rules for the selected website language. For matching documents, Chrome also appends local Server-Timing response entries with the selected zone and language and a flag for supported dedicated workers. These entries are visible to page scripts and do not send coordinates, an IP address or a rule list to a server. Opening the time zone comparison reads the page’s current time zone and UTC offset locally without querying an IP provider. Pausing or using real or fuzzy location disables these overrides for the corresponding destination.

## Storage and controls

| Data | Where and for how long | Your controls |
| --- | --- | --- |
| Preferences, fixed coordinates, named cards, IP profile region, provider and lookup time, and domain rules | Local extension storage until changed, deleted or reset | Edit or delete cards and rules in the workspace. Deleting a card can leave its last coordinates in the global setting or a bound rule. Change those separately or reset all settings. |
| Most recent quick IP lookup | Local storage until replaced by a new quick lookup or reset. The result can include the public IP, area, coordinates, network provider and time zone. | Use Restore default options to clear all local extension settings and the saved lookup. |
| Randomized positions | Local storage by protection level. Default reuse periods are 10, 30 and 60 minutes. An expired value may remain stored until cleared or replaced. | Open Requests & Cache to clear one level or all levels. Set the cache time to zero to disable reuse. |
| Recent location requests | Up to 50 entries in local session storage, newest first. Entries include domain, time, mode, scope, success or failure, and fixed or randomized output coordinates when available. | Clear the log in Requests & Cache or end the browser session. Self-tests and private windows are excluded. Entries do not include page paths, query strings or raw device coordinates. |

JSON backups are created only when you export them. Files can include coordinates, profile metadata, domains and rules. They exclude the request log, cached randomized positions and the raw IP lookup record. Keep these files private. Resetting or uninstalling the extension does not delete files you downloaded.

## When data leaves the browser

External services see the network address used to reach them. Each service operates under its own privacy practices.

- **IP lookup.** Clicking the lookup button or confirming a profile refresh contacts the selected provider, [ipwho.is](https://ipwho.is/), [GeoJS](https://www.geojs.io/) or [IPinfo](https://ipinfo.io/), over HTTPS. It estimates the area of the connection’s public IP. A language preference may be sent. Choosing an existing card or changing networks does not initiate a lookup.
- **Maps.** Displaying, zooming or moving a map can load tiles from [OpenStreetMap](https://www.openstreetmap.org/copyright) or [OpenStreetMap Germany](https://www.openstreetmap.de/). Tile coordinates and zoom level identify the viewed area.
- **Search.** Submitting a place or address sends the search text to [Photon by Komoot](https://photon.komoot.io/). Recognized numeric coordinate pairs are parsed locally. Displaying the result still loads map tiles.

GeoAlign uses data only to provide the location controls described above. It does not sell user data, use it for advertising or credit decisions, or transfer it for unrelated purposes. GeoAlign’s use of information received from Google APIs, including Chrome APIs, follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including its Limited Use requirements.

## Contact

For questions or requests about this policy, use [GeoAlign support](https://github.com/giff-org/GeoAlign/issues). Issues are public. Do not post your IP address, exact location, private domains or backup file. Changes to this policy will appear here with a revised date.

## 简体中文

### GeoAlign 隐私政策

适用版本 1.1.2，更新于 2026 年 12 月 23 日。

GeoAlign 用于控制网站通过浏览器定位接口获得的位置，无需注册账号。扩展没有开发者运营的数据采集服务器，不接入广告或使用统计服务。它不会改变网络路由或隐藏公网 IP。

### 网站请求定位时

GeoAlign 从页面加载开始就在受支持的网页及其内嵌框架中运行，在本地根据页面地址匹配网站规则。内嵌框架的请求可能采用顶层网站的策略。网站规则和请求日志不会发给开发者。

- **固定位置**会向网站返回你选定的坐标。默认跳过设备定位和常规授权弹窗。如果关闭免授权选项，浏览器需要先取得位置，网站仍只会收到固定坐标。
- **模糊保护**会在获得定位授权后，在本地对浏览器提供的位置加入随机偏移。相同档位的网站可能收到同一份缓存结果。缓存有效期间，浏览器仍可能请求设备定位。
- **真实位置或全局暂停**会在浏览器授权后把原始位置提供给请求网站。请仅对信任的网站放行。
- **定位自测**使用全局策略。获得结果后，预览地图会加载附近的瓦片。启用真实位置时，地图服务可能由此推断你所在的区域。

浏览器及操作系统的定位功能可能联系其自身的服务商。网站收到位置后，按该网站的隐私政策处理。

### 时区与网页语言

应用 IP 结果后，GeoAlign 使用服务商返回的时区，并在本机按出口国家码推断语言。这些值及手动设置会随固定地点保存在本地，包含在配置备份中。两项都可单独恢复浏览器默认值，无需额外查询 IP。网页可通过浏览器接口读取所选语言和时区。Chrome 按目标域名应用本地请求规则，将所选语言通过 Accept-Language 请求头发给匹配的 HTTP 和 HTTPS 目标，包括内嵌资源。macOS Safari 从本地扩展存储读取时区与语言，并使用本地请求规则设置网页语言。对匹配的网页，Chrome 还会在本机通过 Server-Timing 响应字段附加所选时区、语言和专用 Worker 支持标记。页面脚本可以读取这些字段，字段不会把坐标、IP 地址或规则列表发给服务器。打开时区对照时，扩展在本地读取页面时区和 UTC 偏移，不会额外查询 IP。暂停时或对使用真实位置、模糊保护的目标不覆盖时区与语言。

### 本地保存与删除

- **设置、地点和网站规则**保存在扩展本地存储中，直到修改、删除或重置。IP 地点卡片会记录地区、服务商和查询时间。删除卡片后，全局位置或绑定规则可能保留最后一次坐标。可单独修改这些设置，或恢复默认选项。
- **最近一次 IP 快捷查询结果**可能包含公网 IP、地区、坐标、网络服务商和时区。新的快捷查询结果会替换旧记录。恢复默认选项会清除该记录及其他本地设置。
- **模糊位置缓存**按档位保存在本地。低、中、高档默认分别复用 10、30、60 分钟。到期后停止复用，旧值可能保留至被清除或替换。在「请求与缓存」中可清除单档或全部缓存，将缓存时间设为零可关闭复用。
- **最近定位请求**仅在本次浏览器会话中保留最近 50 条，记录域名、时间、模式、策略来源、请求结果，以及成功时返回的固定或模糊坐标。日志跳过隐身窗口和控制台自测，不写入网页路径、查询参数或设备原始坐标。可以手动清空，或在浏览器会话结束时清除。
- **JSON 备份**由你主动导出，可能包含坐标、卡片来源信息、域名和规则，不含请求日志、模糊位置缓存及原始 IP 查询记录。请妥善保管。重置或卸载扩展不会删除已下载的文件。

### 外部请求

以下服务商可以看到访问其服务时使用的出口 IP，并按各自的隐私政策处理请求。

- **IP 查询**只在点击查询或确认刷新卡片时通过 HTTPS 联系选定的 ipwho.is、GeoJS 或 IPinfo。服务商通过公网 IP 估算出口地区，部分请求会携带语言偏好。切换网络或使用已有卡片不会触发查询。
- **地图**在显示、缩放或移动时可能从 OpenStreetMap 或 OpenStreetMap Germany 请求瓦片。瓦片编号和缩放级别可反映查看的区域。
- **地址搜索**会将主动提交的地名或地址发送给 Komoot 的 Photon 服务。可识别的经纬度数字对在本地解析，显示结果时仍会请求地图瓦片。

GeoAlign 仅为上述定位功能处理数据，不出售用户数据，不将其用于广告、信用评估或贷款决策，也不为无关用途转移数据。GeoAlign 对 Google API（含 Chrome API）所得信息的使用遵循 [Chrome 应用商店用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/limited-use)及其有限使用要求。

### 联系方式

如有问题，请通过 [GeoAlign 问题反馈](https://github.com/giff-org/GeoAlign/issues) 联系。该页面公开可见，请勿发布 IP、精确坐标、私人域名或备份文件。政策变更会在本页更新并注明日期。
