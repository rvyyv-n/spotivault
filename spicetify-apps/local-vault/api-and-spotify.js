/* SpotiVault — Companion API, Formatting, Path, Routing & Spotify Integration */

const API_BASE = "http://127.0.0.1:48721";

function getReact() {
  return Spicetify.React;
}

function plural(n, singular, pluralWord) {
  const count = Number(n) || 0;
  return `${count} ${count === 1 ? singular : pluralWord || singular + "s"}`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = n;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

function normKey(str) {
  const s = String(str || "");
  if (!s) return "";
  if (/^[\x00-\x7F]*$/.test(s)) {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  }
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "")
    .trim();
}

function detectClientOs(healthPlatform = null) {
  const p = String(healthPlatform || "").toLowerCase();
  if (p === "win32" || p.startsWith("win")) return "windows";
  if (p === "darwin" || p.includes("mac")) return "macos";
  if (p.startsWith("linux")) return "linux";
  const nav =
    (typeof navigator !== "undefined" &&
      (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent)) ||
    "";
  const low = String(nav).toLowerCase();
  if (low.includes("win")) return "windows";
  if (low.includes("mac")) return "macos";
  return "linux";
}

function getOsLabels(hostOs) {
  if (hostOs === "windows") {
    return {
      revealLabel: "Show in Explorer",
      trashNoun: "Recycle Bin",
      trashShort: "Recycle Bin",
      offlineCmd: "schtasks /Run /TN SpicetifyLocalVaultCompanion",
      pathSep: "\\",
    };
  }
  if (hostOs === "macos") {
    return {
      revealLabel: "Reveal in Finder",
      trashNoun: "Trash",
      trashShort: "Trash",
      offlineCmd: "bash local-vault-companion/run.sh",
      pathSep: "/",
    };
  }
  return {
    revealLabel: "Show in File Manager",
    trashNoun: "Trash",
    trashShort: "Trash",
    offlineCmd: "systemctl --user start spicetify-local-vault || bash local-vault-companion/run.sh",
    pathSep: "/",
  };
}

function normalizePathKey(p) {
  let s = String(p || "").trim().replace(/\\/g, "/");
  if (s.length > 1) s = s.replace(/\/+$/, "");
  if (/^[a-zA-Z]:(?:\/|$)/.test(s) || s.startsWith("//")) {
    return s.toLowerCase();
  }
  return s;
}

function pathsEqual(a, b) {
  if (!a || !b) return false;
  return normalizePathKey(a) === normalizePathKey(b);
}

function pathBasename(p) {
  const parts = String(p || "").split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(p || "");
}

