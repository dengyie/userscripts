// ==UserScript==
// @name        抖音无水印下载助手 (Douyin Downloader)
// @namespace   https://github.com/dengyie/userscripts
// @version     1.0.3
// @description 抖音网页版无水印高清视频/图集/封面/原声一键下载，双路提取（网络拦截+React Fiber），支持画质选择（过滤无声DASH）与实时进度
// @author      dengyie
// @license     MIT
// @homepageURL https://github.com/dengyie/userscripts
// @supportURL  https://github.com/dengyie/userscripts/issues
// @downloadURL https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js
// @updateURL   https://raw.githubusercontent.com/dengyie/userscripts/main/scripts/douyin-downloader/douyin-downloader.user.js
// @match       https://www.douyin.com/*
// @match       https://douyin.com/*
// @run-at      document-start
// @grant       GM_xmlhttpRequest
// @grant       GM_setClipboard
// @grant       unsafeWindow
// @connect     douyin.com
// @connect     douyinvod.com
// @connect     iesdouyin.com
// @connect     douyinpic.com
// @connect     douyinstatic.com
// @connect     byteimg.com
// @connect     bytedtos.com
// @connect     zjcdn.com
// @connect     snssdk.com
// @connect     amemv.com
// @connect     pstatp.com
// @connect     ixigua.com
// @connect     toutiao.com
// @connect     toutiaovod.com
// ==/UserScript==

