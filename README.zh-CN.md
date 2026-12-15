<!-- markdownlint-disable-file MD033 MD045 -->
<div align="center">

# Userscripts

**零依赖油猴脚本集合 —— 集成页面内协议拦截、Shadow DOM 隔离与自动化回归测试**

[![License](https://img.shields.io/badge/license-MIT-green.svg?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-5FA04E.svg?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Tampermonkey](https://img.shields.io/badge/Tampermonkey-5.x-00485B.svg?style=flat-square&logo=tampermonkey&logoColor=white)](https://www.tampermonkey.net/)
[![Violentmonkey](https://img.shields.io/badge/Violentmonkey-2.x-6E44FF.svg?style=flat-square)](https://violentmonkey.github.io/)
[![Tests](https://img.shields.io/badge/tests-100%25_passing-brightgreen.svg?style=flat-square)](.github/workflows/ci.yml)

[English](./README.md) · [简体中文](./README.zh-CN.md) · [脚本目录](#脚本目录) · [系统架构](#系统架构) · [快速开始](#快速开始) · [安全边界](#安全与隐私边界) · [测试门禁](#质量保证与测试)

<br>

<p align="center">
  <b>彻底告别充斥广告的第三方解析站与缺乏测试、极易静默失效的野生单文件脚本。</b><br>
  以纯原生 ES JavaScript 融合 <code>document-start</code> 网络拦截、React Fiber 提取与 Shadow DOM 样式隔离。<br>
  提供无水印原画保存、严格 <code>@connect</code> 域名白名单以及每次提交自动执行的 Node.js 回归测试。
</p>

</div>

---

## 为什么维护 Userscripts

浏览器辅助与媒体下载脚本常见以下三类工程问题：

1. **依赖第三方解析与广告劫持**：外部解析站随时可能限流或停服，且存在隐私与安全风险。
2. **音画分离与混合图文误判**：现代网页播放器存在大量无声 DASH 视频流，而混合图文作品往往同时附带视频流与图片数组。
3. **缺少自动化回归保护**：孤立的 `.user.js` 文件很难发现边角UI 溢出、SPA 路由切换后的状态不同步等问题。

本仓库用统一的工程标准管理所有自研油猴脚本：

- **100% 浏览器本地提取**：直接复用当前页面真实会话与数据流，不向任何第三方后端回传 Cookie 或浏览记录。
- **零外部构建依赖**：单文件即装即用，兼容 Tampermonkey 与 Violentmonkey，无需打包器即可直接运行。
- **自动化 CI 门禁**：每次提交均由 GitHub Actions 运行语法校验、元信息检查、Node VM 行为单测及零 Emoji / 隐私审计。

---

## 脚本目录

| 脚本名称 | 适用站点 | 当前版本 | 核心特性 | 一键安装 | 说明文档 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **抖音无水印下载助手** | `douyin.com` | `v1.0.3` | 双路提取（fetch/XHR+Fiber）、过滤无声 DASH、`awemeType=68` 图集、封面/原声、`Shift+D` | [安装 Raw 版](https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js) | [详细文档](./scripts/douyin-downloader/README.md) |

---

## 核心特性

| 模块 | 特性亮点 | 技术实现 |
| :--- | :--- | :--- |
| **双路作品解析**<br>`Network + Fiber` | 自动识别推荐流、弹窗、搜索结果、创作者主页与详情页。 | `@run-at document-start` 包装 `fetch` / `XMLHttpRequest` 缓存至 `250` 容量 LRU，配合中心加权 React Fiber 与 `RENDER_DATA` 兜底。 |
| **音画完整过滤**<br>`Muxed MP4 Filter` | 避免下载只有画面没有声音的视频轨道。 | 严格剔除 `format === 'dash'` 流，优先推荐最高分辨率 H.264，同时保留 4K/2K HEVC 供菜单手动切换。 |
| **混合图文图集**<br>`awemeType=68` | 准确识别附带背景视频流的抖音图集作品。 | 优先排序非 WebP 无水印原图批量保存，并在下拉菜单保留配套视频流选项。 |
| **四象限隔离浮窗**<br>`Shadow DOM HUD` | 不干扰原站布局与样式，实时显示速率与进度条。 | `#dy-dl-host` 隔离节点配合 `window` 捕获阶段拖拽，展开菜单与提示条自动按四象限防越界对齐。 |

---

## 系统架构

```text
  抖音网页端 (SPA / 推荐流 / 详情页)
        |
        +---> [document-start Hook] 拦截 fetch / XHR (/aweme/v1|v2/web/) ---> awemeCache (LRU 250)
        |                                                                            |
        +---> [React Fiber & DOM] 视口中心 <video> / active feed / RENDER_DATA ------+
                                                                                     |
                                                                                     v
                                                                         [多流规整与过滤器]
                                                                       (剔除无声 DASH, H.264 优先)
                                                                                     |
                                                                                     v
  [Shadow DOM 悬浮胶囊] <--- [四象限与窗口锚点引擎] <---+ [GM_xmlhttpRequest Blob 管线]
    - Shift+D 下载/取消                                 | (校验 Referer 与 MP4 ftyp 魔数)
    - 画质切换 / 封面 / 原声 / 复制直链                 v
                                                  浏览器本地保存
```

---

## 方案对比

| 维度 | 第三方解析网站 | 常见野生油猴脚本 | `dengyie/userscripts` |
| :--- | :--- | :--- | :--- |
| **外部服务器依赖** | 强依赖（隐私与可用性风险） | 部分外传 URL | 零外部接口（全本地提取） |
| **`@connect` 权限范围** | 不适用 | 常见 `@connect *` 宽泛权限 | 严格列出 CDN 白名单 |
| **无声 DASH 过滤** | 质量参差不齐 | 常混出无声流 | 严格校验音画完整流 |
| **自动化回归测试** | 无 | 仅手工点测 | Node `vm` 单测 + CI 门禁 |

---

## 快速开始

1. 安装 [Tampermonkey（篡改猴）](https://www.tampermonkey.net/) 或 [Violentmonkey（暴力猴）](https://violentmonkey.github.io/)。
   - Chrome / Edge MV3 用户请在扩展详情页开启 **允许用户脚本** 开关。
2. 点击下方直链完成安装（`@updateURL` 已配置自动追踪仓库主分支更新）：
   - **抖音无水印下载助手**：[点击安装 `douyin-downloader.user.js`](https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js)
3. 在弹出的扩展确认页点击安装即可生效。

---

## 目录结构

```text
userscripts/
  .github/
    workflows/
      ci.yml                          # Node 20 / 22 双版本 CI
  scripts/
    douyin-downloader/
      douyin-downloader.user.js       # 抖音无水印下载脚本 (v1.0.3)
      README.md                       # 脚本专属说明文档
  tests/
    douyin-downloader.test.mjs        # Node VM 行为与边界回归测试
    repo-hygiene.test.mjs             # 0-Emoji 与隐私脱敏检查
  tools/
    check-scripts.mjs                 # 语法检查与元信息校验器
  LICENSE                             # MIT 开源协议
  package.json                        # 零依赖测试入口
  README.md                           # 英文主文档
  README.zh-CN.md                     # 简体中文文档
```

---

## 安全与隐私边界

- **严格 `@connect` 白名单**：仅声明脚本运行所需 CDN 域名，严禁通配符 `*`。
- **SSRF 与协议校验**：下载管线只接受公网 `http:` / `https:` 媒体域名，拒绝 `localhost`、内网后缀及原始 IPv4/IPv6/整数/十六进制 IP。
- **零遥测收集**：不含任何统计埋点、远程配置拉取或账号信息上报。

---

## 质量保证与测试

仓库测试全部基于 Node.js 20+ 原生能力运行，无需安装额外依赖：

```bash
node tools/check-scripts.mjs
npm test
```

门禁涵盖：

- 所有 `.user.js` 的 `node --check` 语法检查、唯一元数据字段及全仓禁止 `@connect *` 通配符校验。
- 基于 Node `vm` 的模拟 DOM 与 GM API 回归测试（提取过滤、四象限防溢出、防重挂泄漏的 `window` 捕获拖拽、多 CDN 回退与 MP4 `ftyp` 校验、无视频路由切换后的下载取消、输入框快捷键保护）。
- 仓库静态卫生检查（Markdown 文档严格 0 Emoji、隐私字符串扫描）。

---

## 免责声明与协议

本仓库全部脚本仅用于个人数据备份、前端技术研究与自动化学习。请严格遵守目标平台服务条款及原作者版权归属，勿用于商业转载或违规用途。

基于 [MIT License](LICENSE) 开源。