function pathParentFolder(relPath) {
  const parts = String(relPath || "").split(/[\\/]+/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : "";
}

function stripExt(filename) {
  return String(filename || "").replace(/\.[^.]+$/, "");
}

const LV_COLLATOR =
  typeof Intl !== "undefined" && typeof Intl.Collator === "function"
    ? new Intl.Collator(undefined, { sensitivity: "base" })
    : null;

function compareLocaleText(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  return LV_COLLATOR ? LV_COLLATOR.compare(sa, sb) : sa.localeCompare(sb);
}

const _TRACK_META_CACHE = typeof WeakMap === "function" ? new WeakMap() : null;

function getTrackSearchMeta(track) {
  if (!track || typeof track !== "object") {
    return { normTitle: "", normStem: "", normArtist: "", normPrimary: "", normAlbum: "", haystack: "", folderKey: "" };
  }
  if (_TRACK_META_CACHE) {
    const hit = _TRACK_META_CACHE.get(track);
    if (hit) return hit;
  }
  const title = String(track.title || "");
  const artist = String(track.artist || "");
  const primary = String(track.primary_artist || "");
  const album = String(track.album || "");
  const ext = String(track.ext || "");
  const meta = {
    normTitle: normKey(title),
    normStem: normKey(stripExt(track.filename)),
    normArtist: normKey(artist === "Unknown Artist" ? "" : artist),
    normPrimary: normKey(primary === "Unknown Artist" ? "" : primary),
    normAlbum: normKey(album === "Unknown Album" ? "" : album),
    haystack: `${title}\0${artist}\0${primary}\0${album}\0${ext}`.toLowerCase(),
    folderKey: normalizePathKey(track.folder),
  };
  if (_TRACK_META_CACHE) _TRACK_META_CACHE.set(track, meta);
  return meta;
}

async function api(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function notify(msg, isError = false) {
  try {
    Spicetify.showNotification(msg, isError, 3200);
  } catch {
    console.log("[LocalVault]", msg);
  }
}

// ---------------------------------------------------------------------------
// Spotify LocalFilesAPI + Cloud Imported Library (LibraryUserCustomization)
// ---------------------------------------------------------------------------
const SPOTIFY_IMPORTED_URI = "spotify:playlist:37i9dQZEVXhds8kU6ckEgw";

function parseLocalUriParts(uri) {
  if (!uri || !uri.startsWith("spotify:local:")) return null;
  const parts = uri.slice("spotify:local:".length).split(":");
  if (parts.length < 4) return null;
  const dec = (s) => {
    try {
      return decodeURIComponent(String(s || "").replace(/\+/g, " "));
    } catch {
      return String(s || "");
    }
  };
  return {
    artist: dec(parts[0]),
    album: dec(parts[1]),
    title: dec(parts[2]),
    durationSec: Number(parts[3]) || 0,
  };
}

function normalizeSpotifyTrackEntry(it, source, index = null) {
  if (!it?.uri) return null;
  const localFileUri = it.formatListAttributes?.local_file_uri || (it.uri.startsWith("spotify:local:") ? it.uri : "");
  const episodeUri = it.formatListAttributes?.episode_uri || (it.uri.startsWith("spotify:episode:") ? it.uri : "");
  const parsed = parseLocalUriParts(localFileUri || it.uri);
  const name = it.name || parsed?.title || "";
  const artist =
    (it.artists && it.artists.map((a) => a?.name).filter(Boolean).join(", ")) ||
    parsed?.artist ||
    "";
  const firstArtist = (it.artists && it.artists[0]?.name) || parsed?.artist || "";
  const album = it.album?.name || parsed?.album || "";
  const durMs = it.duration?.milliseconds ?? 0;
  const durationSec = durMs ? durMs / 1000 : parsed?.durationSec || 0;
  const isCloudImport =
    source === "imported" ||
    (source === "synced" && Boolean(episodeUri || it.uri.startsWith("spotify:episode:")));
  return {
    uri: it.uri,
    uid: it.uid || "",
    metadata: it.metadata || null,
    source, // "local" (LocalFilesAPI) | "imported" (LibraryUserCustomization cloud list) | "synced" (spotify:local-files)
    isCloudImport,
    index,
    localFileUri,
    episodeUri,
    name,
    artist,
    firstArtist,
    album,
    durationSec,
    normTitle: normKey(name),
    normArtist: normKey(artist),
    normFirstArtist: normKey(firstArtist),
    normAlbum: normKey(album),
  };
}

async function fetchAllSpotifyPages(fetchPage, pageSize = 500, maxPages = 60) {
  const all = [];
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    let res;
    try {
      res = await fetchPage(offset, pageSize);
    } catch (err) {
      if (all.length > 0) break;
      throw err;
    }
    const batch = Array.isArray(res) ? res : res?.data || res?.items || [];
    if (!batch.length) break;
    all.push(...batch);
    const total = Number(res?.totalLength ?? res?.total ?? res?.unfilteredTotalLength ?? 0);
    offset += batch.length;
    if (total > 0) {
      if (offset >= total) break;
    } else if (batch.length < pageSize) {
      break;
    }
  }
  return all;
}

async function loadSpotifyLocalIndex() {
  const items = [];
  const seenKeys = new Set();

  const fetchLocal = async () => {
    try {
      const lfa = Spicetify.Platform?.LocalFilesAPI;
      if (lfa && typeof lfa.getTracks === "function") {
        const res = await lfa.getTracks();
        return Array.isArray(res) ? res : res?.items || [];
      }
    } catch (err) {
      console.warn("[LocalVault] LocalFilesAPI unavailable:", err);
    }
    return [];
  };

  const fetchImported = async () => {
    // Exact Spotify 1.3.14 LibraryUserCustomization imported library URI (paginated past 1,000 tracks)
    try {
      const lpApi =
        Spicetify.Platform?.ListPlatformAPI ||
        Spicetify.Platform?.Registry?.resolveNoThrow?.(Symbol.for("ListPlatformAPI"));
      if (lpApi && typeof lpApi.getListContents === "function") {
        const arr = await fetchAllSpotifyPages((offset, limit) =>
          lpApi.getListContents(SPOTIFY_IMPORTED_URI, { offset, limit })
        );
        if (arr.length > 0) return arr;
      }
    } catch {}
    try {
      const plApi = Spicetify.Platform?.PlaylistAPI;
      if (plApi && typeof plApi.getContents === "function") {
        return await fetchAllSpotifyPages((offset, limit) =>
          plApi.getContents(SPOTIFY_IMPORTED_URI, { offset, limit })
        );
      }
    } catch (err) {
      console.warn("[LocalVault] Imported library query unavailable:", err);
    }
    return [];
  };

  const fetchSynced = async () => {
    try {
      const plApi = Spicetify.Platform?.PlaylistAPI;
      if (plApi && typeof plApi.getContents === "function") {
        return await fetchAllSpotifyPages((offset, limit) =>
          plApi.getContents("spotify:local-files", { offset, limit })
        );
      }
    } catch (err) {
      console.warn("[LocalVault] PlaylistAPI(spotify:local-files) unavailable:", err);
    }
    return [];
  };

  // Fetch device-local, cloud-imported (LUC), and local-files playlist indexes in parallel
  const [rawLocal, rawImported, rawSynced] = await Promise.all([fetchLocal(), fetchImported(), fetchSynced()]);

  for (let i = 0; i < rawLocal.length; i++) {
    const entry = normalizeSpotifyTrackEntry(rawLocal[i], "local", i);
    if (!entry) continue;
    const k = `local::${entry.uri}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      items.push(entry);
    }
  }

  for (let i = 0; i < rawImported.length; i++) {
    const entry = normalizeSpotifyTrackEntry(rawImported[i], "imported", i);
    if (!entry) continue;
    const k = `imported::${entry.uri}::${entry.localFileUri}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      items.push(entry);
    }
  }

  for (let i = 0; i < rawSynced.length; i++) {
    const entry = normalizeSpotifyTrackEntry(rawSynced[i], "synced", i);
    if (!entry) continue;
    const k = `synced::${entry.uri}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      items.push(entry);
    }
  }

  return items;
}

function buildSpotifyIndex(items) {
  const list = Array.isArray(items) ? items : [];
  const byTitle = new Map();
  const importedByLocalUri = new Map();
  for (const sp of list) {
    if (!sp) continue;
    if (sp.isCloudImport && sp.localFileUri && !importedByLocalUri.has(sp.localFileUri)) {
      importedByLocalUri.set(sp.localFileUri, sp);
    }
    if (!sp.normTitle) continue;
    let bucket = byTitle.get(sp.normTitle);
    if (!bucket) {
      bucket = [];
      byTitle.set(sp.normTitle, bucket);
    }
    bucket.push(sp);
  }
  return { items: list, byTitle, importedByLocalUri };
}

function resolveSpotifyItem(track, spotifyIndexOrItems) {
  if (!track || !spotifyIndexOrItems) return null;
  const isIndex = !Array.isArray(spotifyIndexOrItems) && spotifyIndexOrItems.byTitle instanceof Map;
  const allItems = isIndex ? spotifyIndexOrItems.items : spotifyIndexOrItems;
  const importedByLocalUri = isIndex ? spotifyIndexOrItems.importedByLocalUri : null;
  if (!allItems?.length) return null;

  const tMeta = getTrackSearchMeta(track);
  const tTitle = tMeta.normTitle;
  const tStem = tMeta.normStem;
  if (!tTitle && !tStem) return null;

  let candidates;
  if (isIndex) {
    const b1 = tTitle ? spotifyIndexOrItems.byTitle.get(tTitle) : null;
    const b2 = tStem && tStem !== tTitle ? spotifyIndexOrItems.byTitle.get(tStem) : null;
    if (!b1 && !b2) return null;
    candidates = b1 && b2 ? [...b1, ...b2] : b1 || b2;
  } else {
    candidates = allItems;
  }

  const tArtist = tMeta.normArtist;
  const tPrimary = tMeta.normPrimary;
  const tAlbum = tMeta.normAlbum;
  const tDur = Number(track.duration) || 0;

  let bestLocal = null;
  let bestLocalScore = 0;
  let bestImported = null;
  let bestImportedScore = 0;
  let bestSynced = null;
  let bestSyncedScore = 0;

  for (const sp of candidates) {
    const durOk = tDur <= 0 || sp.durationSec <= 0 || Math.abs(tDur - sp.durationSec) <= 2.5;
    const titleExact = Boolean(tTitle && sp.normTitle && sp.normTitle === tTitle);
    const stemExact = Boolean(tStem && sp.normTitle && sp.normTitle === tStem);
    if (!titleExact && !stemExact) continue;

    const artistMatch =
      Boolean(tArtist && (sp.normArtist === tArtist || sp.normFirstArtist === tArtist)) ||
      Boolean(tPrimary && (sp.normArtist === tPrimary || sp.normFirstArtist === tPrimary));
    const bothUnknownArtist = !tArtist && !sp.normArtist;
    const albumMatch = Boolean(tAlbum && sp.normAlbum && sp.normAlbum === tAlbum);

    let score = 0;
    if (titleExact && artistMatch && albumMatch && durOk) score = 100;
    else if (titleExact && artistMatch && durOk) score = 92;
    else if (titleExact && bothUnknownArtist && durOk) score = 88;
    else if (titleExact && albumMatch && durOk) score = 84;
    else if (titleExact && durOk) score = 78;
    else if (stemExact && durOk) score = 74;
    else if (titleExact && artistMatch) score = 62;
    else if (titleExact && bothUnknownArtist) score = 55;

    if (sp.source === "local" && score > bestLocalScore) {
      bestLocalScore = score;
      bestLocal = sp;
    } else if (sp.isCloudImport && score > bestImportedScore) {
      bestImportedScore = score;
      bestImported = sp;
    } else if (sp.source === "synced" && score > bestSyncedScore) {
      bestSyncedScore = score;
      bestSynced = sp;
    }
  }

  // Direct exact local_file_uri link takes precedence for Imported detection (matches Spotify's dwp-luc.js)
  const exactImported =
    bestLocal && importedByLocalUri ? importedByLocalUri.get(bestLocal.uri) || null : null;
  const matchedImported = exactImported || (bestImportedScore >= 70 ? bestImported : null);

  if (bestLocalScore >= 55 && bestLocal) {
    return {
      ...bestLocal,
      altSynced: matchedImported || (bestSyncedScore >= 55 ? bestSynced : null),
      importedItem: matchedImported,
      isImported: Boolean(matchedImported),
    };
  }
  if (matchedImported) {
    return {
      ...matchedImported,
      altLocal: null,
      altSynced: bestSyncedScore >= 55 ? bestSynced : null,
      importedItem: matchedImported,
      isImported: true,
    };
  }
  if (bestSyncedScore >= 55 && bestSynced) {
    return { ...bestSynced, altLocal: null, importedItem: null, isImported: false };
  }
  return null;
}

// Locate Spotify's live Redux store via React Fiber (hash- and module-ID-independent)
function getSpotifyReduxStore() {
  const startNodes = [
    document.querySelector(".lv-root"),
    document.getElementById("main-view"),
    document.getElementById("main"),
  ].filter(Boolean);

  for (const node of startNodes) {
    const fiberKey = Object.keys(node).find(
      (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactContainer$")
    );
    if (!fiberKey) continue;
    let f = node[fiberKey];
    // Walk up from .lv-root / #main-view to the root Provider
    let hops = 0;
    while (f && hops < 120) {
      const candidates = [f.memoizedProps?.store, f.memoizedProps?.value?.store];
      for (const st of candidates) {
        if (st && typeof st.dispatch === "function" && typeof st.getState === "function") {
          try {
            if (st.getState()?.ui?.libraryUserCustomizationModal !== undefined) {
              return st;
            }
          } catch {}
        }
      }
      f = f.return;
      hops++;
    }
    // If starting from #main container root, also scan top ~40 child fibers
    let rootF = node[fiberKey]?._internalRoot?.current || node[fiberKey];
    const queue = rootF ? [rootF] : [];
    let visited = 0;
    while (queue.length && visited < 60) {
      const cur = queue.shift();
      visited++;
      const candidates = [cur.memoizedProps?.store, cur.memoizedProps?.value?.store];
      for (const st of candidates) {
        if (st && typeof st.dispatch === "function" && typeof st.getState === "function") {
          try {
            if (st.getState()?.ui?.libraryUserCustomizationModal !== undefined) {
              return st;
            }
          } catch {}
        }
      }
      if (cur.child) queue.push(cur.child);
      if (cur.sibling) queue.push(cur.sibling);
    }
  }
  return null;
}

function getSpotifyLucApi() {
  try {
    return (
      Spicetify.Platform?.Registry?.resolveNoThrow?.(Symbol.for("LibraryUserCustomizationAPI")) ||
      Spicetify.Platform?.LibraryUserCustomizationAPI ||
      null
    );
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Local Vault <-> Spotify History Sub-Route Sync (native < and > Back/Forward)
// ---------------------------------------------------------------------------
const IMPORT_REDIRECT_PATHS = new Set([
  "/playlist/37i9dQZEVXhds8kU6ckEgw",
  "/collection/local-files",
]);

function parseLocalVaultRoute(location) {
  const rawPath = (location?.pathname || "/local-vault").replace(/\/+$/, "") || "/local-vault";
  if (!rawPath.startsWith("/local-vault")) return null;
  const sub = rawPath.slice("/local-vault".length).replace(/^\/+/, "");
  const parts = sub
    ? sub.split("/").map((p) => {
        try {
          return decodeURIComponent(p);
        } catch {
          return p;
        }
      })
    : [];
  const params = new URLSearchParams(location?.search || "");
  const filter = params.get("filter") || "all";
  const head = (parts[0] || "").toLowerCase();

  if (!head || head === "tracks") {
    return { tab: "tracks", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: filter };
  }
  if (head === "albums") {
    return { tab: "albums", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: "all" };
  }
  if (head === "singles") {
    return { tab: "albums", albumView: "singles", selectedAlbumId: null, selectedArtistId: null, trackFilter: "all" };
  }
  if (head === "album" && parts[1]) {
    return { tab: "albums", albumView: "albums", selectedAlbumId: parts[1], selectedArtistId: null, trackFilter: "all" };
  }
  if (head === "artists") {
    return { tab: "artists", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: "all" };
  }
  if (head === "artist" && parts[1]) {
    return { tab: "artists", albumView: "albums", selectedAlbumId: null, selectedArtistId: parts[1], trackFilter: "all" };
  }
  if (head === "folders") {
    return { tab: "folders", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: "all" };
  }
  if (head === "add" || head === "download") {
    return { tab: "download", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: "all" };
  }
  if (head === "lyrics") {
    return { tab: "lyrics", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: "all" };
  }
  return { tab: "tracks", albumView: "albums", selectedAlbumId: null, selectedArtistId: null, trackFilter: filter };
}

function buildLocalVaultUrl({
  tab = "tracks",
  albumView = "albums",
  selectedAlbumId = null,
  selectedArtistId = null,
  trackFilter = "all",
}) {
  if (tab === "lyrics") return "/local-vault/lyrics";
  if (tab === "download") return "/local-vault/add";
  if (tab === "folders") return "/local-vault/folders";
  if (tab === "albums") {
    if (selectedAlbumId) return `/local-vault/album/${encodeURIComponent(selectedAlbumId)}`;
    return albumView === "singles" ? "/local-vault/singles" : "/local-vault/albums";
  }
  if (tab === "artists") {
    if (selectedArtistId) return `/local-vault/artist/${encodeURIComponent(selectedArtistId)}`;
    return "/local-vault/artists";
  }
  if (trackFilter && trackFilter !== "all") {
    return `/local-vault?filter=${encodeURIComponent(trackFilter)}`;
  }
  return "/local-vault";
}

// Prevent Spotify's native Import modal from hijacking navigation to Local Files on submit
let _importRedirectCleanup = null;
function armSpotifyImportRedirectGuard(store) {
  if (typeof _importRedirectCleanup === "function") {
    try { _importRedirectCleanup(); } catch {}
    _importRedirectCleanup = null;
  }
  const history = Spicetify.Platform?.History;
  if (!history) return;

  const curLoc = history.location || {};
  const returnUrl = `${curLoc.pathname || "/local-vault"}${curLoc.search || ""}`;
  window.__LV_RETURN_PATH__ = returnUrl;
  window.__LV_KEEP_IN_VAULT_UNTIL__ = Date.now() + 180000;

  const origPush = history.push;
  const origReplace = history.replace;
  let active = true;
  let modalWasOpen = false;
  let closeGraceTimer = null;
  let hardTimer = null;
  let unsubStore = null;

  const extractPath = (arg) => {
    const raw = typeof arg === "string" ? arg : arg?.pathname || "";
    return raw.split("?")[0].replace(/\/+$/, "");
  };

  const cleanup = () => {
    if (!active) return;
    active = false;
    if (closeGraceTimer) clearTimeout(closeGraceTimer);
    if (hardTimer) clearTimeout(hardTimer);
    try { unsubStore?.(); } catch {}
    if (history.push === wrappedPush) history.push = origPush;
    if (history.replace === wrappedReplace) history.replace = origReplace;
    if (_importRedirectCleanup === cleanup) _importRedirectCleanup = null;
  };

  const wrappedPush = function (to, state) {
    const target = extractPath(to);
    if (active && IMPORT_REDIRECT_PATHS.has(target) && (history.location?.pathname || "").startsWith("/local-vault")) {
      // Silently absorb Spotify Import modal's redirect so the user stays in Local Vault
      window.__LV_KEEP_IN_VAULT_UNTIL__ = 0;
      cleanup();
      notify("Uploading to Spotify Library…");
      return;
    }
    return origPush.call(this, to, state);
  };

  const wrappedReplace = function (to, state) {
    const target = extractPath(to);
    if (active && IMPORT_REDIRECT_PATHS.has(target) && (history.location?.pathname || "").startsWith("/local-vault")) {
      window.__LV_KEEP_IN_VAULT_UNTIL__ = 0;
      cleanup();
      notify("Uploading to Spotify Library…");
      return;
    }
    return origReplace.call(this, to, state);
  };

  history.push = wrappedPush;
  history.replace = wrappedReplace;

  if (store && typeof store.subscribe === "function") {
    unsubStore = store.subscribe(() => {
      try {
        const isOpen = Boolean(store.getState()?.ui?.libraryUserCustomizationModal?.isOpen);
        if (isOpen) {
          modalWasOpen = true;
        } else if (modalWasOpen && !closeGraceTimer) {
          // Modal just closed (submit or cancel): keep guard briefly to catch the immediate redirect, then clean up
          window.__LV_KEEP_IN_VAULT_UNTIL__ = Date.now() + 2200;
          closeGraceTimer = setTimeout(() => {
            window.__LV_KEEP_IN_VAULT_UNTIL__ = 0;
            cleanup();
          }, 2200);
        }
      } catch {}
    });
  }

  hardTimer = setTimeout(() => {
    window.__LV_KEEP_IN_VAULT_UNTIL__ = 0;
    cleanup();
  }, 180000);

  _importRedirectCleanup = cleanup;
}

const CLOUD_IMPORT_UNAVAILABLE_MSG =
  "Spotify's Import to Library beta isn't enabled for your account/region yet — copy files to your phone's Spotify Local Files folder to play on mobile.";

function getSpotifyCloudImportFlagState() {
  try {
    const resolver =
      Spicetify.RemoteConfigResolver?.value ||
      Spicetify.Platform?.RemoteConfiguration ||
      null;
    const readFlag = (name) => {
      if (!resolver) return null;
      if (typeof resolver.getValue === "function") {
        const v = resolver.getValue(name);
        if (typeof v === "boolean") return v;
      }
      const props = resolver.properties || resolver._properties;
      if (props && typeof props.get === "function") {
        const v = props.get(name);
        if (typeof v === "boolean") return v;
        if (v && typeof v.value === "boolean") return v.value;
      }
      if (props && typeof props === "object" && name in props) {
        const v = props[name];
        if (typeof v === "boolean") return v;
        if (v && typeof v.value === "boolean") return v.value;
      }
      return null;
    };
    const creation = readFlag("enableLibraryUserCustomizationCreation");
    const dist = readFlag("enableLibraryUserCustomizationDistribution");
    if (creation === false || dist === false) return false;
    if (creation === true && dist === true) return true;
  } catch {}
  return null;
}

function openSpotifyImportModal(localUris = []) {
  if (getSpotifyCloudImportFlagState() === false) return false;
  const store = getSpotifyReduxStore();
  if (!store) return false;
  armSpotifyImportRedirectGuard(store);
  const cleanUris = Array.from(new Set((localUris || []).filter((u) => typeof u === "string" && u.startsWith("spotify:local:"))));
  if (cleanUris.length > 0) {
    store.dispatch({
      type: "libraryUserCustomizationModal/openLibraryUserCustomization",
      payload: cleanUris.slice(0, 10),
    });
  } else {
    store.dispatch({ type: "libraryUserCustomizationModal/open" });
  }
  // Safety net: if Spotify didn't mount the dialog (flag off on an unrecognized build), clean up & notify
  setTimeout(() => {
    try {
      const stillFlaggedOpen = Boolean(store.getState()?.ui?.libraryUserCustomizationModal?.isOpen);
      const hasDialog = Boolean(document.querySelector('[role="dialog"], .GenericModal, [data-testid="image-file-picker"]'));
      if (stillFlaggedOpen && !hasDialog) {
        store.dispatch({ type: "libraryUserCustomizationModal/close" });
        notify(CLOUD_IMPORT_UNAVAILABLE_MSG, true);
      }
    } catch {}
  }, 900);
  return true;
}

async function uploadTrackDirectlyToSpotify(lucApi, track) {
  if (!lucApi?.queue?.submit) throw new Error("Spotify upload queue is not ready yet");
  const streamResp = await fetch(`${API_BASE}/api/stream/${encodeURIComponent(track.id)}`);
  if (!streamResp.ok) throw new Error(`Could not read "${track.title}" from companion`);
  const audioBlob = await streamResp.blob();
  const ext = (track.ext || "").toLowerCase();
  const mime =
    ext === "mp3"
      ? "audio/mpeg"
      : ext === "m4a" || ext === "mp4"
      ? "audio/mp4"
      : ext === "wav"
      ? "audio/wav"
      : audioBlob.type || "application/octet-stream";
  const file = new File([audioBlob], track.filename || `${track.title}.${ext || "m4a"}`, { type: mime });

  let imageFile = null;
  if (track.artwork_url) {
    try {
      const artResp = await fetch(`${API_BASE}${track.artwork_url}`);
      if (artResp.ok) {
        const artBlob = await artResp.blob();
        if (artBlob.size > 0) {
          imageFile = new File([artBlob], "cover.jpg", { type: artBlob.type || "image/jpeg" });
        }
      }
    } catch {}
  }

  const durSec = Math.round(Number(track.duration) || 0);
  const durMs = Math.round((Number(track.duration) || 0) * 1000);
  const artistStr = track.artist && track.artist !== "Unknown Artist" ? track.artist : "";
  const albumStr =
    track.album && !["unknown album", "single", "singles"].includes(track.album.trim().toLowerCase())
      ? track.album
      : "";
  return lucApi.queue.submit({
    title: String(track.title || track.filename || "Untitled").slice(0, 200),
    description: artistStr,
    isExplicit: false,
    imageFile,
    skipEmbeddedArtwork: false,
    localFileMetadata: {
      artist: artistStr,
      album: albumStr,
      title: String(track.title || track.filename || "Untitled").slice(0, 200),
      durationSeconds: durSec,
      durationMilliseconds: durMs,
    },
    file,
  });
}

function getCurrentSpotifyPlayback() {
  try {
    const st = Spicetify.Platform?.PlayerAPI?.getState?.();
    if (st) {
      return {
        uri: st.item?.uri || "",
        isPaused: Boolean(st.isPaused),
        timestamp: st.timestamp || 0,
      };
    }
  } catch {}
  return {
    uri: Spicetify.Player?.data?.item?.uri || "",
    isPaused: !Spicetify.Player?.isPlaying?.(),
    timestamp: 0,
  };
}

async function waitForPlaybackActive(targetUris, prevTimestamp) {
  const uriSet = new Set((targetUris || []).filter(Boolean));
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 90));
    const cur = getCurrentSpotifyPlayback();
    if (cur.uri && uriSet.has(cur.uri) && !cur.isPaused) return true;
    // Also detect if Spotify transitioned and started playing our target even while buffering
    if (cur.uri && uriSet.has(cur.uri) && cur.timestamp && cur.timestamp !== prevTimestamp) {
      if (!cur.isPaused) return true;
    }
  }
  const finalState = getCurrentSpotifyPlayback();
  return Boolean(finalState.uri && uriSet.has(finalState.uri) && !finalState.isPaused);
}

function reportPlaybackDiag(payload) {
  fetch(`${API_BASE}/api/debug/playback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ts: Date.now(), ...payload }),
  }).catch(() => {});
}

