# Douyin Downloader

A clean, self-contained userscript for downloading watermark-free videos, multi-image photo albums (`awemeType=68`), original covers, and audio tracks directly from the Douyin web interface.

- **One-Click Install**: [douyin-downloader.user.js](https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js)
- **Current Version**: `1.0.3`
- **Target Matches**: `https://www.douyin.com/*`, `https://douyin.com/*`

## Capabilities

- **Dual Extraction Pipeline**:
  - Hooks `fetch` and `XMLHttpRequest` at `@run-at document-start` for `/aweme/v1|v2/web/` API responses and caches payloads in a bounded `250`-item LRU cache.
  - Inspects React Fiber trees of visible video/feed containers when navigating recommendations, user profiles, modal dialogs, search results, or direct detail URLs, with `RENDER_DATA` fallback.
- **Audio-Video Integrity Guard**:
  - Automatically skips silent `dash` video-only tracks.
  - Prioritizes the highest-resolution H.264 stream as the one-click default for broad player compatibility, while listing 4K/2K HEVC and lower resolutions in the quality selector menu.
- **Hybrid Photo Album Support**:
  - Recognizes `awemeType=68` photo-video albums, ranks non-WebP original images first for batch download, and keeps paired video streams selectable in the menu.
- **UI, Shortcuts, and Reliability**:
  - Encapsulated Shadow DOM floating pill (`#dy-dl-host`) with real-time progress bar and throughput (`MB/s`), four-quadrant anti-overflow menu/toast positioning, and persisted drag coordinates.
  - Global `Shift+D` hotkey (ignored inside `INPUT`, `TEXTAREA`, `SELECT`, and `contentEditable`) triggers the default download or cancels an active transfer even after navigating to a non-video SPA route.
  - Validates downloaded MP4 files for a valid `ftyp` box before saving and automatically falls back across redundant CDN URLs on transient failures.

## Permissions and Security

| Directive | Value / Scope | Rationale |
| :--- | :--- | :--- |
| `@grant` | `GM_xmlhttpRequest`, `GM_setClipboard`, `unsafeWindow` | Cross-origin CDN blob fetches with `Referer`, clipboard copy, and early page-context fetch/XHR wrapping |
| `@connect` | 14 explicit ByteDance/Douyin CDN domains | Avoids wildcard `@connect *` while preventing extension confirmation popups during multi-CDN fallback |

Explicitly listed `@connect` domains:
`douyin.com`, `douyinvod.com`, `iesdouyin.com`, `douyinpic.com`, `douyinstatic.com`, `byteimg.com`, `bytedtos.com`, `zjcdn.com`, `snssdk.com`, `amemv.com`, `pstatp.com`, `ixigua.com`, `toutiao.com`, `toutiaovod.com`.

Downloaded URLs must also pass `isSafePublicMediaUrl()` (public `http:`/`https:` hostnames only; rejects `localhost`, internal suffixes, and IP literals).

## Changelog

- **v1.0.3**:
  - Public repository release under MIT License with GitHub Raw `@downloadURL` / `@updateURL`.
  - Moved drag `pointermove` / `pointerup` / `pointercancel` listeners to `window` capture phase with `touch-action: none` and guarded `setPointerCapture` for reliable fast drags.
- **v1.0.2**:
  - Converted selector menu and toast notifications to `.wrap`-relative absolute positioning with four-quadrant viewport clamping so opening the menu near bottom/right edges never shifts the pill or clips content.
  - Kept the cancel control and `Shift+D` active while transferring even if SPA navigation transitions to a page without a detected video.
- **v1.0.1**:
  - Filtered DASH-by-URL fallback streams, sorted non-WebP album images first, added concurrent `downloadRunId` guards and request abort handling, added 45s inactivity timeout, and tightened SSRF URL validation.
- **v1.0.0**:
  - Initial release with dual network/Fiber extraction, Shadow DOM pill UI, MP4 `ftyp` check, cover/audio/direct-link helpers, and explicit `@connect` allowlist.

## Disclaimer

For personal archiving and study only. Respect copyright laws and platform terms of service.