(() => {
  'use strict';

  const HOST_ID = 'dy-dl-host';
  const POS_STORAGE_KEY = 'dy_dl_pill_pos';
  const CACHE_LIMIT = 250;
  const DEFAULT_REFERER = 'https://www.douyin.com/';
  const INACTIVITY_TIMEOUT_MS = 45000;

  /** @type {Map<string, any>} */
  const awemeCache = new Map();
  let pageWin;
  try {
    pageWin = typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : window;
  } catch {
    pageWin = window;
  }

  const state = {
    current: null,
    menuOpen: false,
    menuOpenUpward: false,
    downloading: false,
    downloadRunId: 0,
    activeRequest: null,
    hasRenderedOnce: false,
    toastTimer: null,
    pollTimer: null,
    dragCleanup: null,
    uiRefs: null,
  };

  /* -------------------- Utilities & URL Safety -------------------- */

  function sanitizeFilename(input, maxLen = 36) {
    const cleaned = String(input || '')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/[\\/:*?"<>|#\r\n\t]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[._ ]+|[._ ]+$/g, '');
    if (!cleaned) return 'untitled';
    return cleaned.slice(0, maxLen).replace(/[._ ]+$/g, '') || 'untitled';
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function isSafePublicMediaUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (!host) return false;
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.lan') ||
        host.endsWith('.home') ||
        host.endsWith('.arpa')
      ) {
        return false;
      }
      // Reject raw IPv6, IPv4, integer, and hex IP literals so local/mesh endpoints cannot be reached.
      if (host.includes(':')) return false;
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
      if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) return false;
      if (!host.includes('.')) return false;
      return true;
    } catch {
      return false;
    }
  }

  function toPreferredHttps(url) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    if (
      trimmed.startsWith('http://') &&
      /(douyinvod|douyin|iesdouyin|byteimg|douyinpic|douyinstatic)\.com/i.test(trimmed)
    ) {
      return `https://${trimmed.slice(7)}`;
    }
    return trimmed;
  }

  function collectUrlCandidates(list) {
    const out = [];
    const seen = new Set();
    const pushUrl = (raw) => {
      const u = typeof raw === 'string' ? raw : raw && typeof raw.src === 'string' ? raw.src : '';
      if (!u || (!/^https?:\/\//i.test(u) && !u.startsWith('//'))) return;
      const clean = u.replace('/playwm/', '/play/');
      const httpsUrl = toPreferredHttps(clean);
      if (httpsUrl && isSafePublicMediaUrl(httpsUrl) && !seen.has(httpsUrl)) {
        seen.add(httpsUrl);
        out.push(httpsUrl);
      }
      const rawAbsolute = clean.startsWith('//') ? `https:${clean}` : clean;
      if (rawAbsolute.startsWith('http://') && isSafePublicMediaUrl(rawAbsolute) && !seen.has(rawAbsolute)) {
        seen.add(rawAbsolute);
        out.push(rawAbsolute);
      }
    };
    if (Array.isArray(list)) {
      for (const item of list) pushUrl(item);
    } else if (list) {
      pushUrl(list);
    }
    return out;
  }

  function extractFirstUrl(field) {
    if (!field) return '';
    if (typeof field === 'string') {
      const normalized = toPreferredHttps(field);
      return isSafePublicMediaUrl(normalized) ? normalized : '';
    }
    const list = field.urlList || field.url_list || field.downloadUrlList || field.download_url_list || field;
    const urls = collectUrlCandidates(list);
    return urls[0] || '';
  }

  function getResolutionTier(width, height) {
    const maxDim = Math.max(width || 0, height || 0);
    const minDim = Math.min(width || 0, height || 0);
    if (maxDim >= 3840 || minDim >= 2160) return '4K';
    if (maxDim >= 2560 || minDim >= 1440) return '2K';
    if (maxDim >= 1920 || minDim >= 1080) return '1080P';
    if (maxDim >= 1280 || minDim >= 720) return '720P';
    if (minDim > 0) return `${minDim}P`;
    return 'HD';
  }

  /* -------------------- Aweme Normalization & Cache -------------------- */

  function normalizeStreams(video) {
    if (!video || typeof video !== 'object') return [];
    const rawList = Array.isArray(video.bitRateList)
      ? video.bitRateList
      : Array.isArray(video.bit_rate)
        ? video.bit_rate
        : [];

    const dedup = new Map();
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const fmt = String(item.format || '').toLowerCase();
      // Strictly skip DASH streams because they are video-only without audio.
      if (fmt === 'dash') continue;

      const rawAddr = item.playAddr || item.play_addr?.url_list || item.play_addr || [];
      const urls = collectUrlCandidates(rawAddr);
      if (urls.length === 0) continue;
      if (!fmt && urls.every((u) => /[?&/](mime_type=video_dash|format=dash|dash)/i.test(u))) continue;

      const width = Number(item.width || item.play_addr?.width || video.width || 0);
      const height = Number(item.height || item.play_addr?.height || video.height || 0);
      const isH265 =
        Number(item.isH265 ?? item.is_h265 ?? 0) === 1 ||
        /hvc1|hev1|265/i.test(String(item.gearName || item.gear_name || ''));
      const bitRate = Number(item.bitRate ?? item.bit_rate ?? 0);
      const dataSize = Number(item.dataSize ?? item.data_size ?? item.play_addr?.data_size ?? 0);
      const key = `${width}x${height}_${isH265 ? 1 : 0}`;
      const existing = dedup.get(key);
      if (existing && existing.bitRate >= bitRate) continue;

      const tier = getResolutionTier(width, height);
      const codec = isH265 ? 'HEVC' : 'H.264';
      dedup.set(key, {
        key,
        tier,
        codec,
        isH265,
        width,
        height,
        bitRate,
        dataSize,
        gearName: String(item.gearName || item.gear_name || ''),
        urls,
        recommended: false,
      });
    }

    const streams = Array.from(dedup.values());
    if (streams.length === 0) {
      const fallbackUrls = [
        ...collectUrlCandidates(video.playAddr || video.play_addr?.url_list || video.play_addr),
        ...collectUrlCandidates(video.playApi || video.play_api),
      ];
      const uniqueFallback = Array.from(new Set(fallbackUrls));
      if (uniqueFallback.length > 0) {
        const w = Number(video.width || 0);
        const h = Number(video.height || 0);
        streams.push({
          key: `${w}x${h}_0`,
          tier: getResolutionTier(w, h),
          codec: 'H.264',
          isH265: false,
          width: w,
          height: h,
          bitRate: 0,
          dataSize: Number(video.playAddrSize ?? video.play_addr?.data_size ?? 0),
          gearName: 'default',
          urls: uniqueFallback,
          recommended: true,
        });
      }
      return streams;
    }

    const h264Streams = streams
      .filter((s) => !s.isH265)
      .sort((a, b) => b.width * b.height - a.width * a.height || b.bitRate - a.bitRate);
    const recommended =
      h264Streams[0] ||
      streams.slice().sort((a, b) => b.width * b.height - a.width * a.height || b.bitRate - a.bitRate)[0];
    if (recommended) recommended.recommended = true;

    // Sort: recommended H.264 (1080P+ general compatibility) first, then higher-res 4K/2K HEVC, then rest by resolution & bitrate desc.
    streams.sort((a, b) => {
      if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
      const areaDiff = b.width * b.height - a.width * a.height;
      if (areaDiff !== 0) return areaDiff;
      if (a.isH265 !== b.isH265) return a.isH265 ? 1 : -1;
      return b.bitRate - a.bitRate;
    });

    return streams;
  }

  function normalizeImages(rawImages) {
    if (!Array.isArray(rawImages) || rawImages.length === 0) return [];
    const list = [];
    for (const img of rawImages) {
      if (!img || typeof img !== 'object') continue;
      const candidates = [
        ...collectUrlCandidates(img.downloadUrlList || img.download_url_list),
        ...collectUrlCandidates(img.urlList || img.url_list),
      ];
      if (candidates.length === 0) continue;
      const nonWebp = [];
      const webp = [];
      const seen = new Set();
      for (const u of candidates) {
        if (seen.has(u)) continue;
        seen.add(u);
        if (/\.webp(\?|$)/i.test(u)) webp.push(u);
        else nonWebp.push(u);
      }
      list.push({ urls: [...nonWebp, ...webp] });
    }
    return list;
  }

  function normalizeAweme(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.awemeId || raw.aweme_id || raw.groupId || raw.group_id || '').trim();
    if (!/^\d{10,25}$/.test(id)) return null;

    const video = raw.video && typeof raw.video === 'object' ? raw.video : null;
    const streams = normalizeStreams(video);
    const images = normalizeImages(raw.images);
    const playApi = collectUrlCandidates(video?.playApi || video?.play_api)[0] || '';
    if (streams.length === 0 && images.length === 0 && !playApi) return null;

    const awemeType = Number(raw.awemeType ?? raw.aweme_type ?? 0);
    const rawDur = Number(video?.duration || 0);
    const durationSec = rawDur > 1000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
    const author = String(raw.authorInfo?.nickname || raw.author?.nickname || 'douyin').trim() || 'douyin';
    const desc = String(raw.desc || raw.itemTitle || '').replace(/\s+/g, ' ').trim();
    const cover =
      extractFirstUrl(video?.originCover) ||
      extractFirstUrl(video?.origin_cover) ||
      extractFirstUrl(video?.originCoverUrlList) ||
      extractFirstUrl(video?.cover) ||
      extractFirstUrl(video?.coverUrlList);
    const musicUrl = extractFirstUrl(raw.music?.playUrl) || extractFirstUrl(raw.music?.play_url);

    return {
      id,
      awemeType,
      author,
      desc,
      durationSec,
      cover,
      musicUrl,
      playApi,
      streams,
      images,
      isPhotoAlbum: images.length > 0 && (awemeType === 68 || streams.length === 0),
    };
  }

  function mergeRecords(prev, fresh) {
    if (!prev) return fresh;
    if (!fresh) return prev;
    // Prefer fresh when stream counts tie so newly signed CDN URLs replace expired ones.
    const primary = fresh.streams.length >= prev.streams.length ? fresh : prev;
    const secondary = primary === fresh ? prev : fresh;
    const images =
      fresh.images.length >= prev.images.length && fresh.images.length > 0
        ? fresh.images
        : prev.images.length
          ? prev.images
          : fresh.images;
    return {
      ...primary,
      author: primary.author !== 'douyin' ? primary.author : secondary.author,
      desc: primary.desc || secondary.desc,
      durationSec: primary.durationSec || secondary.durationSec,
      cover: primary.cover || secondary.cover,
      musicUrl: primary.musicUrl || secondary.musicUrl,
      playApi: primary.playApi || secondary.playApi,
      images,
      isPhotoAlbum: images.length > 0 && (primary.awemeType === 68 || primary.streams.length === 0),
    };
  }

  function cachePut(record) {
    if (!record || !record.id) return;
    const prev = awemeCache.get(record.id);
    const merged = mergeRecords(prev, record);
    if (prev) awemeCache.delete(record.id);
    awemeCache.set(record.id, merged);
    while (awemeCache.size > CACHE_LIMIT) {
      const oldestKey = awemeCache.keys().next().value;
      awemeCache.delete(oldestKey);
    }
  }

  function ingestJsonPayload(payload, depth = 0) {
    if (!payload || typeof payload !== 'object' || depth > 6) return;
    if (Array.isArray(payload)) {
      for (const item of payload) ingestJsonPayload(item, depth + 1);
      return;
    }
    if ((payload.aweme_id || payload.awemeId) && (payload.video || payload.images)) {
      const rec = normalizeAweme(payload);
      if (rec) cachePut(rec);
    }
    for (const key of [
      'aweme_list',
      'awemeList',
      'aweme_detail',
      'awemeDetail',
      'aweme_info',
      'awemeInfo',
      'data',
      'items',
      'list',
      'cards',
    ]) {
      if (payload[key] && typeof payload[key] === 'object') {
        ingestJsonPayload(payload[key], depth + 1);
      }
    }
  }

  function ingestGenericPayload(root, { maxDepth = 8, maxNodes = 4000 } = {}) {
    if (!root || typeof root !== 'object') return;
    const seen = new WeakSet();
    const queue = [{ node: root, depth: 0 }];
    let visited = 0;

    while (queue.length > 0 && visited < maxNodes) {
      const { node, depth } = queue.shift();
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      visited += 1;

      if (!Array.isArray(node) && (node.aweme_id || node.awemeId) && (node.video || node.images)) {
        const rec = normalizeAweme(node);
        if (rec) cachePut(rec);
      }
      if (depth >= maxDepth) continue;

      const children = Array.isArray(node) ? node : Object.values(node);
      for (const child of children) {
        if (child && typeof child === 'object' && !seen.has(child)) {
          queue.push({ node: child, depth: depth + 1 });
        }
      }
    }
  }

  /* -------------------- Network Response Interceptor -------------------- */

  function isTargetApiUrl(url) {
    return typeof url === 'string' && /\/aweme\/v[12]\/web\//i.test(url);
  }

  function installNetworkHooks() {
    try {
      const origFetch = pageWin.fetch;
      if (typeof origFetch === 'function' && !origFetch.__dyDlWrapped) {
        const wrappedFetch = function (...args) {
          const reqUrl =
            typeof args[0] === 'string' ? args[0] : args[0]?.url || args[0]?.href || '';
          const p = origFetch.apply(this, args);
          if (isTargetApiUrl(reqUrl)) {
            p.then((res) => {
              if (!res || !res.ok) return;
              const ct = res.headers?.get('content-type') || '';
              if (ct && !ct.includes('json') && !ct.includes('text')) return;
              res
                .clone()
                .json()
                .then((data) => ingestJsonPayload(data))
                .catch(() => {});
            }).catch(() => {});
          }
          return p;
        };
        wrappedFetch.__dyDlWrapped = true;
        pageWin.fetch = wrappedFetch;
      }
    } catch {
      // Ignore read-only fetch environments
    }

    try {
      const XHR = pageWin.XMLHttpRequest;
      if (XHR && XHR.prototype && !XHR.prototype.open.__dyDlWrapped) {
        const origOpen = XHR.prototype.open;
        const origSend = XHR.prototype.send;
        XHR.prototype.open = function (method, url, ...rest) {
          this.__dyDlUrl = typeof url === 'string' ? url : url?.href || '';
          return origOpen.call(this, method, url, ...rest);
        };
        XHR.prototype.open.__dyDlWrapped = true;
        XHR.prototype.send = function (...args) {
          if (isTargetApiUrl(this.__dyDlUrl)) {
            this.addEventListener('load', () => {
              try {
                if (this.status < 200 || this.status >= 300) return;
                if (this.responseType === 'json' && this.response && typeof this.response === 'object') {
                  ingestJsonPayload(this.response);
                } else if ((!this.responseType || this.responseType === 'text') && this.responseText) {
                  ingestJsonPayload(JSON.parse(this.responseText));
                }
              } catch {
                // Ignore non-JSON payloads
              }
            });
          }
          return origSend.apply(this, args);
        };
      }
    } catch {
      // Ignore XHR hook failures
    }
  }

  /* -------------------- React Fiber & DOM Extractor -------------------- */

  function isElementVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 50 || r.height <= 50) return false;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  }

  function extractFromFiberElement(el, preferredId) {
    if (!el || typeof el !== 'object') return null;
    const fiberKey = Object.keys(el).find(
      (k) => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
    );
    if (!fiberKey) return null;

    let node = el[fiberKey];
    let bestFallback = null;
    for (let i = 0; i < 48 && node; i += 1) {
      const props = node.memoizedProps;
      if (props && typeof props === 'object') {
        const candidates = [
          props.awemeInfo,
          props.aweme,
          props.awemeDetail,
          props.item,
          props.videoInfo,
          props.data?.awemeInfo,
          props.data?.aweme,
          props.data?.awemeDetail,
        ];
        for (const raw of candidates) {
          const rec = normalizeAweme(raw);
          if (!rec) continue;
          if (!preferredId || rec.id === preferredId) return rec;
          if (!bestFallback) bestFallback = rec;
        }
      }
      node = node.return;
    }
    return bestFallback;
  }

  function findMostCenteredVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    let best = null;
    let bestScore = -Infinity;

    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 120 || r.height < 120) continue;
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dist = Math.hypot(cx - vw / 2, cy - vh / 2);
      const area = r.width * r.height;
      const score = area - dist * 200;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function detectUrlAwemeId() {
    const m = location.pathname.match(/\/(?:video|note)\/(\d{10,25})/);
    if (m) return m[1];
    const q = new URLSearchParams(location.search).get('modal_id');
    if (q && /^\d{10,25}$/.test(q)) return q;
    return '';
  }

  function extractFromRenderDataScript(preferredId) {
    try {
      const el = document.getElementById('RENDER_DATA');
      if (!el || !el.textContent) return null;
      const decoded = JSON.parse(decodeURIComponent(el.textContent));
      ingestGenericPayload(decoded);
      if (preferredId && awemeCache.has(preferredId)) return awemeCache.get(preferredId);
    } catch {
      // Ignore missing or unparseable RENDER_DATA
    }
    return null;
  }

  function resolveCurrentAweme() {
    if (!document.body) return null;

    const activeFeedRaw = document.querySelector('[data-e2e="feed-active-video"]');
    const activeFeed = isElementVisible(activeFeedRaw) ? activeFeedRaw : null;
    const feedVid = activeFeed?.getAttribute('data-e2e-vid') || '';
    const urlVid = detectUrlAwemeId();
    const preferredId = urlVid || feedVid || '';

    const detailSelectors = [
      '[data-e2e="video-detail"]',
      '[data-e2e="detail-video-info"]',
      '[class*="modal"] video',
      'xg-video-container',
    ];
    const roots = [];
    const pushRoot = (el) => {
      if (el && !roots.includes(el)) roots.push(el);
    };

    if (urlVid) {
      for (const sel of detailSelectors) {
        const el = document.querySelector(sel);
        if (isElementVisible(el)) pushRoot(el);
      }
      pushRoot(findMostCenteredVideo());
      if (activeFeed) {
        pushRoot(activeFeed);
        pushRoot(activeFeed.querySelector('video'));
      }
    } else {
      if (activeFeed) {
        pushRoot(activeFeed);
        pushRoot(activeFeed.querySelector('video'));
      }
      for (const sel of detailSelectors) {
        const el = document.querySelector(sel);
        if (isElementVisible(el)) pushRoot(el);
      }
      pushRoot(findMostCenteredVideo());
    }

    let exactMatch = null;
    let firstFallback = null;
    for (const root of roots) {
      const rec = extractFromFiberElement(root, preferredId);
      if (!rec) continue;
      if (!preferredId || rec.id === preferredId) {
        exactMatch = rec;
        break;
      }
      if (!firstFallback) firstFallback = rec;
    }

    if (exactMatch) {
      cachePut(exactMatch);
      return awemeCache.get(exactMatch.id) || exactMatch;
    }
    if (preferredId && awemeCache.has(preferredId)) {
      return awemeCache.get(preferredId);
    }
    if (firstFallback) {
      cachePut(firstFallback);
      return awemeCache.get(firstFallback.id) || firstFallback;
    }

    return extractFromRenderDataScript(preferredId);
  }

  /* -------------------- Download & Clipboard Engine -------------------- */

  function isCurrentRun(runId) {
    return state.downloading && runId === state.downloadRunId;
  }

  function triggerBlobDownload(blob, filename) {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
  }

  async function isValidMp4Blob(blob) {
    if (!blob || blob.size < 4096) return false;
    try {
      const buf = await blob.slice(0, 16).arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.length < 8) return false;
      // Check ASCII 'ftyp' at bytes 4..7
      return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
    } catch {
      return false;
    }
  }

  function gmFetchBlob(url, { runId, onProgress }) {
    return new Promise((resolve, reject) => {
      if (!isCurrentRun(runId)) {
        reject(new Error('CANCELLED'));
        return;
      }
      if (!isSafePublicMediaUrl(url)) {
        reject(new Error('UNSAFE_URL'));
        return;
      }

      let settled = false;
      let watchdog = null;
      let req = null;

      const clearWatchdog = () => {
        if (watchdog) {
          clearTimeout(watchdog);
          watchdog = null;
        }
      };

      const cleanup = () => {
        clearWatchdog();
        if (req && state.activeRequest === req) {
          state.activeRequest = null;
        }
      };

      const finishOk = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };

      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const resetWatchdog = () => {
        clearWatchdog();
        watchdog = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            req?.abort?.();
          } catch {
            // Ignore abort errors on watchdog timeout
          }
          reject(new Error('TIMEOUT'));
        }, INACTIVITY_TIMEOUT_MS);
      };

      resetWatchdog();

      req = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        headers: {
          Referer: DEFAULT_REFERER,
        },
        onprogress: (ev) => {
          if (settled) return;
          resetWatchdog();
          if (isCurrentRun(runId) && typeof onProgress === 'function') {
            onProgress(ev);
          }
        },
        onload: (res) => {
          if (settled) return;
          if (!isCurrentRun(runId)) {
            finishErr(new Error('CANCELLED'));
            return;
          }
          if (res.status !== 200 && res.status !== 206) {
            finishErr(new Error(`HTTP ${res.status}`));
            return;
          }
          if (!res.response || typeof res.response.slice !== 'function') {
            finishErr(new Error('EMPTY_BLOB'));
            return;
          }
          finishOk(res.response);
        },
        onerror: () => finishErr(new Error('NETWORK_ERROR')),
        ontimeout: () => finishErr(new Error('TIMEOUT')),
        onabort: () => finishErr(new Error('CANCELLED')),
      });

      if (!settled) {
        if (isCurrentRun(runId)) {
          state.activeRequest = req;
        } else {
          try {
            req?.abort?.();
          } catch {
            // Ignore abort errors
          }
          finishErr(new Error('CANCELLED'));
        }
      }
    });
  }

  async function downloadWithFallback(urls, { runId, expectMp4, filename, labelPrefix }) {
    let lastError = null;

    for (let i = 0; i < urls.length; i += 1) {
      if (!isCurrentRun(runId)) throw new Error('CANCELLED');
      const url = urls[i];
      const attemptStart = Date.now();
      try {
        const blob = await gmFetchBlob(url, {
          runId,
          onProgress: (ev) => {
            if (!isCurrentRun(runId)) return;
            if (ev.lengthComputable && ev.total > 0) {
              const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
              const elapsedSec = Math.max(0.2, (Date.now() - attemptStart) / 1000);
              const speedMbps = (ev.loaded / (1024 * 1024) / elapsedSec).toFixed(1);
              setProgressUI(pct, `${labelPrefix} ${pct}% · ${speedMbps} MB/s`);
            } else if (ev.loaded > 0) {
              setProgressUI(35, `${labelPrefix} ${formatBytes(ev.loaded)}`);
            }
          },
        });

        if (!isCurrentRun(runId)) throw new Error('CANCELLED');

        if (expectMp4) {
          const valid = await isValidMp4Blob(blob);
          if (!valid) {
            lastError = new Error('INVALID_MP4_HEADER');
            continue;
          }
        } else if (blob.size < 256) {
          lastError = new Error('SMALL_RESPONSE');
          continue;
        }

        if (!isCurrentRun(runId)) throw new Error('CANCELLED');
        triggerBlobDownload(blob, filename);
        return blob.size;
      } catch (err) {
        lastError = err;
        if (err && err.message === 'CANCELLED') throw err;
      }
    }

    throw lastError || new Error('ALL_URLS_FAILED');
  }

  function buildBaseName(record) {
    const author = sanitizeFilename(record.author, 20);
    const desc = sanitizeFilename(record.desc, 36);
    return `${record.id}_${author}_${desc}`;
  }

  function cancelActiveDownload() {
    if (!state.downloading) return;
    state.downloadRunId += 1;
    const req = state.activeRequest;
    state.activeRequest = null;
    state.downloading = false;
    try {
      req?.abort?.();
    } catch {
      // Ignore abort errors
    }
    setProgressUI(0, '');
    showToast('已取消下载', 'info');
    renderCurrent();
  }

  async function startVideoDownload(record, stream) {
    if (!record || !stream) return;
    if (state.downloading) {
      cancelActiveDownload();
      return;
    }

    const candidates = Array.from(
      new Set([...(stream.urls || []), ...(record.playApi ? [record.playApi] : [])])
    ).filter(isSafePublicMediaUrl);
    if (candidates.length === 0) {
      showToast('未找到可下载的视频地址', 'error');
      return;
    }

    const runId = ++state.downloadRunId;
    const filename = `${buildBaseName(record)}_${stream.tier}.mp4`;
    state.downloading = true;
    state.menuOpen = false;
    setProgressUI(4, `下载 ${stream.tier}...`);
    renderCurrent();

    try {
      const size = await downloadWithFallback(candidates, {
        runId,
        expectMp4: true,
        filename,
        labelPrefix: stream.tier,
      });
      if (!isCurrentRun(runId)) return;
      setProgressUI(100, '完成');
      showToast(`已保存 ${stream.tier} (${formatBytes(size)})`, 'success');
    } catch (err) {
      if (runId !== state.downloadRunId || err?.message === 'CANCELLED') return;
      showToast(`下载失败: ${err?.message || '未知错误'}`, 'error');
    } finally {
      if (runId === state.downloadRunId) {
        state.downloading = false;
        state.activeRequest = null;
        setTimeout(() => {
          if (!state.downloading && runId === state.downloadRunId) {
            setProgressUI(0, '');
          }
        }, 1000);
        renderCurrent();
      }
    }
  }

  async function startAlbumDownload(record) {
    if (!record || !record.images.length) return;
    if (state.downloading) {
      cancelActiveDownload();
      return;
    }

    const runId = ++state.downloadRunId;
    const base = buildBaseName(record);
    state.downloading = true;
    state.menuOpen = false;
    renderCurrent();

    let okCount = 0;
    try {
      for (let i = 0; i < record.images.length; i += 1) {
        if (!isCurrentRun(runId)) throw new Error('CANCELLED');
        const imgItem = record.images[i];
        const imgUrls = Array.isArray(imgItem?.urls) ? imgItem.urls : collectUrlCandidates(imgItem);
        if (imgUrls.length === 0) continue;
        const extMatch = imgUrls[0].match(/\.(png|jpe?g|webp)(?:$|\?)/i);
        const ext = extMatch ? extMatch[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
        const filename = `${base}_${String(i + 1).padStart(2, '0')}.${ext}`;
        setProgressUI(
          Math.round(((i + 0.5) / record.images.length) * 100),
          `图集 ${i + 1}/${record.images.length}`
        );
        await downloadWithFallback(imgUrls, {
          runId,
          expectMp4: false,
          filename,
          labelPrefix: `图 ${i + 1}/${record.images.length}`,
        });
        okCount += 1;
        if (i < record.images.length - 1) {
          await new Promise((r) => setTimeout(r, 250));
          if (!isCurrentRun(runId)) throw new Error('CANCELLED');
        }
      }
      if (!isCurrentRun(runId)) return;
      showToast(`图集下载完成 (${okCount}/${record.images.length} 张)`, 'success');
    } catch (err) {
      if (runId !== state.downloadRunId || err?.message === 'CANCELLED') return;
      showToast(`图集下载中断 (${okCount}/${record.images.length}): ${err?.message || '错误'}`, 'error');
    } finally {
      if (runId === state.downloadRunId) {
        state.downloading = false;
        state.activeRequest = null;
        setProgressUI(0, '');
        renderCurrent();
      }
    }
  }

  async function startSingleAssetDownload(url, filename, label) {
    if (!url || state.downloading) return;
    const runId = ++state.downloadRunId;
    state.downloading = true;
    state.menuOpen = false;
    setProgressUI(10, `下载${label}...`);
    renderCurrent();

    try {
      const size = await downloadWithFallback([url], {
        runId,
        expectMp4: false,
        filename,
        labelPrefix: label,
      });
      if (!isCurrentRun(runId)) return;
      showToast(`${label}已保存 (${formatBytes(size)})`, 'success');
    } catch (err) {
      if (runId !== state.downloadRunId || err?.message === 'CANCELLED') return;
      showToast(`${label}下载失败: ${err?.message || '错误'}`, 'error');
    } finally {
      if (runId === state.downloadRunId) {
        state.downloading = false;
        state.activeRequest = null;
        setProgressUI(0, '');
        renderCurrent();
      }
    }
  }

  async function copyLink(url) {
    if (!url) {
      showToast('暂无可复制的直链', 'error');
      return;
    }
    try {
      if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(url, 'text');
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      }
      showToast('无水印直链已复制', 'success');
    } catch {
      try {
        await navigator.clipboard.writeText(url);
        showToast('无水印直链已复制', 'success');
      } catch {
        showToast('复制失败，请检查剪贴板权限', 'error');
      }
    }
  }

  /* -------------------- Isolated Shadow DOM UI -------------------- */

  const UI_STYLES = `
    :host {
      all: initial;
      position: fixed;
      top: 76px;
      right: 24px;
      z-index: 2147483640;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      color: #f8f9fa;
      user-select: none;
    }
    * { box-sizing: border-box; }
    .wrap { position: relative; display: inline-block; }
    .pill {
      position: relative;
      display: inline-flex;
      align-items: center;
      height: 38px;
      border-radius: 999px;
      background: rgba(22, 24, 35, 0.88);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
      overflow: hidden;
      transition: border-color 0.18s ease, box-shadow 0.18s ease;
    }
    .pill:hover { border-color: rgba(254, 44, 85, 0.65); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48); }
    .progress-fill {
      position: absolute;
      left: 0; top: 0; bottom: 0;
      width: 0%;
      background: linear-gradient(90deg, rgba(254, 44, 85, 0.38), rgba(254, 44, 85, 0.62));
      pointer-events: none;
      transition: width 0.12s linear;
    }
    .drag-grip {
      position: relative;
      z-index: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 100%;
      cursor: grab;
      touch-action: none;
      color: rgba(255, 255, 255, 0.45);
      padding-left: 6px;
    }
    .drag-grip:active { cursor: grabbing; color: rgba(255, 255, 255, 0.85); }
    .btn-main, .btn-caret {
      position: relative;
      z-index: 1;
      border: none;
      background: transparent;
      color: #fff;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 100%;
      font-size: 13px;
      font-weight: 600;
      padding: 0 10px 0 4px;
      white-space: nowrap;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .btn-main:hover:not(:disabled), .btn-caret:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.08);
    }
    .btn-main:disabled, .btn-caret:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .btn-caret {
      padding: 0 11px 0 8px;
      border-left: 1px solid rgba(255, 255, 255, 0.12);
    }
    .icon { width: 15px; height: 15px; flex-shrink: 0; }
    .dot-accent { color: #fe2c55; }
    .menu {
      position: absolute;
      top: calc(100% + 8px);
      right: 0;
      z-index: 1;
      width: 288px;
      max-width: calc(100vw - 16px);
      overflow-y: auto;
      border-radius: 14px;
      background: rgba(22, 24, 35, 0.94);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.52);
      padding: 12px;
      display: none;
      flex-direction: column;
      gap: 10px;
    }
    .menu.open { display: flex; }
    .meta {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding-bottom: 8px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    }
    .meta-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.72);
    }
    .meta-author { font-weight: 600; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta-dur { font-variant-numeric: tabular-nums; flex-shrink: 0; color: rgba(255, 255, 255, 0.6); }
    .meta-desc {
      font-size: 12px;
      line-height: 1.4;
      color: rgba(255, 255, 255, 0.85);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .stream-list { display: flex; flex-direction: column; gap: 5px; max-height: 220px; overflow-y: auto; }
    .stream-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 10px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.04);
      color: #fff;
      cursor: pointer;
      font-size: 12px;
      text-align: left;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .stream-btn:hover { background: rgba(254, 44, 85, 0.18); border-color: rgba(254, 44, 85, 0.55); }
    .stream-btn.rec { border-color: rgba(254, 44, 85, 0.45); background: rgba(254, 44, 85, 0.1); }
    .stream-left { display: flex; align-items: center; gap: 6px; font-weight: 600; }
    .badge {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.12);
      color: rgba(255, 255, 255, 0.88);
    }
    .badge.rec { background: #fe2c55; color: #fff; }
    .stream-size { font-size: 11px; color: rgba(255, 255, 255, 0.68); font-variant-numeric: tabular-nums; }
    .actions {
      display: flex;
      gap: 6px;
      padding-top: 4px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
    }
    .act-btn {
      flex: 1;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.05);
      color: rgba(255, 255, 255, 0.9);
      border-radius: 8px;
      padding: 6px 8px;
      font-size: 12px;
      cursor: pointer;
      text-align: center;
      transition: background 0.14s ease;
    }
    .act-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); }
    .act-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .hint { font-size: 11px; color: rgba(255, 255, 255, 0.48); text-align: right; }
    .toast {
      position: absolute;
      top: calc(100% + 8px);
      right: 0;
      z-index: 2;
      width: max-content;
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 12px;
      background: rgba(22, 24, 35, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
      display: none;
      max-width: 288px;
    }
    .toast.show { display: block; }
    .toast.success { border-color: rgba(34, 197, 94, 0.65); color: #86efac; }
    .toast.error { border-color: rgba(239, 68, 68, 0.7); color: #fca5a5; }
    .toast.info { border-color: rgba(255, 255, 255, 0.25); color: #e5e7eb; }
  `;

  function setProgressUI(pct, text) {
    if (!state.uiRefs) return;
    const { progressFill, mainLabel } = state.uiRefs;
    progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (text) mainLabel.textContent = text;
  }

  function showToast(msg, type = 'info') {
    if (!state.uiRefs) return;
    const { toast } = state.uiRefs;
    toast.textContent = msg;
    toast.className = `toast show ${type}`;
    updateToastPlacement();
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.className = 'toast';
    }, 3500);
  }

  function clampHostPosition(host) {
    if (!host) return;
    try {
      const saved = JSON.parse(localStorage.getItem(POS_STORAGE_KEY) || 'null');
      if (!saved || !Number.isFinite(saved.left) || !Number.isFinite(saved.top)) return;
      const rect = host.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - (rect.width || 160) - 8);
      const maxY = Math.max(8, window.innerHeight - (rect.height || 44) - 8);
      const x = Math.max(8, Math.min(maxX, saved.left));
      const y = Math.max(8, Math.min(maxY, saved.top));
      host.style.left = `${x}px`;
      host.style.top = `${y}px`;
      host.style.right = 'auto';
    } catch {
      // Ignore invalid stored coordinates
    }
  }

  function applyHorizontalAnchor(el, r, vw, fallbackW) {
    const elW = Math.min(el.offsetWidth || fallbackW, Math.max(160, vw - 16));
    const onLeftHalf = r.left + r.width / 2 < vw / 2;
    const rawLeft = onLeftHalf ? r.left : r.right - elW;
    const clampedLeft = Math.max(8, Math.min(vw - elW - 8, rawLeft));
    if (Math.abs(clampedLeft - r.left) < 1) {
      el.style.left = '0px';
      el.style.right = 'auto';
    } else if (Math.abs(clampedLeft - (r.right - elW)) < 1) {
      el.style.left = 'auto';
      el.style.right = '0px';
    } else {
      el.style.left = `${Math.round(clampedLeft - r.left)}px`;
      el.style.right = 'auto';
    }
  }

  function updateToastPlacement() {
    if (!state.uiRefs) return;
    const { host, menu, toast } = state.uiRefs;
    const r = host.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    applyHorizontalAnchor(toast, r, vw, 200);
    const menuGap = state.menuOpen ? (menu.offsetHeight || 0) + 8 : 0;
    const spaceBelow = Math.max(0, vh - r.bottom - 8);
    const spaceAbove = Math.max(0, r.top - 8);
    if (!state.menuOpen) {
      if (spaceBelow >= 44 || spaceBelow >= spaceAbove) {
        toast.style.top = 'calc(100% + 8px)';
        toast.style.bottom = 'auto';
      } else {
        toast.style.bottom = 'calc(100% + 8px)';
        toast.style.top = 'auto';
      }
      return;
    }
    if (state.menuOpenUpward) {
      if (spaceBelow >= 44) {
        toast.style.top = 'calc(100% + 8px)';
        toast.style.bottom = 'auto';
      } else {
        toast.style.bottom = `calc(100% + ${menuGap + 8}px)`;
        toast.style.top = 'auto';
      }
    } else if (spaceAbove >= 44) {
      toast.style.bottom = 'calc(100% + 8px)';
      toast.style.top = 'auto';
    } else {
      toast.style.top = `calc(100% + ${menuGap + 8}px)`;
      toast.style.bottom = 'auto';
    }
  }

  function updateMenuPlacement() {
    if (!state.uiRefs) return;
    const { host, menu } = state.uiRefs;
    const r = host.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    applyHorizontalAnchor(menu, r, vw, 288);
    const spaceBelow = Math.max(0, vh - r.bottom - 8);
    const spaceAbove = Math.max(0, r.top - 8);
    const naturalH = menu.scrollHeight || menu.offsetHeight || 320;
    const openUpward = spaceBelow < naturalH + 8 && spaceAbove > spaceBelow;
    state.menuOpenUpward = openUpward;
    if (openUpward) {
      menu.style.top = 'auto';
      menu.style.bottom = 'calc(100% + 8px)';
      menu.style.maxHeight = `${Math.max(180, Math.floor(spaceAbove - 8))}px`;
    } else {
      menu.style.bottom = 'auto';
      menu.style.top = 'calc(100% + 8px)';
      menu.style.maxHeight = `${Math.max(180, Math.floor(spaceBelow - 8))}px`;
    }
    updateToastPlacement();
  }

  function setupDrag(host, grip) {
    if (typeof state.dragCleanup === 'function') {
      state.dragCleanup();
      state.dragCleanup = null;
    }

    let dragging = false;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    grip.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      dragging = true;
      activePointerId = ev.pointerId ?? null;
      const r = host.getBoundingClientRect();
      startX = ev.clientX;
      startY = ev.clientY;
      origLeft = r.left;
      origTop = r.top;
      try {
        if (activePointerId !== null) grip.setPointerCapture(activePointerId);
      } catch {
        // Ignore capture failures on synthetic or unsupported pointers
      }
      ev.preventDefault();
    });

    const handleMove = (ev) => {
      if (!dragging) return;
      if (activePointerId !== null && ev.pointerId !== undefined && ev.pointerId !== activePointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      const r = host.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - r.width - 8);
      const maxY = Math.max(8, window.innerHeight - r.height - 8);
      const left = Math.max(8, Math.min(maxX, origLeft + dx));
      const top = Math.max(8, Math.min(maxY, origTop + dy));
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
      host.style.right = 'auto';
    };

    const finishDrag = (ev) => {
      if (!dragging) return;
      if (activePointerId !== null && ev?.pointerId !== undefined && ev.pointerId !== activePointerId) return;
      dragging = false;
      if (activePointerId !== null) {
        try {
          grip.releasePointerCapture(activePointerId);
        } catch {
          // Ignore release failures when capture was not active
        }
        activePointerId = null;
      }
      const r = host.getBoundingClientRect();
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) }));
      } catch {
        // Ignore storage errors
      }
      updateMenuPlacement();
    };

    window.addEventListener('pointermove', handleMove, true);
    window.addEventListener('pointerup', finishDrag, true);
    window.addEventListener('pointercancel', finishDrag, true);
    state.dragCleanup = () => {
      dragging = false;
      activePointerId = null;
      window.removeEventListener('pointermove', handleMove, true);
      window.removeEventListener('pointerup', finishDrag, true);
      window.removeEventListener('pointercancel', finishDrag, true);
    };
  }

  function renderCurrent() {
    if (!state.uiRefs) return;
    const {
      mainBtn,
      mainLabel,
      caretBtn,
      menu,
      metaAuthor,
      metaDur,
      metaDesc,
      streamList,
      copyBtn,
      coverBtn,
      musicBtn,
    } = state.uiRefs;
    const rec = state.current;

    if (!rec) {
      if (!state.downloading) mainLabel.textContent = '未检测到视频';
      mainBtn.disabled = !state.downloading;
      caretBtn.disabled = true;
      menu.classList.remove('open');
      state.menuOpen = false;
      updateToastPlacement();
      return;
    }

    mainBtn.disabled = false;
    caretBtn.disabled = false;

    const defaultStream = rec.streams.find((s) => s.recommended) || rec.streams[0] || null;
    if (!state.downloading) {
      if (rec.isPhotoAlbum) {
        mainLabel.textContent = `下载图集 (${rec.images.length})`;
      } else if (defaultStream) {
        mainLabel.textContent = `下载 ${defaultStream.tier}`;
      } else {
        mainLabel.textContent = '下载视频';
      }
    }

    menu.classList.toggle('open', state.menuOpen);
    if (!state.menuOpen) {
      updateToastPlacement();
      return;
    }

    metaAuthor.textContent = `@${rec.author}`;
    metaDur.textContent = rec.isPhotoAlbum ? `${rec.images.length} 张图片` : formatDuration(rec.durationSec);
    metaDesc.textContent = rec.desc || `作品 ID: ${rec.id}`;

    streamList.replaceChildren();
    if (rec.streams.length > 0) {
      for (const s of rec.streams) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `stream-btn${s.recommended ? ' rec' : ''}`;

        const left = document.createElement('span');
        left.className = 'stream-left';
        left.textContent = `${s.tier}`;

        const codecBadge = document.createElement('span');
        codecBadge.className = 'badge';
        codecBadge.textContent = s.codec;
        left.appendChild(codecBadge);

        if (s.recommended) {
          const recBadge = document.createElement('span');
          recBadge.className = 'badge rec';
          recBadge.textContent = '推荐';
          left.appendChild(recBadge);
        }

        const sizeSpan = document.createElement('span');
        sizeSpan.className = 'stream-size';
        const dimText = s.width && s.height ? `${s.width}×${s.height}` : '';
        const sizeText = formatBytes(s.dataSize);
        sizeSpan.textContent = [sizeText, dimText].filter(Boolean).join(' · ') || 'MP4';

        btn.append(left, sizeSpan);
        btn.addEventListener('click', () => startVideoDownload(rec, s));
        streamList.appendChild(btn);
      }
    }

    if (rec.images.length > 0) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `stream-btn${rec.isPhotoAlbum ? ' rec' : ''}`;
      btn.textContent = `批量保存全部无水印原图 (${rec.images.length} 张)`;
      btn.addEventListener('click', () => startAlbumDownload(rec));
      streamList.appendChild(btn);
    }

    const bestDirectUrl = defaultStream?.urls?.[0] || rec.images?.[0]?.urls?.[0] || rec.playApi || '';
    copyBtn.disabled = !bestDirectUrl;
    copyBtn.onclick = () => copyLink(bestDirectUrl);

    coverBtn.disabled = !rec.cover || state.downloading;
    coverBtn.onclick = () => startSingleAssetDownload(rec.cover, `${buildBaseName(rec)}_cover.jpg`, '封面');

    musicBtn.disabled = !rec.musicUrl || state.downloading;
    musicBtn.onclick = () => startSingleAssetDownload(rec.musicUrl, `${buildBaseName(rec)}_audio.mp3`, '原声');
    updateMenuPlacement();
  }

  function createSvgEl(pathD, extra = {}) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('class', extra.className || 'icon');
    for (const d of Array.isArray(pathD) ? pathD : [pathD]) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function mountUI() {
    if (!document.body || document.getElementById(HOST_ID)) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = UI_STYLES;

    const wrap = document.createElement('div');
    wrap.className = 'wrap';

    const pill = document.createElement('div');
    pill.className = 'pill';

    const progressFill = document.createElement('div');
    progressFill.className = 'progress-fill';

    const grip = document.createElement('div');
    grip.className = 'drag-grip';
    grip.title = '拖动位置';
    grip.appendChild(createSvgEl(['M9 5h.01', 'M9 12h.01', 'M9 19h.01', 'M15 5h.01', 'M15 12h.01', 'M15 19h.01']));

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'btn-main';
    mainBtn.disabled = true;
    mainBtn.title = '下载当前无水印视频 (快捷键 Shift+D)';
    const dlIcon = createSvgEl(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'], {
      className: 'icon dot-accent',
    });
    const mainLabel = document.createElement('span');
    mainLabel.textContent = '检测中...';
    mainBtn.append(dlIcon, mainLabel);

    const caretBtn = document.createElement('button');
    caretBtn.type = 'button';
    caretBtn.className = 'btn-caret';
    caretBtn.disabled = true;
    caretBtn.title = '选择画质或更多操作';
    caretBtn.appendChild(createSvgEl('M6 9l6 6 6-6'));

    pill.append(progressFill, grip, mainBtn, caretBtn);

    const menu = document.createElement('div');
    menu.className = 'menu';

    const meta = document.createElement('div');
    meta.className = 'meta';
    const metaTop = document.createElement('div');
    metaTop.className = 'meta-top';
    const metaAuthor = document.createElement('span');
    metaAuthor.className = 'meta-author';
    const metaDur = document.createElement('span');
    metaDur.className = 'meta-dur';
    metaTop.append(metaAuthor, metaDur);
    const metaDesc = document.createElement('div');
    metaDesc.className = 'meta-desc';
    meta.append(metaTop, metaDesc);

    const streamList = document.createElement('div');
    streamList.className = 'stream-list';

    const actions = document.createElement('div');
    actions.className = 'actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'act-btn';
    copyBtn.textContent = '复制直链';
    const coverBtn = document.createElement('button');
    coverBtn.type = 'button';
    coverBtn.className = 'act-btn';
    coverBtn.textContent = '下载封面';
    const musicBtn = document.createElement('button');
    musicBtn.type = 'button';
    musicBtn.className = 'act-btn';
    musicBtn.textContent = '下载原声';
    actions.append(copyBtn, coverBtn, musicBtn);

    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = '快捷键 Shift+D 快速下载 · 仅保留音画完整 MP4';

    menu.append(meta, streamList, actions, hint);

    const toast = document.createElement('div');
    toast.className = 'toast';

    wrap.append(pill, menu, toast);
    shadow.append(styleEl, wrap);
    document.body.appendChild(host);

    state.uiRefs = {
      host,
      wrap,
      progressFill,
      mainBtn,
      mainLabel,
      caretBtn,
      menu,
      metaAuthor,
      metaDur,
      metaDesc,
      streamList,
      copyBtn,
      coverBtn,
      musicBtn,
      toast,
    };

    setupDrag(host, grip);
    clampHostPosition(host);

    mainBtn.addEventListener('click', () => {
      if (state.downloading) {
        cancelActiveDownload();
        return;
      }
      const rec = state.current || resolveCurrentAweme();
      if (!rec) return;
      if (rec.isPhotoAlbum) {
        startAlbumDownload(rec);
        return;
      }
      const best = rec.streams.find((s) => s.recommended) || rec.streams[0];
      if (best) startVideoDownload(rec, best);
    });

    caretBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      state.current = resolveCurrentAweme() || state.current;
      state.menuOpen = !state.menuOpen;
      renderCurrent();
    });
  }

  function refreshActiveAweme() {
    if (document.hidden) return;
    if (!document.getElementById(HOST_ID)) mountUI();
    const next = resolveCurrentAweme();
    const prevId = state.current?.id || '';
    const nextId = next?.id || '';
    const prevCount = state.current?.streams?.length || 0;
    const nextCount = next?.streams?.length || 0;
    const prevImgCount = state.current?.images?.length || 0;
    const nextImgCount = next?.images?.length || 0;
    if (
      !state.hasRenderedOnce ||
      nextId !== prevId ||
      nextCount !== prevCount ||
      prevImgCount !== nextImgCount ||
      (next && !state.current)
    ) {
      state.current = next;
      state.hasRenderedOnce = true;
      renderCurrent();
    }
  }

  /* -------------------- Bootstrap -------------------- */

  installNetworkHooks();

  const startObserver = () => {
    mountUI();
    refreshActiveAweme();
    if (!state.pollTimer) {
      state.pollTimer = setInterval(refreshActiveAweme, 800);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }

  document.addEventListener('click', (ev) => {
    if (!state.menuOpen) return;
    const host = state.uiRefs?.host;
    if (host && typeof ev.composedPath === 'function' && ev.composedPath().includes(host)) return;
    state.menuOpen = false;
    renderCurrent();
  });

  window.addEventListener('resize', () => {
    clampHostPosition(state.uiRefs?.host);
    if (state.menuOpen) {
      updateMenuPlacement();
    } else {
      updateToastPlacement();
    }
  });
  window.addEventListener('popstate', () => setTimeout(refreshActiveAweme, 200));
  window.addEventListener('hashchange', () => setTimeout(refreshActiveAweme, 200));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) setTimeout(refreshActiveAweme, 150);
  });

  document.addEventListener('keydown', (ev) => {
    if (!ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    if (ev.key !== 'D' && ev.key !== 'd') return;
    const tag = ev.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target?.isContentEditable) return;
    ev.preventDefault();
    if (state.downloading) {
      cancelActiveDownload();
      return;
    }
    const rec = state.current || resolveCurrentAweme();
    if (!rec) {
      showToast('当前页面未检测到视频', 'error');
      return;
    }
    if (rec.isPhotoAlbum) {
      startAlbumDownload(rec);
    } else {
      const best = rec.streams.find((s) => s.recommended) || rec.streams[0];
      if (best) startVideoDownload(rec, best);
    }
  });
})();