function collectPlaybackRestrictions(playerApi) {
  try {
    const st = playerApi?.getState?.();
    if (!st) return {};
    return {
      canSkipNext: Boolean(st.restrictions?.canSkipNext),
      canSkipPrev: Boolean(st.restrictions?.canSkipPrevious),
      nextCount: Array.isArray(st.nextItems) ? st.nextItems.length : null,
      disallowNext: st.restrictions?.disallowSkippingNextReasons || [],
    };
  } catch {
    return {};
  }
}

async function playInSpotifyContext(spItem, spotifyIndexOrItems = [], contextTracks = [], opts = {}) {
  const playerApi = Spicetify.Platform?.PlayerAPI;
  if (!playerApi || typeof playerApi.play !== "function") {
    throw new Error("Spotify PlayerAPI unavailable");
  }

  const spIndex = Array.isArray(spotifyIndexOrItems)
    ? buildSpotifyIndex(spotifyIndexOrItems)
    : spotifyIndexOrItems?.byTitle instanceof Map
    ? spotifyIndexOrItems
    : buildSpotifyIndex([]);
  const allSpotifyItems = spIndex.items;

  const prevState = getCurrentSpotifyPlayback();
  const targetUris = [
    spItem.uri,
    spItem.altSynced?.uri,
    spItem.importedItem?.uri,
    spItem.importedItem?.episodeUri,
    spItem.localFileUri,
  ].filter(Boolean);
  const errors = [];

  // Build ordered playback queue matching Spotify 1.3.14 dwp-luc.js:
  // - If playing an Album, Artist, or multi-track list (>= 2 playable tracks), queue ONLY those
  //   tracks so playing an album plays strictly that album in exact track order!
  // - Only append remaining local library tracks when the context has <= 1 track (e.g. a lone Single).
  const orderedPlayable = [];
  const seenUris = new Set();
  const pushIfPlayable = (item) => {
    if (!item?.uri || seenUris.has(item.uri)) return;
    if (item.source === "local" || item.uri.startsWith("spotify:local:")) {
      seenUris.add(item.uri);
      orderedPlayable.push(item);
    }
  };

  if (contextTracks?.length) {
    const resolvedMap = opts.resolvedMap instanceof Map ? opts.resolvedMap : null;
    for (const tr of contextTracks) {
      const res = resolvedMap ? resolvedMap.get(tr.id) : resolveSpotifyItem(tr, spIndex);
      if (res) pushIfPlayable(res);
    }
  }
  if (!seenUris.has(spItem.uri) && (spItem.source === "local" || spItem.uri.startsWith("spotify:local:"))) {
    seenUris.add(spItem.uri);
    orderedPlayable.unshift(spItem);
  }

  const isMultiTrackContext = orderedPlayable.length >= 2 || Boolean(opts.strictContext);
  if (!isMultiTrackContext) {
    for (const it of allSpotifyItems) {
      if (it.source === "local") pushIfPlayable(it);
    }
    for (const it of allSpotifyItems) {
      if (it.source === "synced" && it.uri?.startsWith("spotify:local:")) pushIfPlayable(it);
    }
  }

  const playOptionsExtra = opts.disableShuffle ? { shuffle: false } : {};

  // Strategy 1: Exact Spotify 1.3.14 dwp-luc.js device-local context (spotify:internal:local-files + ordered pages)
  if ((spItem.source === "local" || spItem.uri.startsWith("spotify:local:")) && orderedPlayable.length > 0) {
    const pageItems = orderedPlayable.map((it, idx) => ({
      uri: it.uri,
      uid: it.uid || `lv-${idx}`,
      ...(it.metadata ? { metadata: it.metadata } : {}),
      provider: null,
    }));
    const targetIdx = Math.max(0, pageItems.findIndex((x) => x.uri === spItem.uri));
    const targetEntry = pageItems[targetIdx];

    try {
      await playerApi.play(
        {
          uri: "spotify:internal:local-files",
          pages: [{ items: pageItems }],
        },
        { featureIdentifier: "local_files" },
        {
          ...playOptionsExtra,
          skipTo: {
            uri: targetEntry.uri,
            uid: targetEntry.uid,
            index: targetIdx,
          },
        }
      );
      if (await waitForPlaybackActive(targetUris, prevState.timestamp)) {
        window.__LV_ACTIVE_QUEUE__ = { key: opts.collectionKey || null, items: pageItems, strict: isMultiTrackContext, ts: Date.now() };
        reportPlaybackDiag({
          strategy: "internal-local-files-pages",
          ok: true,
          uri: spItem.uri,
          count: pageItems.length,
          targetIdx,
          strictContext: isMultiTrackContext,
          totalSpotify: allSpotifyItems.length,
          ...collectPlaybackRestrictions(playerApi),
        });
        return true;
      }
      errors.push("internal-local-files-pages did not activate playback");
    } catch (err) {
      errors.push(`internal-local-files-pages: ${err?.message || err}`);
    }

    // Strategy 2: Retry ordered pages with fresh synthetic uids (in case native rowIds rotated)
    try {
      const synthItems = orderedPlayable.map((it, idx) => ({
        uri: it.uri,
        uid: `lv-s-${idx}`,
        provider: null,
      }));
      const sTarget = synthItems[targetIdx];
      await playerApi.play(
        {
          uri: "spotify:internal:local-files",
          pages: [{ items: synthItems }],
        },
        { featureIdentifier: "local_files" },
        { ...playOptionsExtra, skipTo: { uri: sTarget.uri, uid: sTarget.uid, index: targetIdx } }
      );
      if (await waitForPlaybackActive(targetUris, prevState.timestamp)) {
        window.__LV_ACTIVE_QUEUE__ = { key: opts.collectionKey || null, items: synthItems, strict: isMultiTrackContext, ts: Date.now() };
        reportPlaybackDiag({
          strategy: "internal-local-files-pages-synth",
          ok: true,
          uri: spItem.uri,
          count: synthItems.length,
          targetIdx,
          strictContext: isMultiTrackContext,
          totalSpotify: allSpotifyItems.length,
          ...collectPlaybackRestrictions(playerApi),
        });
        return true;
      }
      errors.push("internal-local-files-pages-synth did not activate playback");
    } catch (err) {
      errors.push(`internal-local-files-pages-synth: ${err?.message || err}`);
    }
  }

  // Strategy 3: Synced / Playlist spotify:local-files context (exact dwp-luc.js eo path with useListPlatformPlay)
  const synced = spItem.source === "synced" ? spItem : spItem.altSynced || spItem;
  try {
    await playerApi.play(
      { uri: "spotify:local-files" },
      { featureIdentifier: "local_files", referrerIdentifier: "your_library" },
      {
        useListPlatformPlay: true,
        skipTo: {
          uri: synced.uri,
          ...(synced.uid ? { uid: synced.uid } : {}),
          ...(typeof synced.index === "number" ? { index: synced.index } : {}),
        },
      }
    );
    if (await waitForPlaybackActive(targetUris, prevState.timestamp)) {
      reportPlaybackDiag({
        strategy: "synced-local-files",
        ok: true,
        uri: synced.uri,
        totalSpotify: allSpotifyItems.length,
        ...collectPlaybackRestrictions(playerApi),
      });
      return true;
    }
    errors.push("synced-local-files did not activate playback");
  } catch (err) {
    errors.push(`synced-local-files: ${err?.message || err}`);
  }

  // Strategy 4: Final Spicetify.Player.playUri fallback
  if (typeof Spicetify.Player?.playUri === "function") {
    try {
      await Spicetify.Player.playUri(spItem.uri);
      if (await waitForPlaybackActive(targetUris, prevState.timestamp)) {
        reportPlaybackDiag({
          strategy: "player-playUri-fallback",
          ok: true,
          uri: spItem.uri,
          totalSpotify: allSpotifyItems.length,
          ...collectPlaybackRestrictions(playerApi),
        });
        return true;
      }
      errors.push("player-playUri-fallback did not activate playback");
    } catch (err) {
      errors.push(`player-playUri-fallback: ${err?.message || err}`);
    }
  }

  reportPlaybackDiag({ strategy: "all-failed", ok: false, uri: spItem.uri, source: spItem.source, errors });
  throw new Error(errors.join(" | "));
}

