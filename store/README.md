# GeoAlign 1.1.2 · Chrome 应用商店送审材料

本目录供发布者填写后台使用。不要把材料合集当作扩展程序上传。扩展包为项目根目录下的 `releases/geoalign-1.1.2.zip`。

## Store listing

| 字段 | 填写内容 |
| --- | --- |
| Title | GeoAlign，语言包自动提供 |
| Summary | 使用语言包现有摘要，见下文 |
| Description | 默认英语粘贴 [英文介绍](listing.en.txt)，切换至简体中文后粘贴[中文介绍](listing.zh-CN.txt) |
| Category | 建议沿用 Developer Tools，重点展示网站定位测试和单站控制 |
| Store icon | [128 × 128 透明 PNG](assets/geoalign-icon-128.png)，与扩展安装图标一致 |
| Global screenshots | [1280 × 800 英文工作台](assets/geoalign-workspace-1280x800.png)，24 位 RGB PNG。**旧截图待替换，含已移除的地图，请勿用于新版提交** |
| Homepage URL | https://github.com/giff-org/GeoAlign |
| Support URL | https://github.com/giff-org/GeoAlign/issues |
| Official URL | 没有已验证的自有网站时留空 |
| Mature content | 关闭 |
| 视频、宣传图 | 本次只准备图标与一张截图。视频、小型宣传图和横幅暂留空 |

英文摘要

> Look up your exit IP’s approximate location on demand and set a fixed, randomized, or real browser location per site.

简体中文摘要

> 按需识别当前出口 IP 的大致位置，一键应用为浏览器定位。可为不同网站单独设置固定位置、模糊保护或真实位置。

旧截图来自实际运行的扩展，使用东京、旧金山和巴黎的示例地点，未查询个人 IP。地图标注保留 OpenStreetMap 贡献者署名。工具栏绿色图标表示保护开启，灰色图标表示暂停或放行真实位置。

## Privacy

以下四个英文文本框可分别复制，每项均少于 1,000 字符。中文用于核对含义。

### Single purpose description

```text
GeoAlign lets users control the location websites receive through the browser Geolocation API. Users can apply a fixed point, choose a location estimated from their current exit IP, add a random offset or allow the original browser location. Fixed profiles can align the website time zone and language with the selected location. Site rules, the self-test and the local request log help users apply and verify that choice.
```

帮助用户按网站控制、验证浏览器返回的地理位置。出口 IP 估算、地点卡片、自测和本地请求记录都服务于这一用途。

### storage justification

```text
GeoAlign uses chrome.storage.local for preferences, fixed coordinates, named location profiles, domain rules, the latest quick IP lookup and randomized position caches. chrome.storage.session keeps up to 50 recent geolocation requests so users can inspect and clear them. Entries contain the domain, time, policy, outcome and any fixed or randomized coordinates returned. They exclude raw device coordinates. The developer does not receive these records.
```

本地保存配置、地点、域名规则、最近一次快捷查询和模糊缓存。会话存储用于最近 50 条定位请求记录，原始设备坐标不写入日志。

### Host permission justification

```text
Users can apply a global geolocation policy or site-specific rules to any supported website. GeoAlign needs access across sites to intercept Geolocation API calls at document start, including calls from embedded frames, before page scripts request a position. It uses the page address locally to match the applicable rule. Only user-requested IP lookups and confirmed IP card refreshes contact the selected provider (ipwho.is, GeoJS or IPinfo) over HTTPS. GeoAlign requests no map tiles or third-party address geocoding. GeoAlign does not use this access for advertising or analytics.
```

全局策略需要在受支持的网站及内嵌框架加载之初处理定位请求。页面地址用于本地规则匹配。仅在用户主动查询或确认刷新 IP 卡片时通过 HTTPS 联系所选的 ipwho.is、GeoJS 或 IPinfo。扩展不请求地图瓦片或第三方地址地理编码。

### declarativeNetRequestWithHostAccess justification

```text
GeoAlign uses local Chrome rules to set the Accept-Language request header for HTTP and HTTPS destinations that use a fixed location with a selected language. This keeps the language sent to the website consistent with the location profile. Chrome also appends local Server-Timing response entries to initialize regional settings before the first document script and identify eligible worker contexts. Users can choose the browser default, and pausing clears overrides. These rules do not collect request bodies or send browsing history to the developer.
```

浏览器按请求目标域名修改网页语言请求头。用户可按地点关闭，暂停时清除覆盖。

### Remote code（如有此字段）

建议选 No。JavaScript 和样式随扩展打包。外部请求仅获取 IP 查询结果，不下载执行远程脚本。

### Data usage

按当前 1.1.2 实现核对，以下是填写建议。提交前仍需发布者确认实际业务、扩展包和隐私政策一致。

- 建议勾选 **Location**。扩展处理 IP、地区、浏览器定位、选定和模糊坐标。IP 服务商能看到出口 IP。
- 建议勾选 **Web history**。按域名匹配规则，日志记录请求定位的域名和时间。即使仅在本地处理，也应披露。没有采集完整浏览历史。
- 当前用途不包括身份资料、健康、支付、认证凭据、私人通信、通用用户行为跟踪或网页正文采集。请按后台最新定义核对其余选项。请求日志记录定位 API 调用，若后续增加通用网络、点击或输入监控，需要重新评估 User activity。

三项有限使用承诺由发布者逐条确认。仅在实际符合时勾选，不出售或在获准用途之外转移用户数据，不用于单一目的之外的用途，不用于信用评估或贷款。

### Privacy policy URL

[中英文隐私政策](../PRIVACY.md)使用以下公开地址。送审前请在未登录窗口确认能够打开。

```text
https://github.com/giff-org/GeoAlign/blob/master/PRIVACY.md
```

## Test instructions 与 Distribution

- 无需账号或凭据。把[英文审核步骤](review.en.txt)粘贴到测试说明字段，[中文对照](review.zh-CN.txt)供核对。
- 当前版本不含付费功能。如计划公开发布，可选择免费、公开可见。地区、发布时间和是否自动发布由发布者决定。
- 保存各页草稿后，检查英文与中文预览、支持链接和隐私政策链接。再次打开 “Why can't I submit?” 核对缺项。广泛主机权限可能触发深入审核。

参考 [Chrome 图片要求](https://developer.chrome.com/docs/webstore/images)、[隐私字段说明](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)及[用户数据政策 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)。
