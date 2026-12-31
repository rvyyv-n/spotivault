import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------------------
// 1. Verify local-vault-quickdrop.js memoizes PlayerAPI "update" ticks (0 DOM sweeps when track unchanged)
// ---------------------------------------------------------------------------
function testQuickDropUpdateMemoization() {
  const src = fs.readFileSync(path.join(repoRoot, "spicetify-extensions/local-vault-quickdrop.js"), "utf8");

  let qsaCalls = 0;
  const listeners = { update: [], songchange: [], history: [] };
  let playerState = {
    item: { uri: "spotify:local:Kanye+West:Turbo+Grafx+16:Flashing+Lights+2:238", isLocal: true, artists: [{ name: "Kanye West" }] },
    context: { uri: "spotify:internal:local-files" },
  };

  const classSet = new Set();
  const makeClassList = () => ({
    add: (c) => classSet.add(c),
    remove: (c) => classSet.delete(c),
    contains: (c) => classSet.has(c),
    toggle: (c, force) => {
      if (force === undefined) return classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true);
      if (force) classSet.add(c);
      else classSet.delete(c);
      return Boolean(force);
    },
  });

  const noopEl = {
    style: {},
    dataset: {},
    classList: makeClassList(),
    children: [],
    setAttribute() {},
    removeAttribute() {},
    hasAttribute: () => false,
    getAttribute: () => "",
    appendChild() {},
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
  };

  const timers = [];
  const sandbox = {
    console,
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    MutationObserver: class MutationObserver {
      constructor(cb) {
        this.cb = cb;
      }
      observe() {}
      disconnect() {}
    },
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => {},
    fetch: () => Promise.resolve({ ok: true }),
    document: {
      documentElement: { classList: makeClassList(), style: { setProperty() {} } },
      head: { appendChild() {} },
      body: { appendChild() {} },
      getElementById: () => null,
      createElement: () => ({ ...noopEl }),
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel.includes("data-lv-right-artist") || sel.includes("Root__right-sidebar")) {
          qsaCalls++;
        }
        return [];
      },
    },
    window: null,
    Spicetify: {
      showNotification() {},
      Player: {
        data: { item: playerState.item },
        addEventListener(ev, fn) {
          if (listeners[ev]) listeners[ev].push(fn);
        },
      },
      Platform: {
        History: {
          location: { pathname: "/local-vault", search: "" },
          listen(fn) {
            listeners.history.push(fn);
          },
          push() {},
          replace() {},
        },
        PlayerAPI: {
          getState: () => playerState,
          getEvents: () => ({
            addListener(ev, fn) {
              if (listeners[ev]) listeners[ev].push(fn);
            },
          }),
        },
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.dispatchEvent = () => {};

  vm.runInNewContext(src, sandbox, { filename: "local-vault-quickdrop.js" });

  assert.equal(classSet.has("lv-playing-local"), true, "Initial local track should set lv-playing-local");
  const afterInitCalls = qsaCalls;
  assert.ok(afterInitCalls >= 1, "Initial sync should scan right sidebar once");

  // Fire 50 playback/seek/volume "update" ticks on the SAME track -> MUST do ZERO DOM scans!
  for (let i = 0; i < 50; i++) {
    for (const fn of listeners.update) fn({ data: playerState });
  }
  assert.equal(qsaCalls, afterInitCalls, `Expected 0 extra DOM sweeps on 50 identical update ticks, got ${qsaCalls - afterInitCalls}`);

  // Switch to a non-local Spotify catalog track -> should update class and clear right-artist tags once
  playerState = {
    item: { uri: "spotify:track:1234567890", isLocal: false, artists: [{ name: "Frank Ocean", uri: "spotify:artist:2h93pZq0e7k5yf4dywlkpM" }] },
    context: { uri: "spotify:album:3mH6qwIy9crq0I9YQbOuDf" },
  };
  for (const fn of listeners.update) fn({ data: playerState });
  assert.equal(classSet.has("lv-playing-local"), false, "Catalog track should remove lv-playing-local");
  const afterSwitchCalls = qsaCalls;

  // Fire 50 more update ticks on the catalog track -> ZERO extra DOM scans!
  for (let i = 0; i < 50; i++) {
    for (const fn of listeners.update) fn({ data: playerState });
  }
  assert.equal(qsaCalls, afterSwitchCalls, "Catalog playback ticks should perform 0 right-sidebar DOM scans");

  console.log("PASS: local-vault-quickdrop.js update-tick memoization (0 DOM sweeps across 100 playback ticks)");
}

// ---------------------------------------------------------------------------
// 1b. Verify Spicetify CustomApp manifest.json subfiles bundle cleanly in exact Spicetify order
// ---------------------------------------------------------------------------
function testSpicetifyModularBundle() {
  const appDir = path.join(repoRoot, "spicetify-apps/local-vault");
  const manifest = JSON.parse(fs.readFileSync(path.join(appDir, "manifest.json"), "utf8"));
  assert.ok(Array.isArray(manifest.subfiles) && manifest.subfiles.length >= 4, "manifest.json must declare modular subfiles");

  const fileNames = ["index.js", ...manifest.subfiles];
  const parts = [];
  const topDecls = new Map();
  for (const fname of fileNames) {
    const fullPath = path.join(appDir, fname);
    assert.ok(fs.existsSync(fullPath), `Missing CustomApp subfile: ${fname}`);
    const content = fs.readFileSync(fullPath, "utf8");
    // Individual syntax check via vm.Script
    new vm.Script(content, { filename: fname });
    // Enforce zero duplicate top-level declarations (including hoisted functions) and no webpack (e,t,n) clashes
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/);
      if (!m) continue;
      const ident = m[1];
      assert.ok(!["e", "t", "n"].includes(ident), `Webpack parameter collision "${ident}" in ${fname}:${i + 1}`);
      assert.ok(!topDecls.has(ident), `Duplicate top-level declaration "${ident}" in ${fname}:${i + 1} (first in ${topDecls.get(ident)})`);
      topDecls.set(ident, `${fname}:${i + 1}`);
    }
    parts.push(content);
  }

  for (const requiredSymbol of [
    "render",
    "LocalVaultApp",
    "AddMusicView",
    "PreviewMiniPlayer",
    "TrackContextMenu",
    "TagEditorModal",
    "AiCleanupModal",
    "ArtistPhotoModal",
    "ArtistMergeModal",
    "SettingsModal",
    "QrTransferModal",
    "LyricsModal",
    "TrackInspectorModal",
    "DuplicateResolverModal",
    "ConfirmModal",
    "LiveLyricsView",
    "getTrackRowComponent",
    "fetchAllSpotifyPages",
    "api",
    "notify",
    "loadSpotifyLocalIndex",
    "playInSpotifyContext",
    "parseLocalVaultRoute",
    "buildLocalVaultUrl",
    "normKey",
  ]) {
    assert.ok(topDecls.has(requiredSymbol), `Missing required cross-file top-level symbol: ${requiredSymbol}`);
  }

  // Simulate Spicetify's exact RefreshApps webpack wrapper:
  // index.js first, followed by each subfile separated by "\n", inside (e, t, n) => { "use strict"; ... }
  const combined = parts.join("\n");
  const wrapped = `(function(e, t, n) {\n"use strict";\nn.r(t), n.d(t, { default: () => render });\n${combined}\n})`;

  const exported = {};
  const webpackRequire = {
    r: () => {},
    d: (_target, defs) => {
      for (const [k, getter] of Object.entries(defs)) {
        Object.defineProperty(exported, k, { enumerable: true, get: getter });
      }
    },
  };
  const createdElements = [];
  const sandbox = {
    console,
    URLSearchParams,
    decodeURIComponent,
    encodeURIComponent,
    navigator: { platform: "Win32", userAgent: "Windows NT 10.0" },
    sessionStorage: { getItem: () => null, setItem() {} },
    Spicetify: {
      React: {
        createElement(type, props, ...children) {
          const el = { type, props, children };
          createdElements.push(el);
          return el;
        },
      },
    },
    window: null,
  };
  sandbox.window = sandbox;

  const moduleFn = vm.runInNewContext(wrapped, sandbox, { filename: "spicetify-routes-local-vault.js" });
  moduleFn({}, exported, webpackRequire);

  assert.equal(typeof exported.default, "function", "Spicetify default export must resolve to render()");
  assert.equal(sandbox.window.render, exported.default, "window.render must match default export");
  const rootEl = exported.default();
  assert.equal(typeof rootEl?.type, "function", "render() must return LocalVaultApp React element");
  assert.equal(rootEl.type.name, "LocalVaultApp");

  // Verify Bundle 2 URL vs plain-text search helper in add-music.js
  const addSrc = fs.readFileSync(path.join(appDir, "add-music.js"), "utf8");
  const urlHelperEnd = addSrc.indexOf("function AddMusicView(");
  assert.ok(urlHelperEnd > 0, "Could not locate looksLikeMusicUrl helper in add-music.js");
  const urlMod = { exports: {} };
  vm.runInNewContext(`${addSrc.slice(0, urlHelperEnd)}\nmodule.exports = { looksLikeMusicUrl, SUPPORTED_MUSIC_URL_RE };`, { module: urlMod });
  const { looksLikeMusicUrl, SUPPORTED_MUSIC_URL_RE } = urlMod.exports;
  assert.equal(looksLikeMusicUrl("https://www.youtube.com/watch?v=abc123"), true);
  assert.equal(looksLikeMusicUrl("open.spotify.com/track/123"), true);
  assert.equal(looksLikeMusicUrl("Frank Ocean Blonde"), false);
  assert.equal(looksLikeMusicUrl("not a url at all"), false);
  assert.equal(SUPPORTED_MUSIC_URL_RE.test("https://music.apple.com/us/album/blonde/1146195596"), true);
  assert.equal(SUPPORTED_MUSIC_URL_RE.test("https://example.com/random"), false);

  // Verify Pass 3 cleanup invariants: zero native confirm() calls and zero hashed Quick-Drop selectors
  const codeNoComments = combined.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!/\bconfirm\s*\(/.test(codeNoComments), "Native browser confirm() popups must be replaced with ConfirmModal");
  const qdSrc = fs.readFileSync(path.join(repoRoot, "spicetify-extensions/local-vault-quickdrop.js"), "utf8");
  assert.ok(!qdSrc.includes("xWxKc65wzdsgLlhxW_rT"), "Fragile hashed Spotify CSS class must be removed from local-vault-quickdrop.js");
  assert.ok(
    !qdSrc.includes(".Root__right-sidebar, aside,"),
    "Right-sidebar artist click fallback must not match bare <aside> (Spotify's Now Playing bar is an <aside>)"
  );

  // Verify passive update-check invariant: /api/update-check must never be polled inside setInterval
  assert.ok(combined.includes("/api/update-check"), "Frontend must integrate passive /api/update-check");
  const intervalBlocks = [...combined.matchAll(/setInterval\s*\([\s\S]{0,600}?\)/g)].map((m) => m[0]);
  for (const blk of intervalBlocks) {
    assert.ok(!blk.includes("/api/update-check"), "Passive /api/update-check must never be polled in setInterval");
  }

  console.log(`PASS: Spicetify CustomApp modular bundle (${fileNames.join(" + ")}) verified with 0 collisions/TDZ errors`);
}