async function loadWritablePlaylists() {
  const out = [];
  try {
    const rootApi = Spicetify.Platform?.RootlistAPI;
    if (!rootApi || typeof rootApi.getContents !== "function") return out;
    const root = await rootApi.getContents();
    const walk = (node) => {
      if (!node) return;
      const list = node.items || [];
      for (const item of list) {
        if (!item) continue;
        if (item.type === "folder") {
          walk(item);
        } else if (item.type === "playlist" && item.uri) {
          const writable = Boolean(
            item.isOwnedBySelf ||
              item.isCollaborative ||
              item.collaborative ||
              item.canAdd
          );
          if (writable) {
            out.push({
              uri: item.uri,
              name: item.name || "Untitled Playlist",
              image: item.images?.[0]?.url || "",
              trackCount: item.totalLength ?? item.unfilteredTotalLength ?? null,
            });
          }
        }
      }
    };
    walk(root);
  } catch (err) {
    console.warn("[LocalVault] RootlistAPI unavailable:", err);
  }
  return out;
}

async function addUrisToPlaylist(playlistUri, playlistName, uris) {
  const valid = (uris || []).filter(Boolean);
  if (!valid.length) {
    notify("Track isn't indexed in Spotify Local Files yet", true);
    return false;
  }
  const playlistApi = Spicetify.Platform?.PlaylistAPI;
  if (!playlistApi || typeof playlistApi.add !== "function") {
    notify("Spotify PlaylistAPI is unavailable", true);
    return false;
  }
  await playlistApi.add(playlistUri, valid, { after: "end" });
  notify(`Added ${plural(valid.length, "track")} to "${playlistName}"`);
  return true;
}

