<!-- markdownlint-disable-file MD033 MD045 -->
<div align="center">

# Userscripts

**Zero-Dependency Browser Userscripts Built with In-Page Protocol Hooks and Automated Regression Tests**

[![License](https://img.shields.io/badge/license-MIT-green.svg?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-5FA04E.svg?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Tampermonkey](https://img.shields.io/badge/Tampermonkey-5.x-00485B.svg?style=flat-square&logo=tampermonkey&logoColor=white)](https://www.tampermonkey.net/)
[![Violentmonkey](https://img.shields.io/badge/Violentmonkey-2.x-6E44FF.svg?style=flat-square)](https://violentmonkey.github.io/)
[![Tests](https://img.shields.io/badge/tests-100%25_passing-brightgreen.svg?style=flat-square)](.github/workflows/ci.yml)

[English](./README.md) · [简体中文](./README.zh-CN.md) · [Script Catalog](#script-catalog) · [Architecture](#system-architecture) · [Quick Start](#quick-start) · [Security](#security-and-privacy-boundary) · [Testing](#quality-assurance-and-testing)

<br>

<p align="center">
  <b>Eliminates bloated third-party parser websites, intrusive ads, and fragile single-file scripts that break silently.</b><br>
  Combines <code>document-start</code> network interception, React Fiber extraction, and Shadow DOM UI isolation into clean, single-file userscripts.<br>
  Delivers watermark-free media saving, strict domain allowlists, and native Node.js VM regression tests on every change.
</p>

</div>

---

## Why Userscripts

Browser automation and media-saving scripts commonly suffer from three recurring flaws:

1. **External API Dependency and Ads**: Many scripts forward page URLs to third-party parser servers, breaking whenever upstream rate-limits or goes offline.
2. **Broken Audio and Hybrid Formats**: High-bitrate video streams in modern web players are often video-only DASH tracks, while hybrid photo-video posts embed both streams and images.
3. **Unverified Refactors**: Standalone `.user.js` files rarely include automated unit tests, allowing UI anchoring regressions or broken keyboard shortcuts to slip into releases.

This monorepo standardizes every script under a single tested structure:

- **100% Local In-Browser Extraction**: Intercepts same-origin API responses and inspects live component state without routing user cookies or URLs to external backends.
- **Zero-Dependency Runtime**: Ships as pure ES JavaScript targeting Tampermonkey and Violentmonkey with zero build step.
- **Automated Quality Gates**: Every commit validates JS syntax, userscript metadata headers, DOM/VM behavior tests, and 0-emoji / privacy hygiene rules via GitHub Actions.

---

## Script Catalog

| Script | Target Site | Version | Key Capabilities | Install | Documentation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Douyin Downloader** | `douyin.com` | `v1.0.3` | Dual extraction (fetch/XHR + Fiber), muxed MP4 filter, `awemeType=68` albums, cover/audio, `Shift+D` | [Install Raw](https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js) | [Guide](./scripts/douyin-downloader/README.md) |

---

## Key Features

| Module | Highlights | Technical Implementation |
| :--- | :--- | :--- |
| **Dual-Path Resolver**<br>`Network + Fiber` | Captures feed, recommendation, modal, search, and detail views automatically. | Hooks `fetch` and `XMLHttpRequest` at `@run-at document-start` into an LRU cache (`250` entries) and falls back to React Fiber / `RENDER_DATA`. |
| **Muxed Media Filter**<br>`Audio-Video Guard` | Automatically excludes audio-less DASH video streams. | Rejects `format === 'dash'` tracks and prefers highest-resolution H.264 by default while retaining 4K HEVC streams in the menu. |
| **Hybrid Album Support**<br>`Photo + Video` | Handles `awemeType=68` photo albums with background video tracks. | Sorts non-WebP original images first and keeps both batch image saving and video options accessible in the selector menu. |
| **Isolated Shadow UI**<br>`Four-Quadrant HUD` | Non-intrusive draggable pill with live speed, progress, and toast notices. | Renders inside a closed-box `#dy-dl-host` Shadow DOM; uses window-capture pointer dragging and four-quadrant viewport clamping. |

---

## System Architecture

```text
  Web Page (SPA / Feed / Detail)
        |
        +---> [document-start Hooks] fetch & XHR (/aweme/v1|v2/web/) ---> awemeCache (LRU 250)
        |                                                                        |
        +---> [React Fiber & DOM] centered <video> / active feed / RENDER_DATA --+
                                                                                 |
                                                                                 v
                                                                     [Stream Normalizer]
                                                                  (Drop DASH, Rank Streams)
                                                                                 |
                                                                                 v
  [Shadow DOM Floating Pill] <--- [Quadrant Anchor Engine] <---+ [GM_xmlhttpRequest Blob]
    - Shift+D Download/Cancel                                  | (Referer + MP4 ftyp Check)
    - 4K/2K/1080P Menu                                         v
    - Cover / Audio / Direct URL                          Browser Save Dialog
```

---

## Comparison

| Dimension | Third-Party Parser Sites | Unmaintained Single Scripts | `dengyie/userscripts` |
| :--- | :--- | :--- | :--- |
| **External Backend** | Required (privacy risk) | Often bundled | None (runs 100% locally) |
| **Wildcard `@connect *`** | N/A | Common | Forbidden (strict allowlists) |
| **DASH Silent Video Guard** | Inconsistent | Rarely filtered | Strict muxed MP4 validation |
| **Automated Test Suite** | None | Manual only | Node `vm` + CI on every push |

---

## Quick Start

1. Install [Tampermonkey](https://www.tampermonkey.net/) (Chrome/Edge MV3 users must also enable **Allow User Scripts** in extension details) or [Violentmonkey](https://violentmonkey.github.io/).
2. Click the raw install link for the desired script:
   - **Douyin Downloader**: [Install `douyin-downloader.user.js`](https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js)
3. Confirm installation in the extension prompt tab. Automatic updates track the raw `main` branch URL configured in `@updateURL`.

---

## Project Structure

```text
userscripts/
  .github/
    workflows/
      ci.yml                          # Node 20 & 22 CI matrix
  scripts/
    douyin-downloader/
      douyin-downloader.user.js       # Zero-dependency userscript (v1.0.3)
      README.md                       # Script-specific documentation
  tests/
    douyin-downloader.test.mjs        # Node VM behavioral & regression suite
    repo-hygiene.test.mjs             # 0-emoji & privacy leak checks
  tools/
    check-scripts.mjs                 # Syntax & metadata header validator
  LICENSE                             # MIT License
  package.json                        # Zero-dependency test runner scripts
  README.md                           # English documentation
  README.zh-CN.md                     # Simplified Chinese documentation
```

---

## Security and Privacy Boundary

- **Strict `@connect` Allowlists**: Scripts explicitly declare only the upstream media CDN domains required by `GM_xmlhttpRequest`. Wildcard `@connect *` is disallowed.
- **SSRF and Scheme Hardening**: Media URL validators restrict downloads to public `http:`/`https:` hostnames and reject `localhost`, internal suffixes (`.local`, `.internal`, `.lan`, `.home`, `.arpa`), and raw IPv4/IPv6/integer/hex literals.
- **Zero Telemetry**: No analytics, beacons, remote config fetches, or cookie forwarding.

---

## Quality Assurance and Testing

All checks run locally with Node.js 20+ (no third-party `npm install` required):

```bash
node tools/check-scripts.mjs
npm test
```

The test pipeline verifies:

- JavaScript syntax validation via `node --check` on every `.user.js` file.
- Required unique metadata fields (`@name`, `@namespace`, `@version`, `@description`, `@author`, `@license`, `@match`/`@include`, `@downloadURL`, `@updateURL`) and repository-wide wildcard `@connect *` rejection.
- Behavioral regression coverage inside a mocked DOM/GM sandbox (extraction, filtering, viewport placement, remount-safe window drag pointer capture, CDN fallback with MP4 `ftyp` check, mid-download route cancellation, input hotkey guard).
- Repository hygiene checks (zero emojis across Markdown docs, zero private identifiers).

---

## Disclaimer and License

All scripts in this repository are provided strictly for personal backup, technical research, and educational purposes. Respect the target platform's Terms of Service and creator copyrights.

Licensed under the [MIT License](LICENSE).