// ---------------------------------------------------------------------------
// 2. Verify Local Vault URL route parser & builder round-trip (Back/Forward nav)
// ---------------------------------------------------------------------------
function testLocalVaultRoutes() {
  const src = fs.readFileSync(path.join(repoRoot, "spicetify-apps/local-vault/api-and-spotify.js"), "utf8");
  const startIdx = src.indexOf("function parseLocalVaultRoute(");
  const endIdx = src.indexOf("function armSpotifyImportRedirectGuard(");
  assert.ok(startIdx > 0 && endIdx > startIdx, "Could not locate route helpers in api-and-spotify.js");

  const snippet = `${src.slice(startIdx, endIdx)}\nmodule.exports = { parseLocalVaultRoute, buildLocalVaultUrl };`;
  const mod = { exports: {} };
  vm.runInNewContext(snippet, { module: mod, URLSearchParams, decodeURIComponent, encodeURIComponent });
  const { parseLocalVaultRoute, buildLocalVaultUrl } = mod.exports;

  const cases = [
    { input: { tab: "tracks", trackFilter: "all" }, url: "/local-vault" },
    { input: { tab: "tracks", trackFilter: "imported" }, url: "/local-vault?filter=imported" },
    { input: { tab: "albums", albumView: "albums" }, url: "/local-vault/albums" },
    { input: { tab: "albums", albumView: "singles" }, url: "/local-vault/singles" },
    { input: { tab: "albums", selectedAlbumId: "abc123def45678" }, url: "/local-vault/album/abc123def45678" },
    { input: { tab: "artists" }, url: "/local-vault/artists" },
    { input: { tab: "artists", selectedArtistId: "art99887766" }, url: "/local-vault/artist/art99887766" },
    { input: { tab: "folders" }, url: "/local-vault/folders" },
    { input: { tab: "download" }, url: "/local-vault/add" },
    { input: { tab: "lyrics" }, url: "/local-vault/lyrics" },
  ];

  for (const c of cases) {
    const built = buildLocalVaultUrl(c.input);
    assert.equal(built, c.url, `URL mismatch for ${JSON.stringify(c.input)}`);
    const [pathname, qs] = built.split("?");
    const parsed = parseLocalVaultRoute({ pathname, search: qs ? `?${qs}` : "" });
    assert.equal(parsed.tab, c.input.tab);
    assert.equal(parsed.selectedAlbumId, c.input.selectedAlbumId ?? null);
    assert.equal(parsed.selectedArtistId, c.input.selectedArtistId ?? null);
    assert.equal(parsed.trackFilter, c.input.trackFilter ?? "all");
  }
  assert.equal(parseLocalVaultRoute({ pathname: "/playlist/123", search: "" }), null);

  console.log(`PASS: Local Vault Back/Forward route round-trip (${cases.length} routes verified)`);
}