async function createPlaylistAndAdd(name, uris) {
  const clean = (name || "").trim();
  if (!clean) return false;
  const rootApi = Spicetify.Platform?.RootlistAPI;
  if (!rootApi || typeof rootApi.createPlaylist !== "function") {
    notify("Cannot create playlists from this Spotify build", true);
    return false;
  }
  const newUri = await rootApi.createPlaylist(clean, { after: "start" });
  if (!newUri) {
    notify("Failed to create playlist", true);
    return false;
  }
  if (uris?.length) {
    await Spicetify.Platform.PlaylistAPI.add(newUri, uris, { after: "end" });
    notify(`Created "${clean}" with ${plural(uris.length, "track")}`);
  } else {
    notify(`Created playlist "${clean}"`);
  }
  return true;
}

const COMMA_ARTIST_EXCEPTIONS_JS = [
  "Tyler, The Creator",
  "Earth, Wind & Fire",
  "Earth, Wind and Fire",
  "Crosby, Stills & Nash",
  "Crosby, Stills, Nash & Young",
  "Emerson, Lake & Palmer",
  "Peter, Paul and Mary",
  "Peter, Bjorn and John",
  "Black Country, New Road",
  "Danny Brown, JPEGMAFIA",
];

function splitArtistString(raw) {
  const str = String(raw || "").trim();
  if (!str || str.toLowerCase() === "unknown artist") return [];
  let working = str;
  const sentinels = {};
  COMMA_ARTIST_EXCEPTIONS_JS.forEach((exc, idx) => {
    const re = new RegExp(exc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
    working = working.replace(re, (m) => {
      const tok = `__LVCOMMA${idx}__`;
      sentinels[tok] = m;
      return tok;
    });
  });
  const parts = working
    .split(/\s*(?:,|;|\/|\b(?:feat\.?|ft\.?|featuring)\b)\s*/i)
    .map((p) => {
      let out = p.trim();
      for (const [tok, orig] of Object.entries(sentinels)) {
        out = out.replace(tok, orig);
      }
      return out.replace(/^[\(\[\-\s]+|[\)\]\-\s]+$/g, "").trim();
    })
    .filter((p) => p && p.toLowerCase() !== "unknown artist");
  const seen = new Set();
  const dedup = [];
  for (const p of parts) {
    const lk = p.toLowerCase();
    if (!seen.has(lk)) {
      seen.add(lk);
      dedup.push(p);
    }
  }
  return dedup;
}

function getTrackArtistsList(track) {
  if (Array.isArray(track?.artists) && track.artists.length) {
    return track.artists.filter((a) => a && a !== "Unknown Artist");
  }
  return splitArtistString(track?.artist || "");
}


const LIBRARY_CACHE_KEY = "lv-library-cache-v2";
const MAX_SESSION_STORAGE_TRACKS = 4000;
const EMPTY_LIBRARY = {
  tracks: [],
  albums: [],
  artists: [],
  folders: [],
  duplicates: { groups: [], duplicate_track_ids: [], redundant_count: 0 },
  artist_merge_suggestions: [],
  stats: {},
};

// Module-level caches survive Spicetify route unmounts so ETag/304 & instant remount work even at 15k+ tracks
let _memLibraryCache = null;
let _memLibraryEtag = "";
let _memLibraryVersion = null;
let _memConfigCache = null;
let _memSpotifyItemsCache = null;
let _memSpotifyItemsSig = "";
let _lastCachedLibSig = "";
let _pendingStorageWriteId = null;

function readCachedLibrary() {
  if (_memLibraryCache && Array.isArray(_memLibraryCache.tracks)) {
    return _memLibraryCache;
  }
  try {
    const raw = sessionStorage.getItem(LIBRARY_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.tracks)) {
        _memLibraryCache = parsed;
        if (typeof parsed.library_version === "number") _memLibraryVersion = parsed.library_version;
        return parsed;
      }
    }
  } catch {}
  return EMPTY_LIBRARY;
}

