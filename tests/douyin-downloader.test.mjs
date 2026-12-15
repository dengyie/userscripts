import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '../scripts/douyin-downloader/douyin-downloader.user.js');
const RAW_SOURCE = fs.readFileSync(SCRIPT_PATH, 'utf8');

function createHarness({ pathname = '/discover', search = '', onRequest = null } = {}) {
  const docListeners = {};
  const winListeners = {};
  const abortedReqs = [];
  const gmCalls = [];
  const savedDownloads = [];
  let blobSeq = 0;

  function makeElement(tag, id = '') {
    const listeners = {};
    const classes = new Set();
    const attrs = {};
    const children = [];

    const syncDimensions = () => {
      if (classes.has('menu') && classes.has('open')) {
        el.offsetWidth = 288;
        el.offsetHeight = 320;
        el.scrollHeight = 340;
      } else if (classes.has('toast') && classes.has('show')) {
        el.offsetWidth = 160;
        el.offsetHeight = 30;
      } else if (classes.has('menu') || classes.has('toast')) {
        el.offsetWidth = 0;
        el.offsetHeight = 0;
        el.scrollHeight = 0;
      }
    };

    const el = {
      tagName: tag.toUpperCase(),
      id,
      style: {},
      children,
      disabled: false,
      textContent: '',
      title: '',
      type: '',
      offsetWidth: 0,
      offsetHeight: 0,
      scrollHeight: 0,
      classList: {
        add: (...items) => {
          items.forEach((x) => classes.add(x));
          syncDimensions();
        },
        remove: (...items) => {
          items.forEach((x) => classes.delete(x));
          syncDimensions();
        },
        toggle: (item, force) => {
          if (force === undefined) {
            if (classes.has(item)) classes.delete(item);
            else classes.add(item);
          } else if (force) {
            classes.add(item);
          } else {
            classes.delete(item);
          }
          syncDimensions();
        },
        contains: (item) => classes.has(item),
      },
      set className(val) {
        classes.clear();
        String(val || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
        syncDimensions();
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      appendChild(child) {
        children.push(child);
        return child;
      },
      append(...nodes) {
        children.push(...nodes);
      },
      replaceChildren(...nodes) {
        children.length = 0;
        children.push(...nodes);
      },
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      getAttribute(k) {
        return attrs[k] ?? null;
      },
      addEventListener(ev, fn) {
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(fn);
      },
      dispatch(ev, evObj) {
        for (const fn of listeners[ev] || []) fn(evObj);
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () =>
        el._rect || { left: 1348, right: 1510, top: 76, bottom: 114, width: 162, height: 38 },
      attachShadow() {
        el.shadowRoot = makeElement('shadow-root');
        return el.shadowRoot;
      },
      setPointerCapture() {
        throw new Error('Synthetic pointer capture unavailable');
      },
      releasePointerCapture() {},
      remove() {
        const idx = bodyEl.children.indexOf(el);
        if (idx >= 0) bodyEl.children.splice(idx, 1);
      },
      click() {
        if (el.tagName === 'A' && el.download) {
          savedDownloads.push({ filename: el.download, href: el.href });
        }
      },
    };
    return el;
  }

  const bodyEl = makeElement('body');
  const documentMock = {
    readyState: 'complete',
    hidden: false,
    body: bodyEl,
    getElementById(id) {
      return bodyEl.children.find((c) => c.id === id) || null;
    },
    createElement: (tag) => makeElement(tag),
    createElementNS: (_ns, tag) => makeElement(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(ev, fn) {
      docListeners[ev] = docListeners[ev] || [];
      docListeners[ev].push(fn);
    },
  };

  class FakeBlob {
    constructor(parts, { headerBytes = [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70], size = 8192 } = {}) {
      this.size = size;
      this._parts = parts;
      this._headerBytes = headerBytes;
    }
    slice() {
      const header = this._headerBytes;
      return {
        arrayBuffer: async () => new Uint8Array(header).buffer,
      };
    }
  }

  class MockURL extends URL {
    static createObjectURL() {
      blobSeq += 1;
      return `blob:https://www.douyin.com/mock-${blobSeq}`;
    }
    static revokeObjectURL() {}
  }

  const localStore = new Map();
  const sandbox = {
    window: null,
    document: documentMock,
    location: { pathname, search, href: `https://www.douyin.com${pathname}${search}` },
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    navigator: { clipboard: { writeText: async () => {} } },
    URL: MockURL,
    URLSearchParams,
    Blob: FakeBlob,
    Map,
    Set,
    WeakSet,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Math,
    Date,
    JSON,
    Error,
    Promise,
    Uint8Array,
    RegExp,
    setTimeout: (fn, ms, ...args) => {
      const timer = setTimeout(fn, ms, ...args);
      timer.unref?.();
      return timer;
    },
    clearTimeout,
    setInterval: () => 999,
    clearInterval: () => {},
    unsafeWindow: null,
    GM_setClipboard: () => {},
    GM_xmlhttpRequest: (opts) => {
      const req = {
        _aborted: false,
        abort() {
          this._aborted = true;
          abortedReqs.push(req);
          opts.onabort?.();
        },
      };
      gmCalls.push({ opts, req });
      if (typeof onRequest === 'function') onRequest(opts, req, FakeBlob);
      return req;
    },
    addEventListener(ev, fn, capture) {
      winListeners[ev] = winListeners[ev] || [];
      winListeners[ev].push({ fn, capture: Boolean(capture) });
    },
    removeEventListener(ev, fn, capture) {
      const cap = Boolean(capture);
      winListeners[ev] = (winListeners[ev] || []).filter(
        (entry) => !(entry.fn === fn && entry.capture === cap)
      );
    },
    innerWidth: 1534,
    innerHeight: 847,
  };
  sandbox.window = sandbox;
  sandbox.unsafeWindow = sandbox;
  sandbox.globalThis = sandbox;

  const instrumented = RAW_SOURCE.replace(
    /\n\}\)\(\);\s*$/,
    `\n  globalThis.__DY_TEST__ = { state, normalizeAweme, normalizeStreams, isSafePublicMediaUrl, buildBaseName, renderCurrent, mountUI, downloadWithFallback, updateMenuPlacement, updateToastPlacement, startVideoDownload, cancelActiveDownload };\n})();\n`
  );
  assert.notEqual(instrumented, RAW_SOURCE, 'Failed to instrument script for VM test');

  vm.runInNewContext(instrumented, sandbox);
  return {
    T: sandbox.__DY_TEST__,
    bodyEl,
    docListeners,
    winListeners,
    abortedReqs,
    gmCalls,
    savedDownloads,
    FakeBlob,
    localStorage: sandbox.localStorage,
  };
}

describe('douyin-downloader userscript metadata', () => {
  it('enforces public v1.0.3 metadata and strict @connect allowlist', () => {
    assert.match(RAW_SOURCE, /^\/\/ @version\s+1\.0\.3$/m);
    assert.match(RAW_SOURCE, /^\/\/ @license\s+MIT$/m);
    assert.match(
      RAW_SOURCE,
      /^\/\/ @downloadURL\s+https:\/\/raw\.githubusercontent\.com\/dengyie\/userscripts\/main\/scripts\/douyin-downloader\/douyin-downloader\.user\.js$/m
    );
    assert.match(
      RAW_SOURCE,
      /^\/\/ @updateURL\s+https:\/\/raw\.githubusercontent\.com\/dengyie\/userscripts\/main\/scripts\/douyin-downloader\/douyin-downloader\.user\.js$/m
    );
    const connectLines = RAW_SOURCE.match(/^\/\/ @connect\s+.+$/gm) || [];
    assert.equal(connectLines.length, 14);
    assert.ok(!connectLines.some((line) => /\*/.test(line)), '@connect must never use wildcard *');
  });
});

describe('douyin-downloader media extraction and filtering', () => {
  it('filters out audio-less DASH streams and handles hybrid awemeType=68 albums', () => {
    const { T } = createHarness();
    const rec = T.normalizeAweme({
      awemeId: '7000000000000000001',
      awemeType: 68,
      authorInfo: { nickname: 'Creator' },
      desc: 'Hybrid album sample',
      video: {
        bitRateList: [
          {
            format: 'dash',
            playAddr: ['https://v3-web.douyinvod.com/dash.mp4'],
            width: 1080,
            height: 1920,
          },
          {
            format: 'mp4',
            gearName: 'normal_1080_0',
            bitRate: 2000000,
            width: 1080,
            height: 1920,
            isH265: 0,
            playAddr: ['https://v3-web.douyinvod.com/muxed.mp4'],
          },
        ],
      },
      images: [
        { urlList: ['https://p3-pc-sign.douyinpic.com/img1.jpeg'] },
        {
          urlList: [
            'https://p3-pc-sign.douyinpic.com/img2.webp',
            'https://p3-pc-sign.douyinpic.com/img2.jpeg',
          ],
        },
      ],
    });
    assert.equal(rec.isPhotoAlbum, true);
    assert.equal(rec.images.length, 2);
    assert.equal(rec.streams.length, 1);
    assert.equal(rec.streams[0].tier, '1080P');
    assert.equal(rec.streams[0].recommended, true);
    assert.ok(rec.images[1].urls[0].endsWith('.jpeg'));
  });

  it('falls back to snake_case play_addr when bitRateList is absent', () => {
    const { T } = createHarness();
    const streams = T.normalizeStreams({
      width: 720,
      height: 1280,
      play_addr: {
        data_size: 1234567,
        url_list: ['http://v26-web.douyinvod.com/fallback/playwm/?video_id=1'],
      },
    });
    assert.equal(streams.length, 1);
    assert.equal(streams[0].tier, '720P');
    assert.ok(streams[0].urls[0].startsWith('https://'));
    assert.ok(!streams[0].urls[0].includes('/playwm/'));
  });

  it('rejects private/loopback URLs and sanitizes downloaded filenames', () => {
    const { T } = createHarness();
    assert.equal(T.isSafePublicMediaUrl('https://v3-web.douyinvod.com/abc.mp4'), true);
    assert.equal(T.isSafePublicMediaUrl('http://127.0.0.1/secret'), false);
    assert.equal(T.isSafePublicMediaUrl('https://10.0.0.5/secret'), false);
    assert.equal(T.isSafePublicMediaUrl('http://[::1]/secret'), false);
    assert.equal(T.isSafePublicMediaUrl('http://localhost/secret'), false);
    assert.equal(T.isSafePublicMediaUrl('javascript:alert(1)'), false);

    assert.equal(
      T.buildBaseName({ id: '123', author: 'a/b:c*d', desc: '  foo|bar#baz  ' }),
      '123_a_b_c_d_foo_bar_baz'
    );
  });
});

describe('douyin-downloader UI placement, drag capture, and cancellation', () => {
  it('opens menu and toast cleanly inside viewport for bottom-right and top-left quadrants', () => {
    const { T } = createHarness();
    const rec = T.normalizeAweme({
      awemeId: '7000000000000000002',
      awemeType: 0,
      authorInfo: { nickname: 'Author' },
      desc: 'Placement check',
      video: {
        bitRateList: [
          {
            format: 'mp4',
            width: 1920,
            height: 1080,
            isH265: 0,
            playAddr: ['https://v3-web.douyinvod.com/1080.mp4'],
          },
        ],
      },
    });

    const { host, menu, toast } = T.state.uiRefs;
    host._rect = { left: 1364, right: 1526, top: 797, bottom: 835, width: 162, height: 38 };
    T.state.current = rec;
    T.state.menuOpen = true;
    T.renderCurrent();

    assert.equal(T.state.menuOpenUpward, true);
    assert.equal(menu.style.bottom, 'calc(100% + 8px)');
    assert.equal(menu.style.top, 'auto');
    assert.equal(menu.style.right, '0px');
    assert.equal(menu.style.left, 'auto');

    toast.className = 'toast show info';
    T.updateToastPlacement();
    assert.equal(toast.style.bottom, 'calc(100% + 336px)');
    assert.equal(toast.style.right, '0px');

    host._rect = { left: 16, right: 178, top: 20, bottom: 58, width: 162, height: 38 };
    T.updateMenuPlacement();
    assert.equal(T.state.menuOpenUpward, false);
    assert.equal(menu.style.top, 'calc(100% + 8px)');
    assert.equal(menu.style.left, '0px');
    assert.equal(menu.style.right, 'auto');
  });

  it('tracks drag moves on window capture even when grip.setPointerCapture throws', () => {
    const { T, winListeners, localStorage } = createHarness();
    const { host } = T.state.uiRefs;
    const wrap = host.shadowRoot.children[1]; // shadowRoot -> <style>, .wrap
    const pill = wrap.children[0];
    const grip = pill.children[1];
    host._rect = { left: 1300, right: 1462, top: 76, bottom: 114, width: 162, height: 38 };

    grip.dispatch('pointerdown', {
      button: 0,
      pointerId: 7,
      clientX: 1310,
      clientY: 95,
      preventDefault() {},
    });

    for (const entry of winListeners.pointermove || []) {
      entry.fn({ pointerId: 7, clientX: 1110, clientY: 295 });
    }
    assert.equal(host.style.left, '1100px');
    assert.equal(host.style.top, '276px');
    assert.equal(host.style.right, 'auto');

    host._rect = { left: 1100, right: 1262, top: 276, bottom: 314, width: 162, height: 38 };
    for (const entry of winListeners.pointerup || []) {
      entry.fn({ pointerId: 7, clientX: 1110, clientY: 295 });
    }
    assert.equal(localStorage.getItem('dy_dl_pill_pos'), JSON.stringify({ left: 1100, top: 276 }));
  });

  it('keeps main button enabled and honors Shift+D cancel even after navigating to non-video route', () => {
    const { T, docListeners, abortedReqs, gmCalls } = createHarness();
    const rec = T.normalizeAweme({
      awemeId: '7000000000000000003',
      awemeType: 0,
      authorInfo: { nickname: 'Author' },
      desc: 'Cancel test',
      video: {
        bitRateList: [
          {
            format: 'mp4',
            width: 1920,
            height: 1080,
            isH265: 0,
            playAddr: ['https://v3-web.douyinvod.com/cancel.mp4'],
          },
        ],
      },
    });

    T.startVideoDownload(rec, rec.streams[0]);
    assert.equal(T.state.downloading, true);
    assert.equal(gmCalls.length, 1);

    T.state.current = null;
    T.renderCurrent();
    assert.equal(T.state.uiRefs.mainBtn.disabled, false);

    // Input element should ignore Shift+D
    let inputPrevented = false;
    for (const fn of docListeners.keydown || []) {
      fn({
        shiftKey: true,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        key: 'D',
        target: { tagName: 'INPUT', isContentEditable: false },
        preventDefault() {
          inputPrevented = true;
        },
      });
    }
    assert.equal(inputPrevented, false);
    assert.equal(abortedReqs.length, 0);

    // Non-input element cancels active download even with state.current === null
    let cancelledPrevented = false;
    for (const fn of docListeners.keydown || []) {
      fn({
        shiftKey: true,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        key: 'D',
        target: { tagName: 'BODY', isContentEditable: false },
        preventDefault() {
          cancelledPrevented = true;
        },
      });
    }
    assert.equal(cancelledPrevented, true);
    assert.equal(abortedReqs.length, 1);
    assert.equal(T.state.downloading, false);
    assert.equal(T.state.uiRefs.mainBtn.disabled, true);
    assert.equal(T.state.uiRefs.mainLabel.textContent, '未检测到视频');
  });

  it('cleans up previous window drag listeners on UI remount without leaking detached closures', () => {
    const { T, bodyEl, winListeners } = createHarness();
    assert.equal(winListeners.pointermove.length, 1);
    assert.equal(winListeners.pointerup.length, 1);
    assert.equal(winListeners.pointercancel.length, 1);

    // Simulate SPA hydration wiping the mounted host and remounting twice
    bodyEl.children.length = 0;
    T.mountUI();
    bodyEl.children.length = 0;
    T.mountUI();

    assert.equal(winListeners.pointermove.length, 1, 'remount must replace old pointermove listener');
    assert.equal(winListeners.pointerup.length, 1, 'remount must replace old pointerup listener');
    assert.equal(winListeners.pointercancel.length, 1, 'remount must replace old pointercancel listener');

    const { host } = T.state.uiRefs;
    const grip = host.shadowRoot.children[1].children[0].children[1];
    host._rect = { left: 1000, right: 1162, top: 80, bottom: 118, width: 162, height: 38 };
    grip.dispatch('pointerdown', { button: 0, pointerId: 9, clientX: 1010, clientY: 90, preventDefault() {} });
    winListeners.pointermove[0].fn({ pointerId: 9, clientX: 900, clientY: 190 });
    assert.equal(host.style.left, '890px');
    assert.equal(host.style.top, '180px');
    winListeners.pointerup[0].fn({ pointerId: 9, clientX: 900, clientY: 190 });
  });

  it('falls back past HTTP error and invalid MP4 header to valid CDN stream and skips save on cancel', async () => {
    const requestedUrls = [];
    const { T, savedDownloads } = createHarness({
      onRequest: (opts, _req, FakeBlob) => {
        requestedUrls.push(opts.url);
        queueMicrotask(() => {
          if (opts.url.endsWith('/err403.mp4')) {
            opts.onload({ status: 403 });
          } else if (opts.url.endsWith('/badhdr.mp4')) {
            opts.onload({
              status: 200,
              response: new FakeBlob([], { headerBytes: [0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0, 0], size: 8192 }),
            });
          } else {
            opts.onload({
              status: 200,
              response: new FakeBlob([], { headerBytes: [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70], size: 8192 }),
            });
          }
        });
      },
    });

    const rec = T.normalizeAweme({
      awemeId: '7000000000000000004',
      awemeType: 0,
      authorInfo: { nickname: 'Author' },
      desc: 'Fallback test',
      video: {
        bitRateList: [
          {
            format: 'mp4',
            width: 1920,
            height: 1080,
            isH265: 0,
            playAddr: [
              'https://v3-web.douyinvod.com/err403.mp4',
              'https://v3-web.douyinvod.com/badhdr.mp4',
              'https://v3-web.douyinvod.com/good.mp4',
            ],
          },
        ],
      },
    });

    await T.startVideoDownload(rec, rec.streams[0]);
    assert.deepEqual(requestedUrls, [
      'https://v3-web.douyinvod.com/err403.mp4',
      'https://v3-web.douyinvod.com/badhdr.mp4',
      'https://v3-web.douyinvod.com/good.mp4',
    ]);
    assert.equal(savedDownloads.length, 1);
    assert.match(savedDownloads[0].filename, /^7000000000000000004_Author_Fallback test_1080P\.mp4$/);

    // Late onload after cancel must never save
    const lateHarness = createHarness();
    const rec2 = lateHarness.T.normalizeAweme({
      awemeId: '7000000000000000005',
      awemeType: 0,
      authorInfo: { nickname: 'Author' },
      desc: 'Late cancel',
      video: {
        bitRateList: [
          {
            format: 'mp4',
            width: 1920,
            height: 1080,
            isH265: 0,
            playAddr: ['https://v3-web.douyinvod.com/pending.mp4'],
          },
        ],
      },
    });
    const dlPromise = lateHarness.T.startVideoDownload(rec2, rec2.streams[0]);
    assert.equal(lateHarness.gmCalls.length, 1);
    lateHarness.T.cancelActiveDownload();
    // Simulate a stray onload arriving after cancellation
    lateHarness.gmCalls[0].opts.onload({
      status: 200,
      response: new lateHarness.FakeBlob([]),
    });
    await dlPromise;
    assert.equal(lateHarness.savedDownloads.length, 0);
  });
});