// ---------------------------------------------------------------------------
// 3. Verify local-vault-quickdrop.js keyboard + hardware media-key skip recovery
// ---------------------------------------------------------------------------
async function testQuickDropKeyboardAndMediaKeySkip() {
  const src = fs.readFileSync(path.join(repoRoot, "spicetify-extensions/local-vault-quickdrop.js"), "utf8");

  const listeners = { update: [], seek: [], action: [], songchange: [], history: [], keydown: [], pointerdown: [], pointerup: [], click: [] };
  const playCalls = [];
  const skipNextCalls = [];
  const queueItems = [
    { uri: "spotify:local:Ye:Album:Track+1:180", uid: "u0", provider: null },
    { uri: "spotify:local:Ye:Album:Track+2:190", uid: "u1", provider: null },
    { uri: "spotify:local:Ye:Album:Track+3:200", uid: "u2", provider: null },
  ];

  let nowMs = 1_700_000_000_000;
  let playerState = {
    item: { uri: queueItems[1].uri, isLocal: true, duration: { milliseconds: 190000 }, artists: [{ name: "Ye" }] },
    context: { uri: "spotify:internal:local-files" },
    positionAsOfTimestamp: 30000,
    timestamp: nowMs,
    duration: 190000,
    isPaused: false,
    speed: 1,
    isBuffering: false,
    nextItems: [],
    previousItems: [],
  };

  const makeClassList = () => {
    const s = new Set();
    return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c), toggle: (c, f) => (f ? s.add(c) : s.delete(c)) };
  };
  const noopEl = {
    style: {},
    dataset: {},
    classList: makeClassList(),
    children: [],
    setAttribute() {},
    removeAttribute() {},
    hasAttribute: () => false,
    getAttribute: () => "",
    appendChild() {},
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
  };

  const FakeDate = class extends Date {
    static now() {
      return nowMs;
    }
  };

  const sandbox = {
    console,
    Date: FakeDate,
    navigator: { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init?.detail; }
    },
    MutationObserver: class MutationObserver {
      observe() {}
      disconnect() {}
    },
    setTimeout: (fn) => {
      // Run lock-release timers immediately so sequential test cases stay clean
      if (String(fn).includes("_lvSkipLock = false")) fn();
      return 1;
    },
    clearTimeout: () => {},
    fetch: () => Promise.resolve({ ok: true }),
    document: {
      documentElement: { classList: makeClassList(), style: { setProperty() {} } },
      head: { appendChild() {} },
      body: { appendChild() {} },
      getElementById: () => null,
      createElement: () => ({ ...noopEl }),
      addEventListener(ev, fn) {
        if (listeners[ev]) listeners[ev].push(fn);
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    window: null,
    __LV_ACTIVE_QUEUE__: { key: "album:test", items: queueItems, strict: true, ts: nowMs },
    Spicetify: {
      showNotification() {},
      Player: {
        data: { item: playerState.item },
        addEventListener(ev, fn) { if (listeners[ev]) listeners[ev].push(fn); },
      },
      Platform: {
        History: {
          location: { pathname: "/local-vault", search: "" },
          listen(fn) { listeners.history.push(fn); },
          push() {},
          replace() {},
        },
        PlayerAPI: {
          getState: () => playerState,
          play: async (ctx, origin, opts) => {
            playCalls.push({ ctx, origin, opts });
            const targetUri = opts?.skipTo?.uri;
            if (targetUri) {
              playerState = {
                ...playerState,
                item: { uri: targetUri, isLocal: true, duration: { milliseconds: 190000 }, artists: [{ name: "Ye" }] },
                positionAsOfTimestamp: 0,
                timestamp: nowMs,
              };
            }
          },
          skipToNext: async (arg) => { skipNextCalls.push(arg); },
          skipToPrevious: async () => {},
          getEvents: () => ({
            addListener(ev, fn) { if (listeners[ev]) listeners[ev].push(fn); },
          }),
        },
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = (ev, fn) => { if (listeners[ev]) listeners[ev].push(fn); };
  sandbox.window.dispatchEvent = () => {};

  vm.runInNewContext(src, sandbox, { filename: "local-vault-quickdrop.js" });

  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  // Case A: Hardware ▶▶ causes Spotify C++ MPRemoteCommandCenter to seek +10s WITH isBuffering=true on the seek frame!
  nowMs += 2000;
  playerState = { ...playerState, positionAsOfTimestamp: 42000, timestamp: nowMs, isBuffering: true }; // expected 32000 -> +10000 jump while buffering!
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 1, "Hardware ▶▶ +10s seek (even with isBuffering=true) must trigger next track");
  assert.equal(playCalls[0].opts.skipTo.uri, queueItems[2].uri, "Must advance from Track 2 -> Track 3");
  playerState = { ...playerState, isBuffering: false };

  // Case A2: Rapid back-to-back ▶▶ press 600ms later WITH NO intermediate update event -> must wrap Track 3 -> Track 1!
  nowMs += 600;
  playerState = { ...playerState, positionAsOfTimestamp: 10600, timestamp: nowMs }; // expected 600 -> +10000 jump!
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 2, "Rapid consecutive ▶▶ +10s seek without intermediate updates must skip again");
  assert.equal(playCalls[1].opts.skipTo.uri, queueItems[0].uri, "Must wrap from Track 3 -> Track 1");

  // Normal playback reaches 25s on Track 1
  nowMs += 25000;
  playerState = { ...playerState, positionAsOfTimestamp: 25000, timestamp: nowMs };
  for (const fn of listeners.update) fn({ data: playerState });

  // Case B: Hardware ◀◀ causes Spotify C++ to seek -10s WITH isBuffering=true
  nowMs += 1000;
  playerState = { ...playerState, positionAsOfTimestamp: 16000, timestamp: nowMs, isBuffering: true }; // expected 26000 -> -10000 jump!
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 3, "Hardware ◀◀ -10s seek (even with isBuffering=true) must trigger previous track");
  assert.equal(playCalls[2].opts.skipTo.uri, queueItems[2].uri, "Must step back from Track 1 -> Track 3");
  playerState = { ...playerState, isBuffering: false };

  // Case C: Cmd + ArrowRight keyboard shortcut skips immediately to Track 1
  nowMs += 2000;
  let prevented = false;
  const fakeKeyEv = {
    key: "ArrowRight",
    metaKey: true,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: { tagName: "DIV", closest: () => null },
    preventDefault() { prevented = true; },
    stopPropagation() {},
  };
  for (const fn of listeners.keydown) fn(fakeKeyEv);
  await flush();
  assert.equal(prevented, true, "Cmd+ArrowRight on local track must prevent default");
  assert.equal(playCalls.length, 4, "Cmd+ArrowRight must skip to next local track");
  assert.equal(playCalls[3].opts.skipTo.uri, queueItems[0].uri);

  // Case D: Intentional progress-bar drag (+10s) must NOT trigger track skip!
  nowMs += 20000;
  playerState = { ...playerState, positionAsOfTimestamp: 20000, timestamp: nowMs };
  for (const fn of listeners.update) fn({ data: playerState });
  const barTarget = { closest: (sel) => (sel.includes("playback-progressbar") ? {} : null) };
  for (const fn of listeners.pointerdown) fn({ button: 0, target: barTarget });
  nowMs += 300;
  playerState = { ...playerState, positionAsOfTimestamp: 30300, timestamp: nowMs }; // +10s user drag
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 4, "Intentional progress-bar scrub must NOT skip track");

  // Case E: Intentional Shift+ArrowRight (+15s) must NOT trigger track skip!
  nowMs += 3000;
  playerState = { ...playerState, positionAsOfTimestamp: 33300, timestamp: nowMs };
  for (const fn of listeners.update) fn({ data: playerState });
  for (const fn of listeners.keydown) {
    fn({ key: "ArrowRight", shiftKey: true, metaKey: false, ctrlKey: false, altKey: false, target: { tagName: "DIV", closest: () => null }, preventDefault() {}, stopPropagation() {} });
  }
  nowMs += 200;
  playerState = { ...playerState, positionAsOfTimestamp: 48500, timestamp: nowMs }; // +15s Shift+Arrow seek
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 4, "Intentional Shift+ArrowRight seek must NOT skip track");

  // Case F: Normal Spotify podcast (+15s) must NOT be touched at all!
  nowMs += 3000;
  playerState = {
    item: { uri: "spotify:episode:regularpodcast123", isLocal: false, duration: { milliseconds: 1800000 } },
    context: { uri: "spotify:show:regularshow456" },
    positionAsOfTimestamp: 60000,
    timestamp: nowMs,
    duration: 1800000,
    isPaused: false,
    speed: 1,
    isBuffering: false,
  };
  for (const fn of listeners.update) fn({ data: playerState });
  nowMs += 1000;
  playerState = { ...playerState, positionAsOfTimestamp: 76000, timestamp: nowMs }; // +15s podcast seek
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 4, "Normal Spotify podcast 15s skip must remain 100% untouched");

  console.log("PASS: local-vault-quickdrop.js hardware media-key seek intercept, rapid skip, Cmd+Arrow skip, and scrub/podcast safety (7 scenarios verified)");
}