function getCachedLibraryVersion() {
  return _memLibraryVersion;
}

function readCachedConfig() {
  return _memConfigCache;
}

function writeCachedConfig(cfg) {
  if (cfg && typeof cfg === "object") _memConfigCache = cfg;
}

function computeSpotifyItemsSig(items) {
  if (!Array.isArray(items) || !items.length) return "0";
  let importedCount = 0;
  let hash = 2166136261;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it?.isCloudImport) importedCount++;
    const u = String(it?.uri || "");
    for (let j = 0; j < u.length; j++) {
      hash ^= u.charCodeAt(j);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${items.length}:${importedCount}:${hash >>> 0}`;
}

function readCachedSpotifyItems() {
  return Array.isArray(_memSpotifyItemsCache) ? _memSpotifyItemsCache : [];
}

function writeCachedSpotifyItems(items) {
  const list = Array.isArray(items) ? items : [];
  const nextSig = computeSpotifyItemsSig(list);
  if (_memSpotifyItemsCache && nextSig === _memSpotifyItemsSig) {
    return { changed: false, items: _memSpotifyItemsCache };
  }
  _memSpotifyItemsCache = list;
  _memSpotifyItemsSig = nextSig;
  return { changed: true, items: list };
}

function writeCachedLibrary(lib) {
  if (!lib || !Array.isArray(lib.tracks)) return;
  if (typeof lib.library_version === "number" && lib.library_version !== _memLibraryVersion) {
    _memLibraryEtag = "";
  }
  _memLibraryCache = lib;
  if (typeof lib.library_version === "number") _memLibraryVersion = lib.library_version;

  const st = lib.stats || {};
  const sig = `${lib.library_version ?? ""}:${lib.tracks.length}:${lib.albums?.length || 0}:${lib.artists?.length || 0}:${st.total_size || 0}:${st.scanned_at || 0}`;
  if (sig === _lastCachedLibSig) return;

  // Skip sessionStorage serialization above ~4,000 tracks to avoid main-thread stalls & 5MB quota errors
  if (lib.tracks.length > MAX_SESSION_STORAGE_TRACKS) {
    _lastCachedLibSig = sig;
    try {
      sessionStorage.removeItem(LIBRARY_CACHE_KEY);
    } catch {}
    return;
  }

  const persist = () => {
    _pendingStorageWriteId = null;
    try {
      sessionStorage.setItem(LIBRARY_CACHE_KEY, JSON.stringify(lib));
      _lastCachedLibSig = sig;
    } catch {
      try {
        sessionStorage.removeItem(LIBRARY_CACHE_KEY);
      } catch {}
    }
  };

  if (typeof requestIdleCallback === "function") {
    if (_pendingStorageWriteId !== null && typeof cancelIdleCallback === "function") {
      cancelIdleCallback(_pendingStorageWriteId);
    }
    _pendingStorageWriteId = requestIdleCallback(persist, { timeout: 1500 });
  } else if (typeof setTimeout === "function") {
    if (_pendingStorageWriteId !== null && typeof clearTimeout === "function") {
      clearTimeout(_pendingStorageWriteId);
    }
    _pendingStorageWriteId = setTimeout(persist, 0);
  } else {
    persist();
  }
}

async function fetchLibrarySnapshot({ scan = false, forceFull = false } = {}) {
  const headers = {};
  if (!forceFull && _memLibraryEtag && _memLibraryCache) {
    headers["If-None-Match"] = _memLibraryEtag;
  }
  const url = `${API_BASE}/api/library${scan ? "?scan=1" : ""}`;
  const res = await fetch(url, { headers });
  const respEtag = res.headers?.get?.("ETag") || "";
  if (res.status === 304 && _memLibraryCache) {
    if (respEtag) _memLibraryEtag = respEtag;
    return { notModified: true, etag: _memLibraryEtag, library: _memLibraryCache };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  writeCachedLibrary(data);
  if (respEtag) _memLibraryEtag = respEtag;
  return { notModified: false, etag: respEtag, library: data };
}