// ---------------------------------------------------------------------------
// 5. Verify Unicode normKey, Windows backslash path helpers, and OS label helpers
// ---------------------------------------------------------------------------
function testUnicodeNormKeyAndWindowsPaths() {
  const appDir = path.join(repoRoot, "spicetify-apps/local-vault");
  const manifest = JSON.parse(fs.readFileSync(path.join(appDir, "manifest.json"), "utf8"));
  const src = fs.readFileSync(path.join(appDir, "api-and-spotify.js"), "utf8");
  const allSrc = ["index.js", ...(manifest.subfiles || [])]
    .map((f) => fs.readFileSync(path.join(appDir, f), "utf8"))
    .join("\n");
  const startIdx = src.indexOf("function normKey(");
  const endIdx = src.indexOf("function stripExt(");
  assert.ok(startIdx > 0 && endIdx > startIdx, "Could not locate normKey/path helpers in api-and-spotify.js");

  const snippet = `${src.slice(startIdx, endIdx)}\nmodule.exports = { normKey, detectClientOs, getOsLabels, normalizePathKey, pathsEqual, pathBasename, pathParentFolder };`;
  const mod = { exports: {} };
  vm.runInNewContext(snippet, { module: mod, navigator: { platform: "Win32", userAgent: "Windows NT 10.0" } });
  const { normKey, detectClientOs, getOsLabels, normalizePathKey, pathsEqual, pathBasename, pathParentFolder } = mod.exports;

  // Unicode folding & non-Latin preservation
  assert.equal(normKey("Café Del Mar"), "cafedelmar");
  assert.equal(normKey("Beyoncé — Déjà Vu"), "beyoncedejavu");
  assert.equal(normKey("東京 — 夜の歌"), "東京夜の歌");
  assert.equal(normKey("Кино - Группа крови"), "киногруппакрови");
  assert.equal(normKey("BTS (방탄소년단)"), "bts방탄소년단");
  assert.equal(normKey("Flashing Lights 2"), "flashinglights2");
  // Non-Latin combining marks (e.g. Devanagari vowel signs) remain distinct
  assert.notEqual(normKey("कम"), normKey("काम"));

  // Windows backslash & case-insensitive path matching
  assert.equal(pathsEqual("C:\\Users\\Alice\\Music\\Local\\", "c:/users/alice/music/local"), true);
  assert.equal(pathsEqual("C:\\Music\\A", "C:\\Music\\B"), false);
  assert.equal(pathsEqual("/Users/Alice/Music", "/Users/alice/Music"), false);
  assert.equal(pathBasename("C:\\Users\\Alice\\Music\\Yandhi"), "Yandhi");
  assert.equal(pathBasename("C:\\Users\\Alice\\Music\\Yandhi\\"), "Yandhi");
  assert.equal(pathParentFolder("Yandhi\\01 - Chakras.wav"), "Yandhi");
  assert.equal(pathParentFolder("Artist/Album/02 Track.mp3"), "Album");
  assert.equal(normalizePathKey("D:\\Beats\\"), "d:/beats");

  // OS detection & copy
  assert.equal(detectClientOs("win32"), "windows");
  assert.equal(detectClientOs("darwin"), "macos");
  assert.equal(detectClientOs("linux"), "linux");
  assert.equal(detectClientOs(null), "windows");
  assert.equal(getOsLabels("windows").revealLabel, "Show in Explorer");
  assert.equal(getOsLabels("windows").trashNoun, "Recycle Bin");
  assert.equal(getOsLabels("macos").revealLabel, "Reveal in Finder");
  assert.equal(getOsLabels("linux").revealLabel, "Show in File Manager");
  assert.ok(!allSrc.includes("/Users/mujtabaabbas"), "Personal hardcoded macOS path must be removed from CustomApp files");

  console.log("PASS: Unicode normKey, Windows backslash/case path helpers, and OS labels verified");
}

// ---------------------------------------------------------------------------
// 6. Verify macOS media-key seek workaround is gated off on Windows/Linux
// ---------------------------------------------------------------------------
async function testQuickDropWindowsMediaKeyGating() {
  const src = fs.readFileSync(path.join(repoRoot, "spicetify-extensions/local-vault-quickdrop.js"), "utf8");
  const listeners = { update: [], seek: [], action: [], songchange: [], history: [], keydown: [], pointerdown: [], pointerup: [], click: [] };
  const playCalls = [];
  const queueItems = [
    { uri: "spotify:local:Ye:Album:Track+1:180", uid: "u0", provider: null },
    { uri: "spotify:local:Ye:Album:Track+2:190", uid: "u1", provider: null },
  ];
  let nowMs = 1_700_000_000_000;
  let playerState = {
    item: { uri: queueItems[0].uri, isLocal: true, duration: { milliseconds: 180000 }, artists: [{ name: "Ye" }] },
    context: { uri: "spotify:internal:local-files" },
    positionAsOfTimestamp: 20000,
    timestamp: nowMs,
    duration: 180000,
    isPaused: false,
    speed: 1,
    isBuffering: false,
    nextItems: [],
    previousItems: [],
  };
  const makeClassList = () => {
    const s = new Set();
    return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c), toggle: (c, f) => (f ? s.add(c) : s.delete(c)) };
  };
  const noopEl = {
    style: {},
    dataset: {},
    classList: makeClassList(),
    children: [],
    setAttribute() {},
    removeAttribute() {},
    hasAttribute: () => false,
    getAttribute: () => "",
    appendChild() {},
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
  };
  const FakeDate = class extends Date {
    static now() { return nowMs; }
  };
  const sandbox = {
    console,
    Date: FakeDate,
    navigator: { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    setTimeout: (fn) => { if (String(fn).includes("_lvSkipLock = false")) fn(); return 1; },
    clearTimeout: () => {},
    fetch: () => Promise.resolve({ ok: true }),
    document: {
      documentElement: { classList: makeClassList(), style: { setProperty() {} } },
      head: { appendChild() {} },
      body: { appendChild() {} },
      getElementById: () => null,
      createElement: () => ({ ...noopEl }),
      addEventListener(ev, fn) { if (listeners[ev]) listeners[ev].push(fn); },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    window: null,
    __LV_ACTIVE_QUEUE__: { key: "album:win", items: queueItems, strict: true, ts: nowMs },
    Spicetify: {
      showNotification() {},
      Player: {
        data: { item: playerState.item },
        addEventListener(ev, fn) { if (listeners[ev]) listeners[ev].push(fn); },
      },
      Platform: {
        History: { location: { pathname: "/local-vault", search: "" }, listen(fn) { listeners.history.push(fn); }, push() {}, replace() {} },
        PlayerAPI: {
          getState: () => playerState,
          play: async (ctx, origin, opts) => { playCalls.push({ ctx, origin, opts }); },
          skipToNext: async () => {},
          skipToPrevious: async () => {},
          getEvents: () => ({ addListener(ev, fn) { if (listeners[ev]) listeners[ev].push(fn); } }),
        },
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = (ev, fn) => { if (listeners[ev]) listeners[ev].push(fn); };
  sandbox.window.dispatchEvent = () => {};

  vm.runInNewContext(src, sandbox, { filename: "local-vault-quickdrop.js" });
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

  // 1. +10s seek jump on Windows must NOT hijack into track skip
  nowMs += 1000;
  playerState = { ...playerState, positionAsOfTimestamp: 31000, timestamp: nowMs };
  for (const fn of listeners.update) fn({ data: playerState });
  await flush();
  assert.equal(playCalls.length, 0, "Windows +10s seek must NOT be hijacked as a track skip");

  // 2. PlayerAPI "seek" event on Windows must NOT hijack into track skip
  for (const fn of listeners.seek) fn({ data: { direction: "forward", offsetInMs: 10000 } });
  await flush();
  assert.equal(playCalls.length, 0, "Windows seek event must NOT be hijacked");

  // 3. Bare F9 / F7 on Windows must NOT hijack into track skip
  for (const key of ["F9", "F7"]) {
    for (const fn of listeners.keydown) {
      fn({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: { tagName: "DIV", closest: () => null }, preventDefault() {}, stopPropagation() {} });
    }
  }
  await flush();
  assert.equal(playCalls.length, 0, "Bare F7/F9 on Windows must NOT be hijacked");

  // 4. MediaTrackNext and Ctrl+ArrowRight MUST still advance tracks on Windows
  for (const fn of listeners.keydown) {
    fn({ key: "MediaTrackNext", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target: { tagName: "DIV", closest: () => null }, preventDefault() {}, stopPropagation() {} });
  }
  await flush();
  assert.equal(playCalls.length, 1, "MediaTrackNext must still advance local tracks on Windows");

  for (const fn of listeners.keydown) {
    fn({ key: "ArrowRight", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, target: { tagName: "DIV", closest: () => null }, preventDefault() {}, stopPropagation() {} });
  }
  await flush();
  assert.equal(playCalls.length, 2, "Ctrl+ArrowRight must still advance local tracks on Windows");

  console.log("PASS: local-vault-quickdrop.js Windows/Linux media-key gating verified");
}

async function testSpotifyPaginationPast1000() {
  const apiSrc = fs.readFileSync(path.join(repoRoot, "spicetify-apps/local-vault/api-and-spotify.js"), "utf8");
  const startIdx = apiSrc.indexOf("async function fetchAllSpotifyPages(");
  const endIdx = apiSrc.indexOf("async function loadSpotifyLocalIndex(");
  assert.ok(startIdx > 0 && endIdx > startIdx, "Could not locate fetchAllSpotifyPages in api-and-spotify.js");
  const mod = { exports: {} };
  vm.runInNewContext(`${apiSrc.slice(startIdx, endIdx)}\nmodule.exports = { fetchAllSpotifyPages };`, { module: mod });
  const { fetchAllSpotifyPages } = mod.exports;

  const totalItems = Array.from({ length: 1250 }, (_, i) => ({ uri: `spotify:local:a:b:t${i}:180` }));
  let pageCalls = 0;
  const fetched = await fetchAllSpotifyPages(async (offset, limit) => {
    pageCalls++;
    return { items: totalItems.slice(offset, offset + limit), totalLength: totalItems.length };
  }, 500);
  assert.equal(fetched.length, 1250, "Pagination must load all 1,250 tracks past the 1,000-track cap");
  assert.equal(pageCalls, 3, "Expected 3 pages of 500 for 1,250 items");
  console.log("PASS: Spotify library pagination loads 1,250+ tracks across multiple pages");
}

async function testV2Pass2FrontendPerfAndVirtualization() {
  const appDir = path.join(repoRoot, "spicetify-apps/local-vault");
  const uiSrc = fs.readFileSync(path.join(appDir, "ui-primitives.js"), "utf8");
  const apiSrc = fs.readFileSync(path.join(appDir, "api-and-spotify.js"), "utf8");
  const qdSrc = fs.readFileSync(path.join(repoRoot, "spicetify-extensions/local-vault-quickdrop.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(appDir, "style.css"), "utf8");

  // 1. Verify computeVirtualWindow bounds ~35-45 DOM rows for 15,000-track library
  const helperStart = uiSrc.indexOf("function findActiveLyricIndex(");
  const helperEnd = uiSrc.indexOf("function findScrollContainer(");
  assert.ok(helperStart > 0 && helperEnd > helperStart, "Could not locate virtualization/lyrics helpers in ui-primitives.js");
  const vMod = { exports: {} };
  vm.runInNewContext(
    `${uiSrc.slice(helperStart, helperEnd)}\nmodule.exports = { findActiveLyricIndex, computeVirtualWindow };`,
    { module: vMod }
  );
  const { findActiveLyricIndex, computeVirtualWindow } = vMod.exports;

  const winTop = computeVirtualWindow(15000, 0, 900, 54, 10);
  assert.equal(winTop.start, 0);
  assert.equal(winTop.end, 27); // ceil(900/54)=17 + 10 overscan
  assert.equal(winTop.padTop, 0);
  assert.equal(winTop.padBottom, (15000 - 27) * 54);

  const winMid = computeVirtualWindow(15000, 5000 * 54, 900, 54, 10);
  assert.equal(winMid.start, 4990);
  assert.equal(winMid.end, 5027);
  assert.equal(winMid.end - winMid.start, 37, "Middle scroll window should mount ~37 rows (within 35-45 target)");
  assert.equal(winMid.padTop, 4990 * 54);
  assert.equal(winMid.padBottom, (15000 - 5027) * 54);

  const winEnd = computeVirtualWindow(15000, 14995 * 54, 900, 54, 10);
  assert.equal(winEnd.end, 15000);
  assert.equal(winEnd.padBottom, 0);

  // Overscrolled list shrink (e.g. scrolled to row 5000 then filtered down to 200 tracks) must clamp safely
  const winShrink = computeVirtualWindow(200, 5000 * 54, 900, 54, 10);
  assert.ok(winShrink.start < winShrink.end && winShrink.end === 200, "Shrunk list must still mount tail rows");
  assert.equal(winShrink.padBottom, 0);

  // 2. Verify findActiveLyricIndex binary search (including Pass 3 timing offset & 00:00.00 clamp)
  const lyricLines = [
    { time_ms: 1000, text: "Line 1" },
    { time_ms: 4000, text: "Line 2" },
    { time_ms: 9500, text: "Line 3" },
  ];
  assert.equal(findActiveLyricIndex(lyricLines, 500), -1);
  assert.equal(findActiveLyricIndex(lyricLines, 1000), 0);
  assert.equal(findActiveLyricIndex(lyricLines, 3999), 0);
  assert.equal(findActiveLyricIndex(lyricLines, 4000), 1);
  assert.equal(findActiveLyricIndex(lyricLines, 20000), 2);
  // +500ms offset shifts 4000 -> 4500ms (so at 4200ms we're still on Line 1)
  assert.equal(findActiveLyricIndex(lyricLines, 4200, 500), 0);
  assert.equal(findActiveLyricIndex(lyricLines, 4500, 500), 1);
  // -1500ms offset clamps 1000ms to 0ms (Line 1 active immediately at 0ms) and shifts 4000 -> 2500ms
  assert.equal(findActiveLyricIndex(lyricLines, 0, -1500), 0);
  assert.equal(findActiveLyricIndex(lyricLines, 2500, -1500), 1);

  // Verify Pass 3 UI integrations exist and preserve zero-idle-polling invariants
  const addSrc = fs.readFileSync(path.join(appDir, "add-music.js"), "utf8");
  const idxSrc = fs.readFileSync(path.join(appDir, "index.js"), "utf8");
  assert.ok(addSrc.includes("splitChapters") && addSrc.includes("chapterDrafts"), "Add Music must support YouTube chapter auto-splitting");
  assert.ok(idxSrc.includes("/api/lyrics/prefetch") && idxSrc.includes("Pre-fetch Missing Lyrics"), "Menus must expose Bulk Pre-fetch Missing Lyrics");
  assert.ok(uiSrc.includes("/lyrics/shift") && uiSrc.includes("lv-lyrics-offset-bar"), "Live Lyrics must expose ±0.5s timing offset adjuster");

  // 3. Verify Icon caches static SVG path elements (1 createElement per render after first call)
  const iconStart = uiSrc.indexOf("const ICON_SVG_STYLE =");
  const iconEnd = uiSrc.indexOf("function SafeArt(");
  assert.ok(iconStart > 0 && iconEnd > iconStart, "Could not locate Icon in ui-primitives.js");
  let createElCalls = 0;
  const iconMod = { exports: {} };
  vm.runInNewContext(
    `function getReact() { return { createElement(t, p, ...c) { _count(); return { type: t, props: p, children: c }; } }; }\n${uiSrc.slice(iconStart, iconEnd)}\nmodule.exports = { Icon };`,
    { module: iconMod, _count: () => { createElCalls++; } }
  );
  iconMod.exports.Icon({ name: "play", size: 15 });
  const afterWarm = createElCalls;
  for (let i = 0; i < 50; i++) {
    iconMod.exports.Icon({ name: i % 2 === 0 ? "play" : "settings", size: 15 });
  }
  assert.equal(createElCalls - afterWarm, 50, "Warm Icon renders must call createElement exactly once per icon");

  // 4. Verify module-level library cache, sessionStorage >4000 track guard, and ETag/304 identity preservation
  const cacheStart = apiSrc.indexOf("const LIBRARY_CACHE_KEY =");
  assert.ok(cacheStart > 0, "Could not locate cache helpers in api-and-spotify.js");
  const storageMap = new Map();
  let lastFetchHeaders = null;
  let mockStatus = 200;
  let mockEtag = '"lv-1-abc"';
  let mockPayload = { ok: true, library_version: 1, tracks: [{ id: "t1", title: "One" }], albums: [], artists: [], stats: { total_size: 100 } };
  const cacheMod = { exports: {} };
  vm.runInNewContext(
    `const API_BASE = "http://127.0.0.1:48721";\n${apiSrc.slice(cacheStart)}\nmodule.exports = { readCachedLibrary, writeCachedLibrary, fetchLibrarySnapshot, MAX_SESSION_STORAGE_TRACKS };`,
    {
      module: cacheMod,
      sessionStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      },
      fetch: async (_url, opts) => {
        lastFetchHeaders = opts?.headers || {};
        return {
          status: mockStatus,
          ok: mockStatus >= 200 && mockStatus < 300,
          headers: { get: (h) => (h.toLowerCase() === "etag" ? mockEtag : null) },
          json: async () => mockPayload,
        };
      },
    }
  );
  const first = await cacheMod.exports.fetchLibrarySnapshot();
  assert.equal(first.notModified, false);
  assert.equal(first.etag, '"lv-1-abc"');
  assert.equal(storageMap.has("lv-library-cache-v2"), true);

  // 304 Not Modified must send If-None-Match and preserve exact object identity
  mockStatus = 304;
  const second = await cacheMod.exports.fetchLibrarySnapshot();
  assert.equal(lastFetchHeaders["If-None-Match"], '"lv-1-abc"');
  assert.equal(second.notModified, true);
  assert.equal(second.library, first.library, "304 refresh must preserve exact library object reference");

  // Large library (>4000 tracks) stays in module memory and clears sessionStorage without throwing
  const bigTracks = Array.from({ length: cacheMod.exports.MAX_SESSION_STORAGE_TRACKS + 50 }, (_, i) => ({ id: `t${i}` }));
  cacheMod.exports.writeCachedLibrary({ library_version: 2, tracks: bigTracks, albums: [], artists: [], stats: {} });
  assert.equal(storageMap.has("lv-library-cache-v2"), false, ">4000 tracks must skip sessionStorage quota overflow");
  assert.equal(cacheMod.exports.readCachedLibrary().tracks.length, bigTracks.length, "Module memory cache must still serve >4000 tracks");

  // 5. Verify Quick-Drop & CSS perf invariants
  assert.ok(qdSrc.includes(".main-trackList-trackListRow:hover:not(:has("), "Quick-Drop :has() rule must be hover-scoped");
  assert.ok(qdSrc.includes("while (cache.size >= 40)"), "Quick-Drop lyrics cache eviction must use while loop");
  assert.ok(!cssSrc.includes("-webkit-backdrop-filter: blur(16px)"), ".lv-nav-chip must use var(--lv-blur-ctl) instead of hardcoded blur");

  console.log("PASS: v2 Pass 2 virtualization, Icon cache, ETag/304 identity, sessionStorage quota cap, and Quick-Drop/CSS perf verified");
}

testQuickDropUpdateMemoization();
testSpicetifyModularBundle();
testLocalVaultRoutes();
await testQuickDropKeyboardAndMediaKeySkip();
testUnicodeNormKeyAndWindowsPaths();
await testQuickDropWindowsMediaKeyGating();
await testSpotifyPaginationPast1000();
await testV2Pass2FrontendPerfAndVirtualization();
