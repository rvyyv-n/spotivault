/* SpotiVault — Native Spotify Local Files Custom App
 * Entry point and main library shell. Shared modules are loaded via manifest.json subfiles:
 *   api-and-spotify.js, ui-primitives.js, modals.js, add-music.js
 */

// ---------------------------------------------------------------------------
// Main App
// ---------------------------------------------------------------------------
function LocalVaultApp() {
  const React = getReact();
  const h = React.createElement;

  const [library, setLibrary] = React.useState(readCachedLibrary);
  const [online, setOnline] = React.useState(() => library.tracks.length > 0);
  const [config, setConfig] = React.useState(readCachedConfig);
  const [spotifyItems, setSpotifyItems] = React.useState(readCachedSpotifyItems);
  const [lucJobs, setLucJobs] = React.useState([]);
  const lucRefreshTimerRef = React.useRef(null);
  const [nowPlaying, setNowPlaying] = React.useState(() => ({
    uri: Spicetify.Player?.data?.item?.uri || "",
    isPlaying: Boolean(Spicetify.Player?.isPlaying?.()),
  }));
  const [jobs, setJobs] = React.useState([]);
  const [convertJobs, setConvertJobs] = React.useState([]);
  const [lyricsJobs, setLyricsJobs] = React.useState([]);
  const seenLyricsFoundRef = React.useRef(new Map()); // jobId -> foundCount
  const [spotifySync, setSpotifySync] = React.useState(null);
  const [dismissedSyncKey, setDismissedSyncKey] = React.useState(() => {
    try {
      return sessionStorage.getItem("lv-dismissed-sync-key") || "";
    } catch {
      return "";
    }
  });
  const seenConvertStateRef = React.useRef(new Map()); // jobId -> completedCount
  const [cloudImportAvailable, setCloudImportAvailable] = React.useState(() => getSpotifyCloudImportFlagState() !== false);

  const initialRoute = React.useMemo(
    () => parseLocalVaultRoute(Spicetify.Platform?.History?.location) || {
      tab: "tracks",
      albumView: "albums",
      selectedAlbumId: null,
      selectedArtistId: null,
      trackFilter: "all",
    },
    []
  );
  const [tab, setTab] = React.useState(initialRoute.tab);
  const [search, setSearch] = React.useState("");
  const [searchOpen, setSearchOpen] = React.useState(false);
  const searchInputRef = React.useRef(null);
  const [trackFilter, setTrackFilter] = React.useState(initialRoute.trackFilter);
  const [sortBy, setSortBy] = React.useState("recent");
  const [sortDir, setSortDir] = React.useState("desc");
  const [albumSort, setAlbumSort] = React.useState("name");
  const [albumSortDir, setAlbumSortDir] = React.useState("asc");
  const [albumView, setAlbumView] = React.useState(initialRoute.albumView); // "albums" | "singles"
  const [artistSort, setArtistSort] = React.useState("tracks");
  const [artistSortDir, setArtistSortDir] = React.useState("desc");
  const [showFeaturedArtists, setShowFeaturedArtists] = React.useState(false);

  const [selectedAlbumId, setSelectedAlbumId] = React.useState(initialRoute.selectedAlbumId);
  const [selectedArtistId, setSelectedArtistId] = React.useState(initialRoute.selectedArtistId);

  const navigateVault = React.useCallback((nextState, { replace = false } = {}) => {
    const resolved = {
      tab: nextState.tab ?? "tracks",
      albumView: nextState.albumView ?? "albums",
      selectedAlbumId: nextState.selectedAlbumId ?? null,
      selectedArtistId: nextState.selectedArtistId ?? null,
      trackFilter: nextState.trackFilter ?? "all",
    };
    setTab(resolved.tab);
    setAlbumView(resolved.albumView);
    setSelectedAlbumId(resolved.selectedAlbumId);
    setSelectedArtistId(resolved.selectedArtistId);
    if (nextState.trackFilter !== undefined) {
      setTrackFilter(resolved.trackFilter);
    }

    const history = Spicetify.Platform?.History;
    if (!history) return;
    const targetUrl = buildLocalVaultUrl(resolved);
    const curLoc = history.location || {};
    const curUrl = `${(curLoc.pathname || "").replace(/\/+$/, "") || "/local-vault"}${curLoc.search || ""}`;
    if (targetUrl !== curUrl) {
      if (replace && typeof history.replace === "function") {
        history.replace(targetUrl);
      } else if (typeof history.push === "function") {
        history.push(targetUrl);
      }
    }
  }, []);

  // Sync Local Vault view state whenever Spotify's Back (<) or Forward (>) history buttons fire
  React.useEffect(() => {
    const history = Spicetify.Platform?.History;
    if (!history?.listen) return;
    const unlisten = history.listen((loc) => {
      const parsed = parseLocalVaultRoute(loc);
      if (!parsed) return;
      setTab(parsed.tab);
      setAlbumView(parsed.albumView);
      setSelectedAlbumId(parsed.selectedAlbumId);
      setSelectedArtistId(parsed.selectedArtistId);
      setTrackFilter(parsed.trackFilter);
    });
    return () => {
      try { unlisten?.(); } catch {}
    };
  }, []);
  const [selectMode, setSelectMode] = React.useState(false);
  const [selectedTrackIds, setSelectedTrackIds] = React.useState([]);
  const [lastClickedId, setLastClickedId] = React.useState(null);
  const [contextMenu, setContextMenu] = React.useState(null); // { tracks, x, y, contextTracks }


  const [editingTracks, setEditingTracks] = React.useState(null);
  const [aiModalState, setAiModalState] = React.useState(null); // { tracks, mode }
  const [mergeModalState, setMergeModalState] = React.useState(null); // { prefillSource }
  const [artistPhotoModal, setArtistPhotoModal] = React.useState(null); // artistName string
  const [qrTransferModal, setQrTransferModal] = React.useState(null); // { tracks, label }
  const [lyricsModalTrack, setLyricsModalTrack] = React.useState(null);
  const [lyricsRevision, setLyricsRevision] = React.useState(0);
  const [inspectorTrack, setInspectorTrack] = React.useState(null);
  const [showDupResolver, setShowDupResolver] = React.useState(false);
  const [confirmState, setConfirmState] = React.useState(null); // { title, message, confirmLabel, danger, onConfirm }
  const [reorderAlbumId, setReorderAlbumId] = React.useState(null);
  const [reorderTrackIds, setReorderTrackIds] = React.useState([]);
  const [dragTrackId, setDragTrackId] = React.useState(null);
  const [dragOverTrackId, setDragOverTrackId] = React.useState(null);
  const [savingOrder, setSavingOrder] = React.useState(false);
  const [showSettings, setShowSettings] = React.useState(false);
  const [hostOs, setHostOs] = React.useState(() => detectClientOs());
  const osLabels = React.useMemo(() => getOsLabels(hostOs), [hostOs]);
  const [updateInfo, setUpdateInfo] = React.useState(null);
  const lastUpdateCheckRef = React.useRef(0);
  const [previewTrack, setPreviewTrack] = React.useState(null);
  const [previewPlaying, setPreviewPlaying] = React.useState(false);
  const previewAudioRef = React.useRef(null);
  const previewContextRef = React.useRef([]);
  const [scanning, setScanning] = React.useState(false);
  const prevDoneRef = React.useRef(0);
  const activeTracksListRef = React.useRef([]);

  // Sync live Spotify player state WITHOUT re-rendering on progress/seek ticks
  React.useEffect(() => {
    const syncPlayer = () => {
      const cur = getCurrentSpotifyPlayback();
      const nextUri = cur.uri || "";
      const nextPlaying = Boolean(nextUri && !cur.isPaused);
      setNowPlaying((prev) =>
        prev.uri === nextUri && prev.isPlaying === nextPlaying
          ? prev
          : { uri: nextUri, isPlaying: nextPlaying }
      );
    };
    syncPlayer();
    const playerEvents = Spicetify.Platform?.PlayerAPI?.getEvents?.();
    try {
      Spicetify.Player?.addEventListener?.("songchange", syncPlayer);
      Spicetify.Player?.addEventListener?.("onplaypause", syncPlayer);
      playerEvents?.addListener?.("update", syncPlayer);
    } catch {}
    return () => {
      try {
        Spicetify.Player?.removeEventListener?.("songchange", syncPlayer);
        Spicetify.Player?.removeEventListener?.("onplaypause", syncPlayer);
        playerEvents?.removeListener?.("update", syncPlayer);
      } catch {}
    };
  }, []);

  // Bind MediaSession next/prev handlers when HTML5 preview dock is active so F7/F9 work there too
  React.useEffect(() => {
    if (!previewTrack || !navigator?.mediaSession) return;
    const stepPreview = (delta) => {
      const list = previewContextRef.current || [];
      if (!list.length) return;
      const idx = list.findIndex((x) => x.id === previewTrack.id);
      if (idx === -1) return;
      const nextIdx = (idx + delta + list.length) % list.length;
      if (list[nextIdx]) setPreviewTrack(list[nextIdx]);
    };
    try {
      navigator.mediaSession.setActionHandler("nexttrack", () => stepPreview(1));
      navigator.mediaSession.setActionHandler("previoustrack", () => stepPreview(-1));
    } catch {}
    return () => {
      try {
        navigator.mediaSession.setActionHandler("nexttrack", null);
        navigator.mediaSession.setActionHandler("previoustrack", null);
      } catch {}
    };
  }, [previewTrack]);

  // Live-update Spotify LocalFilesAPI + Imported Library (LibraryUserCustomization) whenever changes happen
  React.useEffect(() => {
    const cleanups = [];
    let reloadTimer = null;
    let reloadInFlight = false;
    let reloadQueued = false;
    let disposed = false;

    const runReload = () => {
      if (disposed) return;
      if (reloadInFlight) {
        reloadQueued = true;
        return;
      }
      reloadInFlight = true;
      loadSpotifyLocalIndex()
        .then((items) => {
          if (!disposed) setSpotifyItems(items);
        })
        .catch(() => {})
        .finally(() => {
          reloadInFlight = false;
          if (reloadQueued && !disposed) {
            reloadQueued = false;
            reloadTimer = setTimeout(runReload, 250);
          }
        });
    };

    const reloadSpotify = () => {
      if (disposed) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(runReload, 300);
    };

    const lfEvents = Spicetify.Platform?.LocalFilesAPI?.getEvents?.();
    if (lfEvents?.addListener) {
      try {
        lfEvents.addListener("update", reloadSpotify);
        cleanups.push(() => lfEvents.removeListener?.("update", reloadSpotify));
      } catch {}
    }

    const plEvents = Spicetify.Platform?.PlaylistAPI?.getEvents?.();
    if (plEvents?.addListener) {
      const onPlUpdate = (ev) => {
        const uri = ev?.data?.uri || ev?.uri || "";
        if (!uri || uri === SPOTIFY_IMPORTED_URI || uri === "spotify:local-files") {
          reloadSpotify();
        }
      };
      try {
        plEvents.addListener("update", onPlUpdate);
        cleanups.push(() => plEvents.removeListener?.("update", onPlUpdate));
      } catch {}
    }

    // Subscribe to Spotify's LibraryUserCustomization upload queue if registered
    let unsubLuc = null;
    const attachLucQueue = () => {
      if (unsubLuc) return true;
      const lucApi = getSpotifyLucApi();
      if (!lucApi?.queue?.subscribe) return false;
      const syncJobs = () => {
        try {
          const active = lucApi.queue.getJobsSnapshot?.() || [];
          const failed = lucApi.queue.getFailedJobsSnapshot?.() || [];
          const merged = [...active];
          const seen = new Set(active.map((j) => j.id));
          for (const fj of failed) {
            if (!seen.has(fj.id)) merged.push(fj);
          }
          setLucJobs(merged);
          reloadSpotify();
        } catch {}
      };
      syncJobs();
      unsubLuc = lucApi.queue.subscribe(syncJobs);
      return true;
    };
    attachLucQueue();

    return () => {
      disposed = true;
      clearTimeout(reloadTimer);
      for (const fn of cleanups) {
        try { fn(); } catch {}
      }
      try { unsubLuc?.(); } catch {}
      if (lucRefreshTimerRef.current) {
        clearInterval(lucRefreshTimerRef.current);
        lucRefreshTimerRef.current = null;
      }
    };
  }, []);

  const lastLibVerRef = React.useRef(getCachedLibraryVersion());
  const lastFocusCheckRef = React.useRef(0);

  const applySpotifyItems = React.useCallback((items) => {
    const res = writeCachedSpotifyItems(items);
    if (res.changed) setSpotifyItems(res.items);
  }, []);

  const refreshLibrary = React.useCallback(async (forceScan = false) => {
    try {
      const libPromise = forceScan
        ? api("/api/library/scan", { method: "POST", body: JSON.stringify({ force: false }) }).then((data) => {
            writeCachedLibrary(data);
            return { notModified: false, library: data };
          })
        : fetchLibrarySnapshot({ scan: false });
      const spPromise = loadSpotifyLocalIndex().catch(() => null);
      const libResult = await libPromise;
      if (libResult && !libResult.notModified && libResult.library) {
        if (typeof libResult.library.library_version === "number") {
          lastLibVerRef.current = libResult.library.library_version;
        }
        setLibrary(libResult.library);
      } else if (libResult?.library && typeof libResult.library.library_version === "number") {
        lastLibVerRef.current = libResult.library.library_version;
      }
      const spItems = await spPromise;
      if (Array.isArray(spItems)) applySpotifyItems(spItems);
    } catch (err) {
      console.warn("[LocalVault] Library load error:", err);
    }
  }, [applySpotifyItems]);

  // Decoupled parallel boot: core companion endpoints render immediately without waiting on Spotify LocalFilesAPI pagination
  const checkConnection = React.useCallback(async () => {
    const spPromise = loadSpotifyLocalIndex().catch(() => null);
    const healthPromise = api("/api/health").catch(() => null);
    const syncPromise = api("/api/spotify-sync").catch(() => null);
    const convPromise = api("/api/convert/jobs").catch(() => ({ jobs: [] }));
    const lyricsJobsPromise = api("/api/lyrics/jobs").catch(() => ({ jobs: [] }));

    try {
      const [cRes, dRes, libResult] = await Promise.all([
        api("/api/config"),
        api("/api/downloads"),
        fetchLibrarySnapshot({ scan: false }),
      ]);
      const nextJobs = dRes.jobs || [];
      prevDoneRef.current = nextJobs.filter((j) => j.status === "completed").length;
      setCloudImportAvailable(getSpotifyCloudImportFlagState() !== false);
      if (libResult?.library && typeof libResult.library.library_version === "number") {
        lastLibVerRef.current = libResult.library.library_version;
      }
      writeCachedConfig(cRes.config);
      setOnline(true);
      setConfig(cRes.config);
      setJobs(nextJobs);
      if (!libResult.notModified && libResult.library) {
        setLibrary(libResult.library);
      }
    } catch {
      setOnline(false);
      return;
    }

    // Apply secondary data as each settles (never blocks library display or falsely marks companion offline)
    healthPromise.then((hRes) => {
      if (hRes?.platform) setHostOs(detectClientOs(hRes.platform));
    });
    syncPromise.then((syncRes) => {
      if (syncRes) setSpotifySync(syncRes);
    });
    convPromise.then((convRes) => {
      const nextConvJobs = convRes?.jobs || [];
      const seenMap = new Map();
      for (const cj of nextConvJobs) seenMap.set(cj.id, Number(cj.completed || 0));
      seenConvertStateRef.current = seenMap;
      setConvertJobs(nextConvJobs);
    });
    lyricsJobsPromise.then((ljRes) => {
      const nextLJobs = ljRes?.jobs || [];
      const seenL = new Map();
      for (const lj of nextLJobs) seenL.set(lj.id, Number(lj.found || 0));
      seenLyricsFoundRef.current = seenL;
      setLyricsJobs(nextLJobs);
    });
    spPromise.then((spItems) => {
      if (Array.isArray(spItems)) applySpotifyItems(spItems);
    });
  }, [applySpotifyItems]);

  React.useEffect(() => {
    checkConnection();
  }, [checkConnection]);

  // Sync automatically when returning to Spotify after background folder watcher indexes new files (zero idle polling)
  React.useEffect(() => {
    if (!online) return;
    const checkForWatcherUpdates = async () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastFocusCheckRef.current < 2500) return;
      lastFocusCheckRef.current = now;
      try {
        const hRes = await api("/api/health");
        if (typeof hRes.library_version === "number" && lastLibVerRef.current !== null && hRes.library_version !== lastLibVerRef.current) {
          refreshLibrary(false);
        }
      } catch {}
      // Passive GitHub Releases update check on focus (backed by 24h companion cache; zero idle polling)
      if (now - lastUpdateCheckRef.current >= 6 * 60 * 60 * 1000) {
        lastUpdateCheckRef.current = now;
        api("/api/update-check")
          .then((uRes) => setUpdateInfo(uRes))
          .catch(() => {});
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible") checkForWatcherUpdates();
    };
    window.addEventListener("focus", checkForWatcherUpdates);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", checkForWatcherUpdates);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [online, refreshLibrary]);

  const [pendingUrl, setPendingUrl] = React.useState(null);
  const handleConsumePendingUrl = React.useCallback(() => setPendingUrl(null), []);
  React.useEffect(() => {
    if (online && window.__LOCAL_VAULT_PENDING_URL__) {
      const pending = window.__LOCAL_VAULT_PENDING_URL__;
      window.__LOCAL_VAULT_PENDING_URL__ = null;
      navigateVault({ tab: "download" }, { replace: true });
      setPendingUrl(pending);
    }
  }, [online, navigateVault]);

  // Zero idle polling: ONLY poll /api/downloads while a download job is actively running
  const hasActiveDownloads = jobs.some((j) =>
    j.status === "queued" || j.status === "downloading" || j.status === "processing" || j.status === "tagging"
  );
  React.useEffect(() => {
    if (!online || !hasActiveDownloads) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled) return;
      try {
        const dRes = await api("/api/downloads");
        if (cancelled) return;
        const nextJobs = dRes.jobs || [];
        const nextDone = nextJobs.filter((j) => j.status === "completed").length;
        setJobs(nextJobs);
        if (nextDone > prevDoneRef.current) {
          prevDoneRef.current = nextDone;
          refreshLibrary(false);
        } else {
          prevDoneRef.current = nextDone;
        }
      } catch {
        if (!cancelled) setOnline(false);
      }
    }, 800);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [online, hasActiveDownloads, refreshLibrary]);


  // Zero idle polling: ONLY poll /api/convert/jobs while a batch conversion job is actively running
  const hasActiveConversions = convertJobs.some((j) => j.status === "queued" || j.status === "converting");
  React.useEffect(() => {
    if (!online || !hasActiveConversions) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled) return;
      try {
        const cRes = await api("/api/convert/jobs");
        if (cancelled) return;
        const nextJobs = cRes.jobs || [];
        let shouldRefresh = false;
        const prevMap = seenConvertStateRef.current;
        for (const cj of nextJobs) {
          const prevDone = prevMap.get(cj.id) || 0;
          const curDone = Number(cj.completed || 0);
          if (curDone > prevDone) {
            shouldRefresh = true;
          }
          prevMap.set(cj.id, curDone);
        }
        setConvertJobs(nextJobs);
        if (shouldRefresh) {
          refreshLibrary(false);
        }
      } catch {}
    }, 650);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [online, hasActiveConversions, refreshLibrary]);

  // Zero idle polling: ONLY poll /api/lyrics/jobs while a bulk lyrics pre-fetch job is actively running
  const hasActiveLyricsJobs = lyricsJobs.some((j) => j.status === "queued" || j.status === "running");
  React.useEffect(() => {
    if (!online || !hasActiveLyricsJobs) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled) return;
      try {
        const lRes = await api("/api/lyrics/jobs");
        if (cancelled) return;
        const nextJobs = lRes.jobs || [];
        let foundDelta = false;
        const prevMap = seenLyricsFoundRef.current;
        for (const lj of nextJobs) {
          const prevFound = prevMap.get(lj.id) || 0;
          const curFound = Number(lj.found || 0);
          if (curFound > prevFound) foundDelta = true;
          prevMap.set(lj.id, curFound);
        }
        setLyricsJobs(nextJobs);
        if (foundDelta) {
          setLyricsRevision((r) => r + 1);
        }
      } catch {}
    }, 850);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [online, hasActiveLyricsJobs]);

  async function handlePlayTrack(track, contextTracks = [], opts = {}) {
    // Toggle Play/Pause immediately if this exact track is already open in the Local Preview player
    if (!opts.forceStart && previewTrack && previewTrack.id === track.id && previewAudioRef.current) {
      if (previewAudioRef.current.paused) {
        previewAudioRef.current.play?.().catch?.(() => {});
      } else {
        previewAudioRef.current.pause();
      }
      return;
    }
    let activeIndex = spotifyIndex;
    let spItem = resolvedByTrackId.get(track.id) || resolveSpotifyItem(track, activeIndex);
    // If Spotify hadn't finished indexing Local Files when Local Vault first mounted, refresh once on demand
    if (!spItem) {
      try {
        const fresh = await loadSpotifyLocalIndex();
        if (fresh.length) {
          setSpotifyItems(fresh);
          activeIndex = buildSpotifyIndex(fresh);
          spItem = resolveSpotifyItem(track, activeIndex);
        }
      } catch {}
    }
    if (spItem) {
      // Toggle Play/Pause if this exact track is already active in Spotify (unless starting a collection)
      const live = getCurrentSpotifyPlayback();
      if (
        !opts.forceStart &&
        live.uri &&
        (live.uri === spItem.uri ||
          live.uri === spItem.altSynced?.uri ||
          live.uri === spItem.importedItem?.uri ||
          live.uri === spItem.importedItem?.episodeUri)
      ) {
        try {
          Spicetify.Player.togglePlay();
          return;
        } catch {}
      }
      try {
        const playOpts = activeIndex === spotifyIndex ? { ...opts, resolvedMap: resolvedByTrackId } : opts;
        await playInSpotifyContext(spItem, activeIndex, contextTracks, playOpts);
        setPreviewTrack(null);
        return;
      } catch (err) {
        console.warn("[LocalVault] Spotify native play failed:", err);
        notify("Spotify couldn't play this local track directly — playing local preview", true);
      }
    } else {
      reportPlaybackDiag({
        strategy: "unmatched",
        ok: false,
        title: track.title,
        ext: track.ext,
        spotifyIndexCount: activeIndex.items.length,
      });
      notify(
        activeIndex.items.length === 0
          ? "Enable Local Files in Spotify Settings for native playback — playing local preview"
          : "Not indexed in Spotify Local Files yet — playing local preview"
      );
    }
    previewContextRef.current = contextTracks?.length ? contextTracks : [track];
    setPreviewTrack(track);
  }

  function isCollectionPlaying(tracksList, collectionKey = null) {
    if (!nowPlaying.uri || !tracksList?.length) return false;
    if (collectionKey && window.__LV_ACTIVE_QUEUE__?.key !== collectionKey) return false;
    const playingTrack = trackBySpotifyUri.get(nowPlaying.uri);
    if (playingTrack) {
      for (let i = 0; i < tracksList.length; i++) {
        if (tracksList[i].id === playingTrack.id) return true;
      }
      return false;
    }
    return tracksList.some((t) => {
      const sp = resolvedByTrackId.get(t.id);
      return (
        sp &&
        (nowPlaying.uri === sp.uri ||
          (sp.altSynced && nowPlaying.uri === sp.altSynced.uri) ||
          (sp.importedItem &&
            (nowPlaying.uri === sp.importedItem.uri || nowPlaying.uri === sp.importedItem.episodeUri)))
      );
    });
  }

  async function handlePlayCollection(tracksList, { disableShuffle = false, collectionKey = null } = {}) {
    if (!tracksList?.length) return;
    // Only toggle Play/Pause if THIS exact album/artist queue is already active in Spotify
    if (isCollectionPlaying(tracksList, collectionKey)) {
      try {
        Spicetify.Player.togglePlay();
        return;
      } catch {}
    }
    // Pick the first Spotify-indexed track in this album/artist (skipping unindexed lossless files if needed)
    let firstPlayable = tracksList.find((t) => resolvedByTrackId.has(t.id));
    if (!firstPlayable) {
      try {
        const fresh = await loadSpotifyLocalIndex();
        if (fresh.length) {
          setSpotifyItems(fresh);
          const idx = buildSpotifyIndex(fresh);
          firstPlayable = tracksList.find((t) => resolveSpotifyItem(t, idx));
        }
      } catch {}
    }
    await handlePlayTrack(firstPlayable || tracksList[0], tracksList, {
      strictContext: tracksList.length >= 2,
      disableShuffle,
      forceStart: true,
      collectionKey,
    });
  }

  async function handleQueueTracks(tracksList) {
    const uris = (tracksList || [])
      .map((t) => (resolvedByTrackId.get(t.id) || resolveSpotifyItem(t, spotifyIndex))?.uri)
      .filter(Boolean);
    if (!uris.length) return notify("Not indexed in Spotify Local Files yet", true);
    try {
      await Spicetify.addToQueue(uris.map((uri) => ({ uri })));
      notify(`Added ${plural(uris.length, "track")} to queue`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleConvertToSpotify(track, targetFormat = "m4a") {
    try {
      const fmtLabel = targetFormat.toUpperCase();
      notify(`Converting "${track.title}" to ${fmtLabel}…`);
      await api(`/api/tracks/${encodeURIComponent(track.id)}/convert`, {
        method: "POST",
        body: JSON.stringify({ format: targetFormat, keep_original: true, use_spotify_ready_dir: true }),
      });
      notify(`Saved Spotify-ready ${fmtLabel} for "${track.title}"`);
      refreshLibrary(false);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleConvertBatch(tracksList, targetFormat = "m4a", label = "") {
    const list = (Array.isArray(tracksList) ? tracksList : []).filter(Boolean);
    const fmt = String(targetFormat || "m4a").toLowerCase();
    const toConvert = list.filter((t) => (t.ext || "").toLowerCase() !== fmt);
    if (!toConvert.length) {
      notify(`All selected tracks are already ${fmt.toUpperCase()}`);
      return;
    }
    try {
      const res = await api("/api/convert/batch", {
        method: "POST",
        body: JSON.stringify({
          track_ids: toConvert.map((t) => t.id),
          format: fmt,
          keep_original: true,
          use_spotify_ready_dir: true,
          label: label || `Convert ${plural(toConvert.length, "track")} to ${fmt.toUpperCase()}`,
        }),
      });
      if (res.job) {
        setConvertJobs((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
      }
      notify(`Started converting ${plural(toConvert.length, "track")} to ${fmt.toUpperCase()}`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handlePrefetchLyrics(tracksList, label = "") {
    const list = (Array.isArray(tracksList) ? tracksList : []).filter(Boolean);
    const ids = list.map((t) => t.id).filter(Boolean);
    if (!ids.length) {
      notify("No tracks available to fetch lyrics for");
      return;
    }
    try {
      const res = await api("/api/lyrics/prefetch", {
        method: "POST",
        body: JSON.stringify({
          track_ids: ids,
          label: label || `Pre-fetch Missing Lyrics (${plural(ids.length, "track")})`,
        }),
      });
      if (res.job) {
        setLyricsJobs((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
      }
      notify(`Started pre-fetching missing lyrics for ${plural(ids.length, "track")}`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function copyFolderPathToClipboard(folderPath) {
    const clean = String(folderPath || "").trim();
    if (!clean) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
      } else {
        const ta = document.createElement("textarea");
        ta.value = clean;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      notify(`Copied path: ${clean} — add it in Spotify Settings → Local Files`);
    } catch {
      notify(`Add this folder in Spotify Settings → Local Files: ${clean}`);
    }
  }

  function handleDeleteTracks(tracksList) {
    const list = Array.isArray(tracksList) ? tracksList : [tracksList];
    if (!list.length) return;
    const trashNoun = osLabels.trashNoun;
    const msg =
      list.length === 1
        ? `Move "${list[0].title}" to ${trashNoun}?`
        : `Move ${plural(list.length, "track")} to ${trashNoun}?`;
    setConfirmState({
      title: `Move to ${trashNoun}`,
      message: msg,
      confirmLabel: `Move to ${trashNoun}`,
      danger: true,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          for (const t of list) {
            await api(`/api/tracks/${encodeURIComponent(t.id)}`, { method: "DELETE" });
          }
          notify(`Moved ${plural(list.length, "track")} to ${trashNoun}`);
          const delSet = new Set(list.map((t) => t.id));
          setSelectedTrackIds((ids) => ids.filter((id) => !delSet.has(id)));
          refreshLibrary(false);
        } catch (err) {
          notify(err.message, true);
        }
      },
    });
  }

  async function handleTrashRedundantDuplicates() {
    const groups = library.duplicates?.groups || [];
    const toTrash = [];
    for (const g of groups) {
      for (const tid of g.track_ids) {
        if (tid !== g.recommended_keep_id) {
          const tr = tracksById.get(tid);
          if (tr) toTrash.push(tr);
        }
      }
    }
    if (!toTrash.length) return notify("No redundant duplicates to remove");
    await handleDeleteTracks(toTrash);
  }

  async function handleReveal(track) {
    try {
      await api(`/api/tracks/${encodeURIComponent(track.id)}/reveal`, { method: "POST" });
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleMarkAsSingle(tracksList) {
    const list = Array.isArray(tracksList) ? tracksList : [tracksList];
    if (!list.length) return;
    try {
      if (list.length === 1) {
        await api(`/api/tracks/${encodeURIComponent(list[0].id)}`, {
          method: "PATCH",
          body: JSON.stringify({ tags: { album: "Single" } }),
        });
        notify(`Marked "${list[0].title}" as a Single`);
      } else {
        await api("/api/tracks/batch-edit", {
          method: "POST",
          body: JSON.stringify({
            track_ids: list.map((t) => t.id),
            tags: { album: "Single" },
          }),
        });
        notify(`Marked ${plural(list.length, "track")} as Singles`);
      }
      refreshLibrary(false);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleMergeAlbumSuggestion(sug) {
    try {
      const res = await api("/api/albums/merge", {
        method: "POST",
        body: JSON.stringify({
          track_ids: sug.track_ids,
          target_album: sug.target_album_name,
          target_artist: sug.target_artist,
        }),
      });
      notify(`Merged "${sug.source_album_name}" into "${sug.target_album_name}" (${plural(res.updated_count || 0, "track")})`);
      refreshLibrary(false);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleManualScan() {
    setScanning(true);
    try {
      await refreshLibrary(true);
      notify("Library rescanned");
    } finally {
      setScanning(false);
    }
  }

  function navigateToArtist(artistName, fallbackNotify = false, { replace = false } = {}) {
    const raw = (artistName || "").trim();
    if (!raw) return false;
    const low = raw.toLowerCase();
    const nk = normKey(raw);
    const artists = library.artists || [];
    const match =
      artists.find((a) => a.name.toLowerCase() === low) ||
      artists.find((a) => normKey(a.name) === nk) ||
      artists.find((a) => (a.raw_variants || []).some((rv) => rv.toLowerCase() === low || normKey(rv) === nk)) ||
      (nk.length >= 3 && artists.find((a) => normKey(a.name).startsWith(nk) || nk.startsWith(normKey(a.name))));
    if (match) {
      navigateVault({ tab: "artists", selectedArtistId: match.id }, { replace });
      return true;
    }
    if (fallbackNotify) {
      navigateVault({ tab: "tracks", trackFilter: "all" }, { replace });
      setSearch(raw);
      notify(`Showing SpotiVault tracks matching "${raw}"`);
    }
    return false;
  }

  function navigateToAlbum(albumName, artistName, fallbackNotify = false, { replace = false } = {}) {
    const raw = (albumName || "").trim();
    if (!raw) return false;
    const low = raw.toLowerCase();
    const nk = normKey(raw);
    const albums = library.albums || [];
    const match =
      albums.find(
        (a) =>
          (a.name.toLowerCase() === low || normKey(a.name) === nk) &&
          (!artistName || a.artist.toLowerCase() === artistName.toLowerCase())
      ) || albums.find((a) => a.name.toLowerCase() === low || normKey(a.name) === nk);
    if (match) {
      navigateVault({ tab: "albums", selectedAlbumId: match.id }, { replace });
      return true;
    }
    if (fallbackNotify) {
      navigateVault({ tab: "tracks", trackFilter: "all" }, { replace });
      setSearch(raw);
    }
    return false;
  }

  // Handle deep-link navigation from anywhere in Spotify (e.g. clicking a local artist in Now Playing or a playlist!)
  const navHandlersRef = React.useRef(null);
  navHandlersRef.current = {
    applyNav: (req, opts = {}) => {
      if (!req || !req.name) return false;
      if (req.type === "artist") return navigateToArtist(req.name, true, opts);
      if (req.type === "album") return navigateToAlbum(req.name, req.artist || "", true, opts);
      return false;
    },
  };

  React.useEffect(() => {
    if (window.__LOCAL_VAULT_PENDING_NAV__ && (library.artists?.length || library.tracks?.length)) {
      const pending = window.__LOCAL_VAULT_PENDING_NAV__;
      window.__LOCAL_VAULT_PENDING_NAV__ = null;
      navHandlersRef.current.applyNav(pending, { replace: true });
    }
  }, [library.artists, library.tracks]);

  React.useEffect(() => {
    const onNav = (e) => {
      const req = e?.detail || window.__LOCAL_VAULT_PENDING_NAV__;
      if (!req) return;
      window.__LOCAL_VAULT_PENDING_NAV__ = null;
      navHandlersRef.current?.applyNav(req);
    };
    window.addEventListener("lv:navigate", onNav);
    return () => window.removeEventListener("lv:navigate", onNav);
  }, []);

  function watchPostImportUpdates() {
    // Poll live LUC upload queue & Imported list only while modal is open or uploads are active
    let ticks = 0;
    let idleAfterClose = 0;
    if (lucRefreshTimerRef.current) clearInterval(lucRefreshTimerRef.current);
    lucRefreshTimerRef.current = setInterval(() => {
      ticks++;
      let activeCount = 0;
      const lucApi = getSpotifyLucApi();
      if (lucApi?.queue?.getJobsSnapshot) {
        try {
          const active = lucApi.queue.getJobsSnapshot() || [];
          const failed = lucApi.queue.getFailedJobsSnapshot?.() || [];
          activeCount = active.length;
          const seen = new Set(active.map((j) => j.id));
          const merged = [...active, ...failed.filter((fj) => !seen.has(fj.id))];
          setLucJobs(merged);
        } catch {}
      }
      loadSpotifyLocalIndex().then(setSpotifyItems).catch(() => {});

      const store = getSpotifyReduxStore();
      const st = store?.getState?.();
      const modalOpen = Boolean(st?.ui?.libraryUserCustomizationModal?.isOpen || st?.libraryUserCustomizationModal?.isOpen);
      if (!modalOpen && activeCount === 0 && ticks >= 2) {
        idleAfterClose++;
      } else {
        idleAfterClose = 0;
      }
      if (idleAfterClose >= 2 || ticks >= 20) {
        clearInterval(lucRefreshTimerRef.current);
        lucRefreshTimerRef.current = null;
      }
    }, 2500);
  }

  async function handleUploadToSpotify(tracksList = []) {
    const list = Array.isArray(tracksList) ? tracksList.filter(Boolean) : [tracksList].filter(Boolean);
    const lucApi = getSpotifyLucApi();

    // Detect early when Spotify's Import to Library beta isn't rolled out to this account/region
    const flagState = getSpotifyCloudImportFlagState();
    if (flagState === false) {
      reportPlaybackDiag({ strategy: "luc-flag", ok: false, reason: "flag-disabled" });
      return notify(CLOUD_IMPORT_UNAVAILABLE_MSG, true);
    }

    if (!list.length) {
      if (openSpotifyImportModal([])) {
        watchPostImportUpdates();
        return;
      }
      return notify(CLOUD_IMPORT_UNAVAILABLE_MSG, true);
    }

    // Refresh Spotify index once on demand if any track lacks a local URI
    let activeIndex = spotifyIndex;
    if (list.some((t) => !(resolvedByTrackId.get(t.id) || resolveSpotifyItem(t, activeIndex)))) {
      try {
        const fresh = await loadSpotifyLocalIndex();
        if (fresh.length) {
          setSpotifyItems(fresh);
          activeIndex = buildSpotifyIndex(fresh);
        }
      } catch {}
    }

    const pending = list.filter((t) => !resolveSpotifyItem(t, activeIndex)?.isImported);
    if (!pending.length) {
      return notify(list.length === 1 ? `"${list[0].title}" is already imported to Spotify` : "Selected tracks are already imported to Spotify");
    }

    const localUris = [];
    const unindexed = [];
    for (const t of pending) {
      const sp = resolveSpotifyItem(t, activeIndex);
      const lUri =
        (sp?.uri?.startsWith("spotify:local:") ? sp.uri : "") ||
        (sp?.localFileUri?.startsWith("spotify:local:") ? sp.localFileUri : "");
      if (lUri) localUris.push(lUri);
      else unindexed.push(t);
    }

    // Path 1: Open Spotify's official Import modal pre-loaded with exact track(s) (handles quota, disclosure, native upload)
    if (localUris.length > 0 && openSpotifyImportModal(localUris)) {
      if (localUris.length > 10) {
        notify(`Opened Spotify Import for the first 10 of ${localUris.length} tracks (Spotify batch limit)`);
      }
      watchPostImportUpdates();
      return;
    }

    // Path 2: Direct upload via Spotify's LibraryUserCustomizationAPI for tracks not yet in LocalFilesAPI
    const uploadable = unindexed.filter((t) => t.spotify_compatible || t.ext === "wav");
    if (lucApi?.queue?.submit && uploadable.length > 0) {
      if (typeof lucApi.getLibraryUserCustomizationQuota === "function") {
        try {
          const quota = await lucApi.getLibraryUserCustomizationQuota();
          if (!quota) {
            reportPlaybackDiag({ strategy: "luc-quota", ok: false, reason: "null-quota" });
            return notify(CLOUD_IMPORT_UNAVAILABLE_MSG, true);
          }
          const firstDurMs = Math.round((Number(uploadable[0].duration) || 0) * 1000);
          if (firstDurMs > 0 && typeof quota.remainingDurationMs === "number" && quota.remainingDurationMs < firstDurMs) {
            return notify("Spotify Import to Library duration quota is full — remove an older imported track first.", true);
          }
        } catch (quotaErr) {
          const status = quotaErr?.status || quotaErr?.code || "";
          reportPlaybackDiag({ strategy: "luc-quota", ok: false, status, message: String(quotaErr?.message || quotaErr) });
          if (status === 403 || status === 404) {
            return notify(CLOUD_IMPORT_UNAVAILABLE_MSG, true);
          }
        }
      }
      let started = 0;
      for (const t of uploadable.slice(0, 10)) {
        try {
          await uploadTrackDirectlyToSpotify(lucApi, t);
          started++;
        } catch (err) {
          notify(`Could not upload "${t.title}": ${err.message}`, true);
        }
      }
      if (started > 0) {
        notify(started === 1 ? `Uploading "${uploadable[0].title}" to Spotify…` : `Uploading ${plural(started, "track")} to Spotify…`);
        watchPostImportUpdates();
      }
      return;
    }

    // Path 3: Warn if non-Spotify lossless format needs conversion, or open Spotify's Import dialog directly
    if (unindexed.length > 0 && uploadable.length === 0) {
      return notify("Convert FLAC/lossless tracks to M4A first before uploading to Spotify", true);
    }
    if (openSpotifyImportModal([])) {
      notify("Opened Spotify Import — select the audio file(s) to upload");
      watchPostImportUpdates();
      return;
    }
    notify(CLOUD_IMPORT_UNAVAILABLE_MSG, true);
  }

  function getDefaultSortDir(field) {
    return field === "recent" || field === "bitrate" || field === "duration" || field === "spotify" ? "desc" : "asc";
  }

  function handleColumnSort(field) {
    const defDir = getDefaultSortDir(field);
    if (sortBy === field) {
      if (field === "recent") {
        setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      } else if (sortDir === defDir) {
        // 2nd click: reverse direction
        setSortDir(defDir === "asc" ? "desc" : "asc");
      } else {
        // 3rd click: clear sort back to default (Recently Added), matching Spotify
        setSortBy("recent");
        setSortDir("desc");
      }
    } else {
      setSortBy(field);
      setSortDir(defDir);
    }
  }

  function toggleTrackFilter(nextFilter) {
    const next = trackFilter === nextFilter ? "all" : nextFilter;
    navigateVault({ tab: "tracks", trackFilter: next }, { replace: true });
  }

  function toggleSelectTrack(id, shiftKey = false, visibleList = []) {
    setSelectedTrackIds((prev) => {
      if (shiftKey && lastClickedId && visibleList.length) {
        const i1 = visibleList.findIndex((t) => t.id === lastClickedId);
        const i2 = visibleList.findIndex((t) => t.id === id);
        if (i1 !== -1 && i2 !== -1) {
          const [lo, hi] = i1 < i2 ? [i1, i2] : [i2, i1];
          const range = visibleList.slice(lo, hi + 1).map((t) => t.id);
          return Array.from(new Set([...prev, ...range]));
        }
      }
      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    });
    setLastClickedId(id);
  }

  const deferredSearch = typeof React.useDeferredValue === "function" ? React.useDeferredValue(search) : search;
  const queryLower = deferredSearch.trim().toLowerCase();

  const spotifyIndex = React.useMemo(() => buildSpotifyIndex(spotifyItems), [spotifyItems]);
  const { resolvedByTrackId, trackBySpotifyUri } = React.useMemo(() => {
    const byTrackId = new Map();
    const byUri = new Map();
    if (!spotifyIndex.items.length) return { resolvedByTrackId: byTrackId, trackBySpotifyUri: byUri };
    for (const t of library.tracks || []) {
      const sp = resolveSpotifyItem(t, spotifyIndex);
      if (!sp) continue;
      byTrackId.set(t.id, sp);
      if (sp.uri && !byUri.has(sp.uri)) byUri.set(sp.uri, t);
      if (sp.altSynced?.uri && !byUri.has(sp.altSynced.uri)) byUri.set(sp.altSynced.uri, t);
      if (sp.importedItem?.uri && !byUri.has(sp.importedItem.uri)) byUri.set(sp.importedItem.uri, t);
      if (sp.importedItem?.episodeUri && !byUri.has(sp.importedItem.episodeUri)) byUri.set(sp.importedItem.episodeUri, t);
    }
    return { resolvedByTrackId: byTrackId, trackBySpotifyUri: byUri };
  }, [library.tracks, spotifyIndex]);

  const importedCounts = React.useMemo(() => {
    let imported = 0;
    const total = (library.tracks || []).length;
    for (const t of library.tracks || []) {
      if (resolvedByTrackId.get(t.id)?.isImported) imported++;
    }
    return { imported, notImported: Math.max(0, total - imported) };
  }, [library.tracks, resolvedByTrackId]);

  const uploadJobByTrackId = React.useMemo(() => {
    const m = new Map();
    if (!lucJobs.length) return m;
    const byUri = new Map();
    const byTitle = new Map();
    for (const j of lucJobs) {
      if (j?.localFileUri) byUri.set(j.localFileUri, j);
      const nt = normKey(j?.displayTitle || "");
      if (nt) byTitle.set(nt, j);
    }
    for (const t of library.tracks || []) {
      const sp = resolvedByTrackId.get(t.id);
      const hit =
        (sp?.uri && byUri.get(sp.uri)) ||
        (sp?.localFileUri && byUri.get(sp.localFileUri)) ||
        byTitle.get(getTrackSearchMeta(t).normTitle) ||
        null;
      if (hit) m.set(t.id, hit);
    }
    return m;
  }, [lucJobs, library.tracks, resolvedByTrackId]);

  const selectedIdSet = React.useMemo(() => new Set(selectedTrackIds), [selectedTrackIds]);
  const contextMenuTrackIdSet = React.useMemo(
    () => new Set((contextMenu?.tracks || []).map((x) => x.id)),
    [contextMenu]
  );

  const tracksById = React.useMemo(() => {
    const m = new Map();
    for (const t of library.tracks || []) m.set(t.id, t);
    return m;
  }, [library.tracks]);

  const missingSpotifyDirKeys = React.useMemo(() => {
    const s = new Set();
    for (const d of spotifySync?.missing_in_spotify || []) {
      const k = normalizePathKey(d);
      if (k) s.add(k);
    }
    return s;
  }, [spotifySync]);

  const missingFolderCache = React.useMemo(() => {
    const m = new Map();
    if (!spotifySync?.prefs_found || missingSpotifyDirKeys.size === 0) return m;
    for (const f of library.folders || []) {
      const fk = normalizePathKey(f.path);
      if (!fk) continue;
      let missing = false;
      for (const mk of missingSpotifyDirKeys) {
        if (fk === mk || fk.startsWith(`${mk}/`)) {
          missing = true;
          break;
        }
      }
      m.set(f.path, missing);
    }
    return m;
  }, [library.folders, spotifySync, missingSpotifyDirKeys]);

  function isFolderMissingInSpotify(folderPath) {
    if (!spotifySync?.prefs_found || missingSpotifyDirKeys.size === 0) return false;
    if (missingFolderCache.has(folderPath)) return missingFolderCache.get(folderPath);
    const fk = normalizePathKey(folderPath);
    if (!fk) return false;
    let missing = false;
    for (const mk of missingSpotifyDirKeys) {
      if (fk === mk || fk.startsWith(`${mk}/`)) {
        missing = true;
        break;
      }
    }
    missingFolderCache.set(folderPath, missing);
    return missing;
  }

  const cardActionsRef = React.useRef(null);
  cardActionsRef.current = {
    openAlbum: (albId) => navigateVault({ tab: "albums", selectedAlbumId: albId }),
    playAlbum: (alb) => {
      const albTracks = (alb.track_ids || []).map((id) => tracksById.get(id)).filter(Boolean);
      handlePlayCollection(albTracks, { disableShuffle: true, collectionKey: `album:${alb.id}` });
    },
    openArtist: (artId) => navigateVault({ tab: "artists", selectedArtistId: artId }),
    playArtist: (art) => {
      const artTracks = (art.track_ids || []).map((id) => tracksById.get(id)).filter(Boolean);
      handlePlayCollection(artTracks, { collectionKey: `artist:${art.id}` });
    },
  };

  const rowActionsRef = React.useRef(null);
  rowActionsRef.current = {
    play: handlePlayTrack,
    toggleSelect: toggleSelectTrack,
    goArtist: navigateToArtist,
    goAlbum: navigateToAlbum,
    uploadSpotify: handleUploadToSpotify,
    convertTrack: handleConvertToSpotify,
    copyFolderPath: copyFolderPathToClipboard,
    openMenu: (t, isSelected, x, y, ctxTracks) => {
      const useMulti = isSelected && selectedTrackIds.length > 1;
      const menuTracks = useMulti
        ? selectedTrackIds.map((id) => tracksById.get(id)).filter(Boolean)
        : [t];
      setContextMenu({ tracks: menuTracks, x, y, contextTracks: ctxTracks });
    },
  };

  const needsSpotifyForTracks = trackFilter === "imported" || trackFilter === "not_imported" || sortBy === "spotify";
  const resolvedDepForTracks = needsSpotifyForTracks ? resolvedByTrackId : null;
  const tracksTabActive = tab === "tracks";
  const albumsTabActive = tab === "albums" && !selectedAlbumId;
  const artistsTabActive = tab === "artists" && !selectedArtistId;

  const filteredTracks = React.useMemo(() => {
    if (!tracksTabActive) return [];
    let list = [...(library.tracks || [])];
    if (trackFilter === "imported") {
      list = list.filter((t) => Boolean(resolvedDepForTracks?.get(t.id)?.isImported));
    } else if (trackFilter === "not_imported") {
      list = list.filter((t) => !resolvedDepForTracks?.get(t.id)?.isImported);
    } else if (trackFilter === "needs_meta") {
      list = list.filter((t) => !t.has_artwork || t.artist === "Unknown Artist" || t.album === "Unknown Album");
    } else if (trackFilter === "duplicates") {
      list = list.filter((t) => t.is_duplicate);
    } else if (trackFilter === "incompatible") {
      list = list.filter((t) => !t.spotify_compatible);
    } else if (trackFilter === "lossless") {
      list = list.filter((t) => t.ext === "flac" || t.ext === "wav" || t.ext === "aiff" || t.ext === "aif");
    } else if (trackFilter.startsWith("folder:")) {
      const targetKey = normalizePathKey(trackFilter.slice(7));
      list = list.filter((t) => getTrackSearchMeta(t).folderKey === targetKey);
    }

    if (queryLower) {
      list = list.filter((t) => getTrackSearchMeta(t).haystack.includes(queryLower));
    }

    const dir = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (trackFilter === "duplicates" && sortBy === "recent") {
        // Group duplicate pairs together cleanly
        const cmp = compareLocaleText(a.title, b.title);
        if (cmp !== 0) return cmp;
        return (b.is_recommended_keep ? 1 : 0) - (a.is_recommended_keep ? 1 : 0);
      }
      if (sortBy === "spotify") {
        const ai = resolvedDepForTracks?.get(a.id)?.isImported ? 1 : 0;
        const bi = resolvedDepForTracks?.get(b.id)?.isImported ? 1 : 0;
        if (ai !== bi) return dir * (ai - bi);
        return (b.added_at || 0) - (a.added_at || 0);
      }
      if (sortBy === "title") return dir * compareLocaleText(a.title, b.title);
      if (sortBy === "artist") return dir * compareLocaleText(a.primary_artist || a.artist, b.primary_artist || b.artist);
      if (sortBy === "album") return dir * compareLocaleText(a.album, b.album);
      if (sortBy === "bitrate") return dir * ((a.bitrate || 0) - (b.bitrate || 0));
      if (sortBy === "duration") return dir * ((a.duration || 0) - (b.duration || 0));
      return dir * ((a.added_at || 0) - (b.added_at || 0));
    });
    return list;
  }, [tracksTabActive, library.tracks, trackFilter, queryLower, sortBy, sortDir, resolvedDepForTracks]);

  const filteredAlbums = React.useMemo(() => {
    if (!albumsTabActive) return [];
    let list = (library.albums || []).filter(
      (a) => a.name && !["unknown album", "singles", "single"].includes(a.name.trim().toLowerCase())
    );
    if (queryLower) {
      list = list.filter(
        (a) => a.name.toLowerCase().includes(queryLower) || a.artist.toLowerCase().includes(queryLower)
      );
    }
    const dir = albumSortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (albumSort === "artist") return dir * compareLocaleText(a.artist, b.artist);
      if (albumSort === "year") return dir * compareLocaleText(a.year, b.year);
      if (albumSort === "recent") return dir * ((a.added_at || 0) - (b.added_at || 0));
      if (albumSort === "tracks") return dir * ((a.track_count || 0) - (b.track_count || 0));
      return dir * compareLocaleText(a.name, b.name);
    });
    return list;
  }, [albumsTabActive, library.albums, queryLower, albumSort, albumSortDir]);

  const filteredSingles = React.useMemo(() => {
    if (!albumsTabActive) return [];
    const idSet = Array.isArray(library.single_track_ids) ? new Set(library.single_track_ids) : null;
    let list = (library.tracks || []).filter((t) =>
      idSet
        ? idSet.has(t.id)
        : ["", "unknown album", "singles", "single"].includes((t.album || "").trim().toLowerCase())
    );
    if (queryLower) {
      list = list.filter((t) => getTrackSearchMeta(t).haystack.includes(queryLower));
    }
    return list;
  }, [albumsTabActive, library.tracks, library.single_track_ids, queryLower]);

  const featuredArtistCount = React.useMemo(
    () => (library.artists || []).filter((a) => a.is_main_artist === false).length,
    [library.artists]
  );

  const filteredArtists = React.useMemo(() => {
    if (!artistsTabActive) return [];
    let list = [...(library.artists || [])];
    if (!showFeaturedArtists) {
      list = list.filter((a) => a.is_main_artist !== false);
    }
    if (queryLower) {
      list = list.filter((a) => a.name.toLowerCase().includes(queryLower));
    }
    const dir = artistSortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (artistSort === "name") return dir * compareLocaleText(a.name, b.name);
      if (artistSort === "albums") return dir * ((a.album_count || 0) - (b.album_count || 0));
      if (artistSort === "recent") return dir * ((a.added_at || 0) - (b.added_at || 0));
      return dir * ((a.track_count || 0) - (b.track_count || 0));
    });
    return list;
  }, [artistsTabActive, library.artists, showFeaturedArtists, queryLower, artistSort, artistSortDir]);

  function handleShufflePlayCollection(tracksList, collectionKey = null) {
    if (!tracksList?.length) return;
    const shuffled = [...tracksList];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    handlePlayCollection(shuffled, { disableShuffle: false, collectionKey: collectionKey ? `${collectionKey}:shuffle` : null });
  }

  function renderEmptyState(kind = "tracks") {
    const hasAnyTracks = (library.tracks || []).length > 0;
    const hasActiveFilter = Boolean(search.trim() || (kind === "tracks" && trackFilter !== "all"));

    if (!hasAnyTracks) {
      return h(
        "div",
        { className: "lv-empty lv-empty-card" },
        h("div", { className: "lv-empty-icon" }, h(Icon, { name: "music", size: 28 })),
        h("div", { className: "lv-empty-title" }, "Your Local Vault is empty"),
        h(
          "div",
          { className: "lv-empty-sub" },
          "Download tracks from YouTube, SoundCloud, Qobuz, Tidal, or Apple Music, or point Local Vault at a local music folder."
        ),
        h(
          "div",
          { className: "lv-empty-actions" },
          h(
            "button",
            {
              type: "button",
              className: "lv-btn lv-btn-primary",
              disabled: !online,
              onClick: () => navigateVault({ tab: "download" }),
            },
            h(Icon, { name: "plus", size: 14 }),
            "Add Music"
          ),
          h(
            "button",
            {
              type: "button",
              className: "lv-btn",
              disabled: !online,
              onClick: () => setShowSettings(true),
            },
            h(Icon, { name: "folder", size: 14 }),
            "Watch Folder"
          )
        )
      );
    }

    return h(
      "div",
      { className: "lv-empty lv-empty-card" },
      h("div", { className: "lv-empty-icon" }, h(Icon, { name: "search", size: 24 })),
      h(
        "div",
        { className: "lv-empty-title" },
        hasActiveFilter ? "No matching music found" : `No ${kind} in this view`
      ),
      h(
        "div",
        { className: "lv-empty-sub" },
        hasActiveFilter
          ? `Nothing matches${search.trim() ? ` "${search.trim()}"` : ""}${kind === "tracks" && trackFilter !== "all" ? ` with the active filter` : ""}.`
          : "Try adding more music or adjusting your view."
      ),
      hasActiveFilter &&
        h(
          "div",
          { className: "lv-empty-actions" },
          h(
            "button",
            {
              type: "button",
              className: "lv-btn lv-btn-soft",
              onClick: () => {
                setSearch("");
                setSearchOpen(false);
                if (kind === "tracks" && trackFilter !== "all") {
                  navigateVault({ tab: "tracks", trackFilter: "all" }, { replace: true });
                }
              },
            },
            h(Icon, { name: "close", size: 13 }),
            "Clear Filters"
          )
        )
    );
  }

  // Reset album reorder mode automatically if user navigates away from that album
  React.useEffect(() => {
    if (reorderAlbumId && (tab !== "albums" || selectedAlbumId !== reorderAlbumId)) {
      setReorderAlbumId(null);
      setReorderTrackIds([]);
    }
  }, [tab, selectedAlbumId, reorderAlbumId]);

  async function handleSaveAlbumOrder(album, orderedIds) {
    if (!orderedIds?.length) return;
    setSavingOrder(true);
    try {
      // Number tracks 1..K within each disc and preserve each track's existing disc_number (only writing disc if set)
      const discCounters = new Map();
      const items = orderedIds.map((id) => {
        const tr = tracksById.get(id);
        const hasDisc = Number(tr?.disc_number) > 0;
        const discKey = hasDisc ? Number(tr.disc_number) : 0;
        const nextNum = (discCounters.get(discKey) || 0) + 1;
        discCounters.set(discKey, nextNum);
        const entry = { id, track_number: nextNum };
        if (hasDisc) entry.disc_number = Number(tr.disc_number);
        return entry;
      });
      await api("/api/tracks/reorder", {
        method: "POST",
        body: JSON.stringify({ items }),
      });
      notify(`Saved track order for "${album.name}"`);
      setReorderAlbumId(null);
      setReorderTrackIds([]);
      refreshLibrary(false);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSavingOrder(false);
    }
  }

  // Global keyboard shortcuts (/, Ctrl/Cmd+F, Ctrl/Cmd+V URL, Ctrl/Cmd+A, Delete, Space)
  const shortcutRef = React.useRef(null);
  shortcutRef.current = {
    tab,
    hasModal: Boolean(
      showSettings ||
        editingTracks ||
        aiModalState ||
        mergeModalState ||
        artistPhotoModal ||
        qrTransferModal ||
        lyricsModalTrack ||
        inspectorTrack ||
        showDupResolver ||
        confirmState
    ),
    filteredTracks,
    selectedTrackIds,
    tracksById,
    previewTrack,
    previewAudioRef,
    nowPlaying,
    openSearch: () => {
      setSearchOpen(true);
      setTimeout(() => searchInputRef.current?.focus(), 0);
    },
    selectAllVisible: () => {
      setSelectMode(true);
      setSelectedTrackIds(filteredTracks.map((t) => t.id));
    },
    deleteSelected: () => {
      const objs = selectedTrackIds.map((id) => tracksById.get(id)).filter(Boolean);
      if (objs.length) handleDeleteTracks(objs);
    },
    inspectUrl: (u) => {
      navigateVault({ tab: "download" });
      setPendingUrl(u);
    },
    playSelected: (t) => handlePlayTrack(t, filteredTracks),
  };

  React.useEffect(() => {
    const isEditableTarget = (el) => {
      if (!el) return false;
      const tag = (el.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      return Boolean(el.isContentEditable || el.closest?.('[contenteditable="true"]'));
    };

    const isInteractiveTarget = (el) => {
      if (!el) return false;
      const tag = (el.tagName || "").toUpperCase();
      if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY") return true;
      return Boolean(el.closest?.("button, a, [role='button'], [role='menuitem'], [role='tab']"));
    };

    const onKeyDown = (e) => {
      const s = shortcutRef.current;
      if (!s || s.hasModal || isEditableTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;

      // "/" or Ctrl/Cmd+F -> open library search
      if ((e.key === "/" && !mod && !e.altKey) || (mod && e.key.toLowerCase() === "f")) {
        if (s.tab !== "download" && s.tab !== "folders") {
          e.preventDefault();
          e.stopImmediatePropagation();
          s.openSearch();
        }
        return;
      }

      // Ctrl/Cmd+A -> select all visible tracks on Tracks tab
      if (mod && e.key.toLowerCase() === "a" && s.tab === "tracks" && s.filteredTracks.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        s.selectAllVisible();
        return;
      }

      // Delete -> move selected tracks to Trash/Recycle Bin (only on Tracks tab so hidden selections aren't trashed)
      if (e.key === "Delete" && !mod && s.tab === "tracks" && s.selectedTrackIds.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        s.deleteSelected();
        return;
      }

      // Space -> toggle Local Preview player (capture phase + stopImmediatePropagation prevents double-toggle with Spotify)
      if (e.code === "Space" && !mod && !e.altKey && !isInteractiveTarget(e.target)) {
        if (s.previewTrack && s.previewAudioRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (s.previewAudioRef.current.paused) {
            s.previewAudioRef.current.play?.().catch?.(() => {});
          } else {
            s.previewAudioRef.current.pause();
          }
          return;
        }
        if (s.tab === "tracks" && s.selectedTrackIds.length === 1) {
          const tr = s.tracksById.get(s.selectedTrackIds[0]);
          if (tr) {
            e.preventDefault();
            e.stopImmediatePropagation();
            s.playSelected(tr);
          }
        }
      }
    };

    const onPaste = (e) => {
      const s = shortcutRef.current;
      if (!s || s.hasModal || isEditableTarget(e.target)) return;
      const pasted = (e.clipboardData?.getData("text/plain") || "").trim();
      if (pasted && SUPPORTED_MUSIC_URL_RE.test(pasted)) {
        e.preventDefault();
        s.inspectUrl(pasted);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  // Native Spotify-Style Track Table (# Play-on-hover, clickable columns, right-click & ... menus)
  function renderTrackTable(
    tracksList,
    { sortable = true, hideAlbumColumn = false, showDiscDividers = false, reorderable = false, onReorderDrop = null } = {}
  ) {
    if (!tracksList.length) {
      return renderEmptyState("tracks");
    }

    const showCheck = selectMode || selectedTrackIds.length > 0;
    const sortArrow = (field) =>
      sortable && sortBy === field
        ? h(Icon, { name: sortDir === "asc" ? "chevronUp" : "chevronDown", size: 12 })
        : null;
    activeTracksListRef.current = tracksList;
    const TrackRow = getTrackRowComponent();
    const showDupBadge = trackFilter === "duplicates";

    return h(
      "div",
      { className: `lv-track-table ${hideAlbumColumn ? "lv-table-no-album" : ""}` },
      h(
        "div",
        { className: "lv-track-row lv-track-head" },
        h(
          "div",
          { className: "lv-idx-cell" },
          showCheck
            ? h("input", {
                type: "checkbox",
                checked: tracksList.length > 0 && tracksList.every((t) => selectedIdSet.has(t.id)),
                onChange: (e) => {
                  if (e.target.checked) {
                    setSelectedTrackIds(Array.from(new Set([...selectedTrackIds, ...tracksList.map((t) => t.id)])));
                  } else {
                    const rem = new Set(tracksList.map((t) => t.id));
                    setSelectedTrackIds(selectedTrackIds.filter((id) => !rem.has(id)));
                  }
                },
              })
            : "#"
        ),
        sortable
          ? h(
              "button",
              { className: `lv-col-sort ${sortBy === "title" ? "active" : ""}`, onClick: () => handleColumnSort("title") },
              "Title",
              sortArrow("title")
            )
          : h("span", null, "Title"),
        !hideAlbumColumn &&
          (sortable
            ? h(
                "button",
                { className: `lv-col-sort lv-col-album ${sortBy === "album" ? "active" : ""}`, onClick: () => handleColumnSort("album") },
                "Album",
                sortArrow("album")
              )
            : h("span", { className: "lv-col-album" }, "Album")),
        sortable
          ? h(
              "button",
              { className: `lv-col-sort ${sortBy === "spotify" ? "active" : ""}`, onClick: () => handleColumnSort("spotify") },
              "Spotify",
              sortArrow("spotify")
            )
          : h("span", null, "Spotify"),
        sortable
          ? h(
              "button",
              { className: `lv-col-sort ${sortBy === "bitrate" ? "active" : ""}`, onClick: () => handleColumnSort("bitrate") },
              "Quality",
              sortArrow("bitrate")
            )
          : h("span", null, "Quality"),
        sortable
          ? h(
              "button",
              {
                className: `lv-col-sort ${sortBy === "duration" ? "active" : ""}`,
                style: { justifyContent: "flex-end", width: "100%" },
                title: "Duration",
                onClick: () => handleColumnSort("duration"),
              },
              sortArrow("duration"),
              h(Icon, { name: "clock", size: 13 })
            )
          : h("span", { className: "lv-col-dur" }, h(Icon, { name: "clock", size: 13 })),
        h("span", null, "")
      ),
      (() => {
        // Bind reorder drag callbacks on rowActionsRef so TrackRow React.memo props stay stable!
        if (reorderable) {
          rowActionsRef.current.onDragStartRow = (e, id) => {
            setDragTrackId(id);
            try {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);
            } catch {}
          };
          rowActionsRef.current.onDragOverRow = (e, id) => {
            e.preventDefault();
            if (dragOverTrackId !== id) setDragOverTrackId(id);
          };
          rowActionsRef.current.onDropRow = (e, targetId) => {
            e.preventDefault();
            const srcId = dragTrackId || e.dataTransfer?.getData?.("text/plain");
            setDragTrackId(null);
            setDragOverTrackId(null);
            if (srcId && targetId && srcId !== targetId) {
              onReorderDrop?.(srcId, targetId);
            }
          };
          rowActionsRef.current.onDragEndRow = () => {
            setDragTrackId(null);
            setDragOverTrackId(null);
          };
        }

        const distinctDiscs = showDiscDividers
          ? Array.from(new Set(tracksList.map((tr) => Number(tr.disc_number) || 1)))
          : [];
        const useDiscHeaders = distinctDiscs.length > 1;
        const renderOneTrackRow = (t, index, displayIdxOverride = null) => {
          const spItem = resolvedByTrackId.get(t.id) || null;
          const isPreviewCurrent = Boolean(previewTrack && previewTrack.id === t.id);
          const isSpotifyCurrent = Boolean(
            spItem &&
              (nowPlaying.uri === spItem.uri ||
                (spItem.altSynced && nowPlaying.uri === spItem.altSynced.uri) ||
                (spItem.importedItem &&
                  (nowPlaying.uri === spItem.importedItem.uri || nowPlaying.uri === spItem.importedItem.episodeUri)))
          );
          const isCurrent = isSpotifyCurrent || isPreviewCurrent;
          const isPlayingThis = Boolean((isSpotifyCurrent && nowPlaying.isPlaying) || (isPreviewCurrent && previewPlaying));
          return h(TrackRow, {
            key: t.id,
            t,
            index,
            displayIndex: displayIdxOverride,
            spReady: Boolean(spItem),
            isImported: Boolean(spItem?.isImported),
            cloudImportAvailable,
            folderMissingInSpotify: isFolderMissingInSpotify(t.folder),
            hideAlbumColumn,
            reorderable,
            isDragTarget: reorderable && dragOverTrackId === t.id && dragTrackId !== t.id,
            uploadJob: uploadJobByTrackId.get(t.id) || null,
            isCurrent,
            isPlayingThis,
            isSelected: selectedIdSet.has(t.id),
            menuOpen: contextMenuTrackIdSet.has(t.id),
            showCheck,
            showDupBadge,
            selectMode,
            actionsRef: rowActionsRef,
            tracksListRef: activeTracksListRef,
          });
        };

        if (!useDiscHeaders) {
          const shouldVirtualize = !reorderable && tracksList.length > 100;
          return h(VirtualizedTrackBody, {
            tracksList,
            enabled: shouldVirtualize,
            renderRow: (t, index) => renderOneTrackRow(t, index, null),
          });
        }

        let lastDisc = null;
        let discRowIdx = 0;
        const nodes = [];
        tracksList.forEach((t, index) => {
          const curDisc = Number(t.disc_number) || 1;
          if (curDisc !== lastDisc) {
            lastDisc = curDisc;
            discRowIdx = 0;
            nodes.push(
              h(
                "div",
                { key: `disc-hdr-${curDisc}`, className: "lv-disc-divider" },
                h(Icon, { name: "album", size: 13 }),
                `Disc ${curDisc}`
              )
            );
          }
          discRowIdx += 1;
          nodes.push(renderOneTrackRow(t, index, discRowIdx));
        });
        return nodes;
      })()
    );
  }


  function renderAlbumsTab() {
    if (selectedAlbumId) {
      const album = (library.albums || []).find((a) => a.id === selectedAlbumId);
      if (!album) {
        return (library.tracks || []).length === 0
          ? h("div", { className: "lv-empty" }, "Loading album…")
          : h(
              "div",
              { className: "lv-empty" },
              h("div", { style: { marginBottom: 12 } }, "Album not found."),
              h("button", { className: "lv-btn lv-btn-sm", onClick: () => navigateVault({ tab: "albums" }) }, "Back to Albums")
            );
      }
      const baseAlbumTracks = album.track_ids.map((id) => tracksById.get(id)).filter(Boolean);
      const isReorderingThisAlbum = reorderAlbumId === album.id;
      const albumTracks = isReorderingThisAlbum
        ? reorderTrackIds.map((id) => tracksById.get(id)).filter(Boolean)
        : baseAlbumTracks;
      // Only warn/prompt conversion for non-native tracks that Spotify hasn't actually indexed & matched
      const unplayableTracks = albumTracks.filter((tr) => !tr.spotify_compatible && !resolvedByTrackId.get(tr.id));
      const unplayableExts = Array.from(new Set(unplayableTracks.map((tr) => String(tr.ext || "").toUpperCase()).filter(Boolean))).join("/");
      const nonNativeTracks = albumTracks.filter((tr) => !tr.spotify_compatible);
      return h(
        "div",
        null,
        h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", style: { marginBottom: 12 }, onClick: () => navigateVault({ tab: "albums" }) }, h(Icon, { name: "back", size: 14 }), "Albums"),
        h(
          "div",
          { className: "lv-detail-hero" },
          h("div", { className: "lv-detail-cover" }, h(SafeArt, { src: album.artwork_url ? `${API_BASE}${album.artwork_url}` : null, iconSize: 48 })),
          h(
            "div",
            { style: { flex: 1, minWidth: 220 } },
            h("div", { style: { fontSize: 12, fontWeight: 600, color: "var(--lv-subtext)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 } }, "Album"),
            h("h2", { style: { margin: "0 0 8px", fontSize: 32, fontWeight: 700, letterSpacing: "-0.03em" } }, album.name),
            h(
              "div",
              { style: { fontSize: 14, color: "var(--lv-subtext)", marginBottom: 18, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
              h("button", { type: "button", className: "lv-link-btn", style: { fontWeight: 600, color: "var(--lv-text)" }, onClick: () => navigateToArtist(album.artist) }, album.artist),
              album.year ? `· ${album.year}` : null,
              `· ${plural(album.track_count, "track")} · ${formatDuration(album.total_duration)}`,
              album.formats?.length ? `· ${album.formats.join("/")}` : null
            ),
            h(
              "div",
              { style: { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" } },
              h(
                "button",
                {
                  className: "lv-hero-play-btn",
                  title: isCollectionPlaying(albumTracks, `album:${album.id}`) && nowPlaying.isPlaying ? "Pause Album" : "Play Album",
                  onClick: () => handlePlayCollection(albumTracks, { disableShuffle: true, collectionKey: `album:${album.id}` }),
                },
                h(Icon, { name: isCollectionPlaying(albumTracks, `album:${album.id}`) && nowPlaying.isPlaying ? "pause" : "play", size: 20 })
              ),
              albumTracks.length > 1 &&
                h(
                  "button",
                  {
                    type: "button",
                    className: "lv-glass-icon-btn",
                    title: "Shuffle Album",
                    onClick: () => handleShufflePlayCollection(albumTracks, `album:${album.id}`),
                  },
                  h(Icon, { name: "shuffle", size: 15 })
                ),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-glass-icon-btn",
                  title: "Edit Album Tags & Cover",
                  onClick: () => setEditingTracks({ mode: "batch", tracks: albumTracks }),
                },
                h(Icon, { name: "edit", size: 15 })
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-glass-icon-btn",
                  title: "Add Album to Playlist",
                  onClick: (e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setContextMenu({ tracks: albumTracks, x: r.left, y: r.bottom + 6, contextTracks: albumTracks });
                  },
                },
                h(Icon, { name: "playlistAdd", size: 15 })
              ),
              unplayableTracks.length > 0 &&
                h(
                  "button",
                  {
                    type: "button",
                    className: "lv-glass-pill",
                    onClick: () => handleConvertBatch(unplayableTracks, "m4a", `Convert "${album.name}" to M4A`),
                  },
                  h(Icon, { name: "convert", size: 14 }),
                  "Convert Album to M4A"
                ),
              h(OverflowMenu, {
                align: "left",
                triggerTitle: "Album options",
                items: [
                  { key: "queue", label: "Add Album to Queue", icon: "queue", onClick: () => handleQueueTracks(albumTracks) },
                  { key: "playlist", label: "Add to Playlist / More…", icon: "playlistAdd", onClick: (e) => setContextMenu({ tracks: albumTracks, x: e?.clientX || 260, y: e?.clientY || 240, contextTracks: albumTracks }) },
                  { key: "edit", label: "Edit Album Tags & Cover", icon: "edit", onClick: () => setEditingTracks({ mode: "batch", tracks: albumTracks }) },
                  {
                    key: "reorder",
                    label: isReorderingThisAlbum ? "Cancel Reorder" : "Reorder Tracklist",
                    icon: "grip",
                    onClick: () => {
                      if (isReorderingThisAlbum) {
                        setReorderAlbumId(null);
                        setReorderTrackIds([]);
                      } else {
                        setReorderAlbumId(album.id);
                        setReorderTrackIds(baseAlbumTracks.map((t) => t.id));
                      }
                    },
                  },
                  {
                    key: "qr",
                    label: "Send Album to Phone (QR)",
                    icon: "qr",
                    onClick: () => setQrTransferModal({ tracks: albumTracks, label: album.name }),
                  },
                  { key: "ai", label: "AI Clean Album", icon: "sparkles", onClick: () => setAiModalState({ tracks: albumTracks, mode: "selected" }) },
                  {
                    key: "prefetch-lyrics",
                    label: "Pre-fetch Missing Lyrics",
                    icon: "lyrics",
                    onClick: () => handlePrefetchLyrics(albumTracks, `Pre-fetch Lyrics · ${album.name}`),
                  },
                  { type: "sep" },
                  {
                    key: "convert-m4a",
                    label: nonNativeTracks.length > 0 ? `Convert ${nonNativeTracks.length} Non-Spotify to M4A` : "Convert Album to M4A",
                    icon: "convert",
                    onClick: () => handleConvertBatch(nonNativeTracks.length > 0 ? nonNativeTracks : albumTracks, "m4a", `Convert "${album.name}" to M4A`),
                  },
                  {
                    key: "convert-mp3",
                    label: nonNativeTracks.length > 0 ? `Convert ${nonNativeTracks.length} Non-Spotify to MP3` : "Convert Album to MP3",
                    icon: "convert",
                    onClick: () => handleConvertBatch(nonNativeTracks.length > 0 ? nonNativeTracks : albumTracks, "mp3", `Convert "${album.name}" to MP3`),
                  },
                  { type: "sep" },
                  { key: "trash", label: `Move Album to ${osLabels.trashNoun}`, icon: "trash", danger: true, onClick: () => handleDeleteTracks(albumTracks) },
                ],
              })
            )
          )
        ),
        unplayableTracks.length > 0 &&
          h(
            "div",
            { className: "lv-banner lv-convert-banner" },
            h(
              "div",
              { style: { fontSize: 13 } },
              h("strong", null, `${plural(unplayableTracks.length, "track")} (${unplayableExts || "Lossless"}) aren't playable in Spotify yet. `),
              h("span", { style: { color: "var(--lv-subtext)" } }, "Create Spotify-ready copies in your M4A folder while keeping your lossless originals untouched.")
            ),
            h(
              "div",
              { style: { display: "flex", gap: 6, flexShrink: 0 } },
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-primary lv-btn-sm",
                  onClick: () => handleConvertBatch(unplayableTracks, "m4a", `Convert "${album.name}" to M4A`),
                },
                h(Icon, { name: "convert", size: 13 }),
                "Convert to M4A"
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm",
                  onClick: () => handleConvertBatch(unplayableTracks, "mp3", `Convert "${album.name}" to MP3`),
                },
                "MP3"
              )
            )
          ),
        isReorderingThisAlbum &&
          h(
            "div",
            { className: "lv-bulk-bar" },
            h("span", { style: { fontSize: 13, fontWeight: 600 } }, "Drag tracks to reorder — Save Order writes track numbers to disk"),
            h(
              "div",
              { style: { display: "flex", gap: 6 } },
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm lv-btn-ghost",
                  disabled: savingOrder,
                  onClick: () => {
                    setReorderAlbumId(null);
                    setReorderTrackIds([]);
                  },
                },
                "Cancel"
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm lv-btn-primary",
                  disabled: savingOrder,
                  onClick: () => handleSaveAlbumOrder(album, reorderTrackIds),
                },
                savingOrder ? "Saving…" : "Save Order"
              )
            )
          ),
        renderTrackTable(albumTracks, {
          sortable: false,
          hideAlbumColumn: true,
          showDiscDividers: !isReorderingThisAlbum,
          reorderable: isReorderingThisAlbum,
          onReorderDrop: (srcId, targetId) => {
            setReorderTrackIds((prev) => {
              const next = [...prev];
              const fromIdx = next.indexOf(srcId);
              const toIdx = next.indexOf(targetId);
              if (fromIdx === -1 || toIdx === -1) return prev;
              const [moved] = next.splice(fromIdx, 1);
              next.splice(toIdx, 0, moved);
              return next;
            });
          },
        })
      );
    }

    const effectiveAlbumView = albumView === "singles" || (!filteredAlbums.length && filteredSingles.length > 0) ? "singles" : "albums";
    if (!filteredAlbums.length && !filteredSingles.length) {
      return renderEmptyState("albums");
    }

    const albumMergeSuggestions = library.album_merge_suggestions || [];

    return h(
      "div",
      null,
      effectiveAlbumView === "albums" &&
        albumMergeSuggestions.length > 0 &&
        albumMergeSuggestions.slice(0, 2).map((sug) =>
          h(
            "div",
            { key: `${sug.source_album_id}-${sug.target_album_id}`, className: "lv-banner lv-banner-accent" },
            h(
              "div",
              { style: { fontSize: 13 } },
              h("strong", null, "Similar album names detected: "),
              `"${sug.source_album_name}" & "${sug.target_album_name}" (${sug.target_artist})`
            ),
            h(
              "button",
              { className: "lv-btn lv-btn-primary lv-btn-sm", onClick: () => handleMergeAlbumSuggestion(sug) },
              h(Icon, { name: "merge", size: 13 }),
              `Merge into "${sug.target_album_name}"`
            )
          )
        ),
      effectiveAlbumView === "singles"
        ? renderTrackTable(filteredSingles, { sortable: false })
        : !filteredAlbums.length
        ? h("div", { className: "lv-empty" }, "No full albums yet — switch to Singles to view standalone tracks.")
        : (() => {
            const AlbumCard = getAlbumCardComponent();
            return h(VirtualizedCardGrid, {
              items: filteredAlbums,
              enabled: filteredAlbums.length > 120,
              renderCard: (alb) =>
                h(AlbumCard, {
                  key: alb.id,
                  alb,
                  subText: `${alb.artist}${alb.year ? ` · ${alb.year}` : ""}`,
                  metaText: `${plural(alb.track_count, "track")}${alb.formats?.length ? ` · ${alb.formats.slice(0, 2).join("/")}` : ""}`,
                  showLosslessDot: !alb.all_spotify_compatible,
                  actionsRef: cardActionsRef,
                }),
            });
          })()
    );
  }

  function renderArtistsTab() {
    if (selectedArtistId) {
      const artist = (library.artists || []).find((a) => a.id === selectedArtistId);
      if (!artist) {
        return (library.tracks || []).length === 0
          ? h("div", { className: "lv-empty" }, "Loading artist…")
          : h(
              "div",
              { className: "lv-empty" },
              h("div", { style: { marginBottom: 12 } }, "Artist not found."),
              h("button", { className: "lv-btn lv-btn-sm", onClick: () => navigateVault({ tab: "artists" }) }, "Back to Artists")
            );
      }
      const artistTracks = artist.track_ids.map((id) => tracksById.get(id)).filter(Boolean);
      const artistAlbIdSet = new Set(artist.album_ids || []);
      const artistTrackIdSet = new Set(artist.track_ids || []);
      const artistAlbums = (library.albums || []).filter(
        (alb) =>
          artistAlbIdSet.has(alb.id) ||
          alb.artist.toLowerCase() === artist.name.toLowerCase() ||
          (alb.track_ids || []).some((tid) => artistTrackIdSet.has(tid))
      );
      const artistAlbumMergeSuggestions = (library.album_merge_suggestions || []).filter(
        (s) =>
          (s.artist_keys || []).includes(artist.name.toLowerCase()) ||
          (s.target_artist || "").toLowerCase() === artist.name.toLowerCase()
      );
      return h(
        "div",
        null,
        h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", style: { marginBottom: 12 }, onClick: () => navigateVault({ tab: "artists" }) }, h(Icon, { name: "back", size: 14 }), "Artists"),
        h(
          "div",
          { className: "lv-detail-hero" },
          h(
            "div",
            {
              className: "lv-detail-cover round lv-artist-avatar-edit",
              title: "Click to change artist photo",
              onClick: () => artist.name !== "Unknown Artist" && setArtistPhotoModal(artist.name),
            },
            h(SafeArt, {
              src: artist.portrait_url ? `${API_BASE}${artist.portrait_url}` : artist.artwork_url ? `${API_BASE}${artist.artwork_url}` : null,
              fallbackSrc: artist.artwork_url ? `${API_BASE}${artist.artwork_url}` : null,
              iconName: "artist",
              iconSize: 48,
            }),
            artist.name !== "Unknown Artist" && h("span", { className: "lv-avatar-edit-badge" }, "Change Photo")
          ),
          h(
            "div",
            { style: { flex: 1, minWidth: 220 } },
            h("div", { style: { fontSize: 12, fontWeight: 600, color: "var(--lv-subtext)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 } }, "Artist"),
            h("h2", { style: { margin: "0 0 8px", fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em" } }, artist.name),
            h(
              "div",
              { style: { fontSize: 14, color: "var(--lv-subtext)", marginBottom: 18 } },
              `${artistAlbums.length > 0 ? `${plural(artistAlbums.length, "album")} · ` : ""}${plural(artist.track_count, "track")} · ${formatDuration(artist.total_duration)}`
            ),
            h(
              "div",
              { style: { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" } },
              h(
                "button",
                {
                  className: "lv-hero-play-btn",
                  title: isCollectionPlaying(artistTracks, `artist:${artist.id}`) && nowPlaying.isPlaying ? "Pause Artist" : "Play Artist",
                  onClick: () => handlePlayCollection(artistTracks, { collectionKey: `artist:${artist.id}` }),
                },
                h(Icon, { name: isCollectionPlaying(artistTracks, `artist:${artist.id}`) && nowPlaying.isPlaying ? "pause" : "play", size: 20 })
              ),
              artistTracks.length > 1 &&
                h(
                  "button",
                  {
                    type: "button",
                    className: "lv-glass-icon-btn",
                    title: "Shuffle Artist",
                    onClick: () => handleShufflePlayCollection(artistTracks, `artist:${artist.id}`),
                  },
                  h(Icon, { name: "shuffle", size: 15 })
                ),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-glass-icon-btn",
                  title: "Edit All Artist Tracks",
                  onClick: () => setEditingTracks({ mode: "batch", tracks: artistTracks }),
                },
                h(Icon, { name: "edit", size: 15 })
              ),
              h(OverflowMenu, {
                align: "left",
                triggerTitle: "Artist options",
                items: [
                  { key: "queue", label: "Add to Queue", icon: "queue", onClick: () => handleQueueTracks(artistTracks) },
                  { key: "edit", label: "Edit All Tracks", icon: "edit", onClick: () => setEditingTracks({ mode: "batch", tracks: artistTracks }) },
                  { key: "ai", label: "AI Clean Tracks", icon: "sparkles", onClick: () => setAiModalState({ tracks: artistTracks, mode: "selected" }) },
                  {
                    key: "prefetch-lyrics",
                    label: "Pre-fetch Missing Lyrics",
                    icon: "lyrics",
                    onClick: () => handlePrefetchLyrics(artistTracks, `Pre-fetch Lyrics · ${artist.name}`),
                  },
                  artist.name !== "Unknown Artist" && { key: "photo", label: "Change Artist Photo", icon: "image", onClick: () => setArtistPhotoModal(artist.name) },
                  { key: "merge", label: "Merge Into…", icon: "merge", onClick: () => setMergeModalState({ prefillSource: artist.name }) },
                  { type: "sep" },
                  { key: "trash", label: `Move All to ${osLabels.trashNoun}`, icon: "trash", danger: true, onClick: () => handleDeleteTracks(artistTracks) },
                ],
              })
            )
          )
        ),
        artistAlbumMergeSuggestions.length > 0 &&
          artistAlbumMergeSuggestions.map((sug) =>
            h(
              "div",
              { key: `${sug.source_album_id}-${sug.target_album_id}`, className: "lv-banner lv-banner-accent" },
              h(
                "div",
                { style: { fontSize: 13 } },
                h("strong", null, "Split album spelling detected: "),
                `"${sug.source_album_name}" & "${sug.target_album_name}"`
              ),
              h(
                "button",
                { className: "lv-btn lv-btn-primary lv-btn-sm", onClick: () => handleMergeAlbumSuggestion(sug) },
                h(Icon, { name: "merge", size: 13 }),
                `Merge into "${sug.target_album_name}"`
              )
            )
          ),
        artistAlbums.length > 0 &&
          h(
            "div",
            { style: { marginBottom: 28 } },
            h("h3", { className: "lv-section-title" }, "Albums"),
            h(
              "div",
              { className: "lv-card-grid" },
              artistAlbums.map((alb) =>
                h(
                  "div",
                  { key: alb.id, className: "lv-media-card", onClick: () => navigateVault({ tab: "albums", selectedAlbumId: alb.id }) },
                  h(CoverArt, {
                    artworkUrl: alb.artwork_url,
                    onPlay: () => {
                      const albTracks = alb.track_ids.map((id) => tracksById.get(id)).filter(Boolean);
                      handlePlayCollection(albTracks, { disableShuffle: true, collectionKey: `album:${alb.id}` });
                    },
                  }),
                  h("div", { className: "lv-card-title" }, alb.name),
                  h("div", { className: "lv-card-sub" }, `${plural(alb.track_count, "track")}${alb.year ? ` · ${alb.year}` : ""}`),
                  alb.formats?.length > 0 &&
                    h(
                      "div",
                      { className: "lv-card-meta" },
                      !alb.all_spotify_compatible && h("span", { className: "lv-fmt-dot lossless" }),
                      alb.formats.slice(0, 2).join("/")
                    )
                )
              )
            )
          ),
        h("h3", { className: "lv-section-title" }, "Tracks"),
        renderTrackTable(artistTracks, { sortable: false })
      );
    }

    if (!filteredArtists.length) return renderEmptyState("artists");

    const mergeSuggestions = library.artist_merge_suggestions || [];

    return h(
      "div",
      null,
      mergeSuggestions.length > 0 &&
        h(
          "div",
          { className: "lv-banner lv-banner-accent" },
          h(
            "div",
            { style: { fontSize: 13 } },
            h("strong", null, `${plural(mergeSuggestions.length, "artist alias or spelling mismatch")} detected`),
            ` (e.g. ${mergeSuggestions[0].source} → ${mergeSuggestions[0].target})`
          ),
          h("button", { className: "lv-btn lv-btn-primary lv-btn-sm", onClick: () => setMergeModalState({}) }, h(Icon, { name: "merge", size: 13 }), "Review & Merge")
        ),
      (() => {
        const ArtistCard = getArtistCardComponent();
        return h(VirtualizedCardGrid, {
          items: filteredArtists,
          enabled: filteredArtists.length > 120,
          renderCard: (art) =>
            h(ArtistCard, {
              key: art.id,
              art,
              subText:
                art.album_count > 0
                  ? `${plural(art.album_count, "album")} · ${plural(art.track_count, "track")}`
                  : plural(art.track_count, "track"),
              actionsRef: cardActionsRef,
            }),
        });
      })()
    );
  }

  function renderTracksTab() {
    const selectedObjects = selectedTrackIds.map((id) => tracksById.get(id)).filter(Boolean);

    return h(
      "div",
      null,
      selectedObjects.length > 0 &&
        h(
          "div",
          { className: "lv-bulk-bar" },
          h("span", { style: { fontSize: 13, fontWeight: 600 } }, `${plural(selectedObjects.length, "track")} selected`),
          h(
            "div",
            { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
            h(
              "button",
              {
                className: "lv-btn lv-btn-sm",
                onClick: (e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setContextMenu({ tracks: selectedObjects, x: r.left, y: r.bottom + 6, contextTracks: filteredTracks });
                },
              },
              h(Icon, { name: "playlistAdd", size: 13 }),
              "Playlist / Actions…"
            ),
            selectedObjects.some((tr) => !tr.spotify_compatible) &&
              h(
                "button",
                {
                  className: "lv-btn lv-btn-sm",
                  onClick: () => {
                    const nonNative = selectedObjects.filter((tr) => !tr.spotify_compatible);
                    handleConvertBatch(nonNative, "m4a", `Convert ${plural(nonNative.length, "track")} to M4A`);
                  },
                },
                h(Icon, { name: "convert", size: 13 }),
                `Convert ${selectedObjects.filter((tr) => !tr.spotify_compatible).length} to M4A`
              ),
            cloudImportAvailable !== false &&
              selectedObjects.some((tr) => !resolvedByTrackId.get(tr.id)?.isImported) &&
              h(
                "button",
                { className: "lv-btn lv-btn-sm", onClick: () => handleUploadToSpotify(selectedObjects) },
                h(Icon, { name: "cloudUpload", size: 13 }),
                "Upload to Spotify"
              ),
            h("button", { className: "lv-btn lv-btn-sm", onClick: () => setEditingTracks({ mode: "batch", tracks: selectedObjects }) }, h(Icon, { name: "edit", size: 13 }), "Edit Tags"),
            h("button", { className: "lv-btn lv-btn-sm lv-btn-primary", onClick: () => setAiModalState({ tracks: selectedObjects, mode: "selected" }) }, h(Icon, { name: "sparkles", size: 13 }), "AI Clean"),
            h("button", { className: "lv-btn lv-btn-sm lv-btn-danger", onClick: () => handleDeleteTracks(selectedObjects) }, h(Icon, { name: "trash", size: 13 }), osLabels.trashShort),
            h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => { setSelectedTrackIds([]); setSelectMode(false); } }, "Done")
          )
        ),

      renderTrackTable(filteredTracks, { sortable: true })
    );
  }

  function renderFoldersTab() {
    const stats = library.stats || {};
    return h(
      "div",
      null,
      h(
        "div",
        { className: "lv-stats-grid" },
        h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val" }, stats.track_count || 0), h("div", { className: "lv-stat-label" }, "Tracks")),
        h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val" }, stats.album_count || 0), h("div", { className: "lv-stat-label" }, "Albums")),
        h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val" }, stats.artist_count || 0), h("div", { className: "lv-stat-label" }, "Artists")),
        h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val" }, formatSize(stats.total_size)), h("div", { className: "lv-stat-label" }, "Total Size"))
      ),
      (library.folders || []).length === 0
        ? h("div", { className: "lv-empty" }, "No local folders indexed yet.")
        : h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 2 } },
            (library.folders || []).map((f) =>
              h(
                "div",
                {
                  key: f.path,
                  className: "lv-track-row",
                  style: { gridTemplateColumns: "28px 1fr auto", cursor: "pointer" },
                  onClick: () => navigateVault({ tab: "tracks", trackFilter: `folder:${f.path}` }),
                },
                h(Icon, { name: "folder", size: 17 }),
                h(
                  "div",
                  { style: { minWidth: 0 } },
                  h("div", { className: "lv-truncate", style: { fontWeight: 500, fontSize: 13.5 } }, f.name),
                  h("div", { className: "lv-truncate", style: { fontSize: 12, color: "var(--lv-subtext)" } }, f.path)
                ),
                h("span", { style: { fontSize: 12.5, color: "var(--lv-subtext)" } }, plural(f.track_count, "track"))
              )
            )
          )
    );
  }

  // Sync html.lv-lyrics-open class so Spotify's native Lyrics button shows active state
  React.useEffect(() => {
    const isOpen = tab === "lyrics";
    document.documentElement.classList.toggle("lv-lyrics-open", isOpen);
    return () => {
      document.documentElement.classList.remove("lv-lyrics-open");
    };
  }, [tab]);

  // Resolve currently playing Spotify local track or preview track for LiveLyricsView (O(1) via trackBySpotifyUri; skipped when tab !== "lyrics")
  const activeLyricsContext = React.useMemo(() => {
    if (tab !== "lyrics") return { track: null, spItem: null };
    let spItemLive = null;
    try {
      spItemLive = Spicetify.Platform?.PlayerAPI?.getState?.()?.item || Spicetify.Player?.data?.item || null;
    } catch {}
    const liveUri = String(nowPlaying.uri || spItemLive?.uri || "");
    const directTrack = liveUri ? trackBySpotifyUri.get(liveUri) || null : null;
    const isLiveLocal =
      Boolean(spItemLive?.isLocal) ||
      liveUri.startsWith("spotify:local:") ||
      Boolean(directTrack);

    if (previewTrack && (!isLiveLocal || previewPlaying)) {
      return { track: previewTrack, spItem: null };
    }
    if (liveUri) {
      if (directTrack) {
        return { track: directTrack, spItem: spItemLive };
      }
      // Fallback match by title + artist if LocalFilesAPI URI differed slightly
      if (isLiveLocal && spItemLive) {
        const parsed = parseLocalUriParts(liveUri);
        const liveTitle = normKey(spItemLive.name || parsed?.title || "");
        const liveArtist = normKey((spItemLive.artists || []).map((a) => a?.name).join(" ") || parsed?.artist || "");
        const hit = (library.tracks || []).find((t) => {
          const tm = getTrackSearchMeta(t);
          return tm.normTitle === liveTitle && (!liveArtist || tm.normArtist.includes(liveArtist) || liveArtist.includes(tm.normPrimary));
        });
        if (hit) return { track: hit, spItem: spItemLive };
        return { track: null, spItem: spItemLive };
      }
    }
    if (previewTrack) return { track: previewTrack, spItem: null };
    return { track: null, spItem: null };
  }, [tab, nowPlaying.uri, library.tracks, trackBySpotifyUri, previewTrack, previewPlaying]);

  const stats = library.stats || {};
  const activeDownloads = jobs.filter((j) => ["queued", "downloading", "processing", "tagging"].includes(j.status)).length;
  const isDetailView =
    (tab === "albums" && Boolean(selectedAlbumId)) ||
    (tab === "artists" && Boolean(selectedArtistId));
  const showActionBar = tab !== "download" && tab !== "lyrics" && !isDetailView;

  const filterLabelMap = {
    imported: `Imported (${importedCounts.imported})`,
    not_imported: `Not Imported (${importedCounts.notImported})`,
    needs_meta: `Needs Tags (${stats.needs_metadata || 0})`,
    duplicates: `Duplicates (${stats.duplicate_count || 0})`,
    incompatible: `Non-Spotify (${stats.incompatible_count || 0})`,
    lossless: `Lossless (${stats.lossless_count || 0})`,
  };
  const activeFilterLabel = trackFilter.startsWith("folder:")
    ? pathBasename(trackFilter.slice(7))
    : filterLabelMap[trackFilter] || "";

  const tracksPlaying = tracksTabActive && isCollectionPlaying(filteredTracks, "tracks-view") && nowPlaying.isPlaying;
  const effectiveAlbumView = albumView === "singles" || (albumsTabActive && !filteredAlbums.length && filteredSingles.length > 0) ? "singles" : "albums";

  return h(
    "div",
    { className: `lv-root ${tab === "lyrics" ? "lv-root-lyrics" : ""}` },
    // Clean Spotify + Apple Music Liquid Glass Header (hidden during full-page Live Lyrics view)
    tab !== "lyrics" &&
      h(
      "div",
      { className: "lv-header" },
      h(
        "div",
        null,
        h("h1", { className: "lv-title" }, "Local Vault"),
        h(
          "p",
          { className: "lv-subtitle" },
          !online && h("span", { className: "lv-dot" }),
          online
            ? `${plural(stats.track_count || 0, "track")} · ${plural(stats.album_count || 0, "album")} · ${plural(stats.main_artist_count ?? stats.artist_count ?? 0, "artist")}`
            : "Companion offline"
        )
      ),
      h(
        "div",
        { className: "lv-header-actions" },
        h(
          "button",
          {
            type: "button",
            className: `lv-glass-pill ${tab === "download" ? "active" : ""}`,
            disabled: !online,
            onClick: () => {
              navigateVault({ tab: tab === "download" ? "tracks" : "download" });
            },
          },
          h(Icon, { name: activeDownloads > 0 ? "download" : "plus", size: 14 }),
          activeDownloads > 0 ? `Adding (${activeDownloads})` : "Add"
        ),
        h(OverflowMenu, {
          disabled: !online,
          triggerTitle: "Library options",
          items: [
            {
              key: "ai",
              label: "AI Clean Tags",
              icon: "sparkles",
              badge: stats.needs_metadata > 0 ? stats.needs_metadata : null,
              onClick: () => setAiModalState({ mode: stats.needs_metadata > 0 ? "needs_meta" : "all" }),
            },
            {
              key: "prefetch-lyrics",
              label: "Pre-fetch Missing Lyrics",
              icon: "lyrics",
              onClick: () => handlePrefetchLyrics(library.tracks || [], "Pre-fetch Missing Lyrics (Library)"),
            },
            {
              key: "upload-spotify",
              label: "Upload to Spotify…",
              icon: "cloudUpload",
              onClick: () => handleUploadToSpotify([]),
            },
            tab === "tracks" && {
              key: "select",
              label: selectMode ? "Exit Selection" : "Select Tracks",
              icon: "checklist",
              active: selectMode,
              onClick: () => {
                if (selectMode) {
                  setSelectMode(false);
                  setSelectedTrackIds([]);
                } else {
                  setSelectMode(true);
                }
              },
            },
            {
              key: "folders",
              label: "Browse Folders",
              icon: "folder",
              active: tab === "folders",
              onClick: () => {
                navigateVault({ tab: "folders" });
              },
            },
            {
              key: "aliases",
              label: "Merge Artists & Aliases",
              icon: "merge",
              badge: (library.artist_merge_suggestions || []).length > 0 ? library.artist_merge_suggestions.length : null,
              onClick: () => setMergeModalState({}),
            },
            {
              key: "rescan",
              label: scanning ? "Scanning…" : "Rescan Library",
              icon: "refresh",
              disabled: scanning,
              onClick: handleManualScan,
            },
            { type: "sep" },
            {
              key: "settings",
              label: updateInfo?.update_available ? `Settings · v${updateInfo.latest_version}` : "Settings",
              icon: "settings",
              onClick: () => setShowSettings(true),
            },
          ],
        })
      )
    ),

    !online &&
      h(
        "div",
        { className: "lv-offline-card" },
        h(
          "div",
          null,
          h("div", { style: { fontWeight: 600, fontSize: 14 } }, "Companion service is offline"),
          h("code", { className: "lv-code" }, osLabels.offlineCmd)
        ),
        h("button", { className: "lv-btn lv-btn-primary lv-btn-sm", onClick: checkConnection }, "Retry")
      ),

    // Spotify Local Files Sync Doctor Banner (dismissible per missing-folders set)
    (() => {
      const missing = spotifySync?.prefs_found ? spotifySync.missing_in_spotify || [] : [];
      const syncKey = missing.map((d) => normalizePathKey(d)).sort().join("|");
      if (!online || !missing.length || dismissedSyncKey === syncKey) return null;
      return h(
        "div",
        { className: "lv-banner lv-sync-banner" },
        h(
          "div",
          { style: { flex: 1, minWidth: 220 } },
          h(
            "div",
            { style: { fontWeight: 600, fontSize: 13, marginBottom: 4, display: "flex", alignItems: "center", gap: 6 } },
            h(Icon, { name: "folder", size: 14 }),
            `${plural(missing.length, "watched folder")} not added in Spotify Local Files`
          ),
          h(
            "div",
            { style: { fontSize: 12, color: "var(--lv-subtext)", marginBottom: 6 } },
            "Open Spotify Settings → Your Library → Local Files → Add a source, then paste:"
          ),
          h(
            "div",
            { className: "lv-sync-paths" },
            missing.map((dir) =>
              h(
                "div",
                { key: dir, className: "lv-sync-path-row" },
                h("code", { className: "lv-code lv-truncate", style: { flex: 1, minWidth: 0 } }, dir),
                h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-sm",
                    onClick: () => copyFolderPathToClipboard(dir),
                  },
                  "Copy Path"
                )
              )
            )
          )
        ),
        h(
          "button",
          {
            type: "button",
            className: "lv-btn lv-btn-icon",
            title: "Dismiss until watched folders change",
            onClick: () => {
              setDismissedSyncKey(syncKey);
              try {
                sessionStorage.setItem("lv-dismissed-sync-key", syncKey);
              } catch {}
            },
          },
          h(Icon, { name: "close", size: 13 })
        )
      );
    })(),

    // Active / Recent Batch Conversion & Bulk Lyrics Pre-fetch Progress Stack
    (convertJobs.length > 0 || lyricsJobs.length > 0) &&
      h(
        "div",
        { className: "lv-convert-jobs-stack" },
        convertJobs.slice(0, 3).map((cj) => {
          const isRunning = cj.status === "queued" || cj.status === "converting";
          return h(
            "div",
            { key: `conv-${cj.id}`, className: "lv-convert-progress-card" },
            h(
              "div",
              { style: { flex: 1, minWidth: 0 } },
              h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 } },
                h("span", { className: "lv-truncate", style: { fontWeight: 600, fontSize: 13 } }, cj.label),
                h("span", { style: { fontSize: 11.5, color: "var(--lv-subtext)", flexShrink: 0 } }, `${Math.round(cj.progress || 0)}%`)
              ),
              h("div", { className: "lv-truncate", style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 2 } }, cj.message),
              h(
                "div",
                { className: "lv-progress-bar", style: { marginTop: 6 } },
                h("div", { className: `lv-progress-fill ${cj.status === "completed" ? "done" : ""}`, style: { width: `${cj.progress || 0}%` } })
              )
            ),
            isRunning
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-sm lv-btn-ghost lv-btn-danger",
                    onClick: async () => {
                      await api(`/api/convert/jobs/${encodeURIComponent(cj.id)}/cancel`, { method: "POST" }).catch(() => {});
                      const cRes = await api("/api/convert/jobs").catch(() => ({ jobs: [] }));
                      setConvertJobs(cRes.jobs || []);
                    },
                  },
                  "Cancel"
                )
              : h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-icon",
                    title: "Dismiss",
                    onClick: async () => {
                      await api(`/api/convert/jobs/${encodeURIComponent(cj.id)}`, { method: "DELETE" }).catch(() => {});
                      setConvertJobs((prev) => prev.filter((x) => x.id !== cj.id));
                    },
                  },
                  h(Icon, { name: "close", size: 13 })
                )
          );
        }),
        lyricsJobs.slice(0, 3).map((lj) => {
          const isRunning = lj.status === "queued" || lj.status === "running";
          return h(
            "div",
            { key: `lyr-${lj.id}`, className: "lv-convert-progress-card" },
            h(
              "div",
              { style: { flex: 1, minWidth: 0 } },
              h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 } },
                h("span", { className: "lv-truncate", style: { fontWeight: 600, fontSize: 13 } }, lj.label),
                h("span", { style: { fontSize: 11.5, color: "var(--lv-subtext)", flexShrink: 0 } }, `${Math.round(lj.progress || 0)}%`)
              ),
              h("div", { className: "lv-truncate", style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 2 } }, lj.message),
              h(
                "div",
                { className: "lv-progress-bar", style: { marginTop: 6 } },
                h("div", { className: `lv-progress-fill ${lj.status === "completed" ? "done" : ""}`, style: { width: `${lj.progress || 0}%` } })
              )
            ),
            isRunning
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-sm lv-btn-ghost lv-btn-danger",
                    onClick: async () => {
                      await api(`/api/lyrics/jobs/${encodeURIComponent(lj.id)}/cancel`, { method: "POST" }).catch(() => {});
                      const lRes = await api("/api/lyrics/jobs").catch(() => ({ jobs: [] }));
                      setLyricsJobs(lRes.jobs || []);
                    },
                  },
                  "Cancel"
                )
              : h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-icon",
                    title: "Dismiss",
                    onClick: async () => {
                      await api(`/api/lyrics/jobs/${encodeURIComponent(lj.id)}`, { method: "DELETE" }).catch(() => {});
                      setLyricsJobs((prev) => prev.filter((x) => x.id !== lj.id));
                    },
                  },
                  h(Icon, { name: "close", size: 13 })
                )
          );
        })
      ),

    // Single Unified Spotify Action & View Row
    showActionBar &&
      h(
        "div",
        { className: "lv-action-bar" },
        h(
          "div",
          { className: "lv-action-left" },
          tab === "tracks" &&
            filteredTracks.length > 0 &&
            h(
              "button",
              {
                type: "button",
                className: "lv-bar-play-btn",
                title: tracksPlaying ? "Pause" : "Play Local Tracks",
                onClick: () => handlePlayCollection(filteredTracks, { collectionKey: "tracks-view" }),
              },
              h(Icon, { name: tracksPlaying ? "pause" : "play", size: 17 })
            ),
          h(
            "div",
            { className: "lv-chip-nav" },
            [
              { id: "tracks", label: "Tracks" },
              { id: "albums", label: "Albums" },
              { id: "artists", label: "Artists" },
            ].map((item) =>
              h(
                "button",
                {
                  key: item.id,
                  type: "button",
                  className: `lv-nav-chip ${tab === item.id ? "active" : ""}`,
                  onClick: () => {
                    navigateVault({ tab: item.id });
                  },
                },
                item.label
              )
            ),
            tab === "folders" &&
              h(
                "button",
                {
                  type: "button",
                  className: "lv-nav-chip active",
                  onClick: () => navigateVault({ tab: "tracks" }),
                },
                "Folders",
                h(Icon, { name: "close", size: 12 })
              )
          )
        ),

        h(
          "div",
          { className: "lv-action-right" },
          // Expandable Spotify-style Search
          tab !== "folders" &&
            (searchOpen || search
              ? h(
                  "div",
                  { className: "lv-search-expand open" },
                  h("span", { className: "lv-search-icon" }, h(Icon, { name: "search", size: 13 })),
                  h("input", {
                    ref: searchInputRef,
                    className: "lv-input",
                    placeholder: "Search…",
                    value: search,
                    onChange: (e) => setSearch(e.target.value),
                    onBlur: () => {
                      if (!search) setSearchOpen(false);
                    },
                    onKeyDown: (e) => {
                      if (e.key === "Escape") {
                        setSearch("");
                        setSearchOpen(false);
                      }
                    },
                  }),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "lv-search-clear",
                      onMouseDown: (e) => e.preventDefault(),
                      onClick: () => {
                        setSearch("");
                        setSearchOpen(false);
                      },
                    },
                    h(Icon, { name: "close", size: 11 })
                  )
                )
              : h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-icon",
                    title: "Search library",
                    onClick: () => {
                      setSearchOpen(true);
                      setTimeout(() => searchInputRef.current?.focus(), 0);
                    },
                  },
                  h(Icon, { name: "search", size: 15 })
                )),

          // Tracks contextual controls: compact Filter dropdown (or active dismissible pill) + ghost Sort
          tab === "tracks" &&
            trackFilter !== "all" &&
            h(
              "button",
              {
                type: "button",
                className: "lv-filter-active-chip",
                title: "Clear filter",
                onClick: () => navigateVault({ tab: "tracks", trackFilter: "all" }, { replace: true }),
              },
              activeFilterLabel,
              h(Icon, { name: "close", size: 11 })
            ),

          tab === "tracks" &&
            trackFilter === "duplicates" &&
            (stats.duplicate_count || 0) > 0 &&
            h(
              "button",
              { type: "button", className: "lv-btn lv-btn-sm lv-btn-soft", onClick: () => setShowDupResolver(true) },
              "Compare Side-by-Side"
            ),

          tab === "tracks" &&
            trackFilter === "duplicates" &&
            (stats.redundant_duplicate_count || 0) > 0 &&
            h(
              "button",
              { className: "lv-btn lv-btn-sm lv-btn-danger", onClick: handleTrashRedundantDuplicates },
              h(Icon, { name: "trash", size: 13 }),
              `${hostOs === "windows" ? "Remove" : "Trash"} ${stats.redundant_duplicate_count}`
            ),

          tab === "tracks" &&
            h(OverflowMenu, {
              triggerClassName: "lv-select-btn ghost",
              triggerTitle: "Filter tracks",
              triggerContent: h(
                React.Fragment,
                null,
                h(Icon, { name: "filter", size: 13 }),
                h("span", null, "Filter")
              ),
              items: [
                { key: "all", label: "All Tracks", active: trackFilter === "all", onClick: () => navigateVault({ tab: "tracks", trackFilter: "all" }, { replace: true }) },
                {
                  key: "imported",
                  label: "Imported to Spotify",
                  icon: "cloudCheck",
                  badge: importedCounts.imported || null,
                  active: trackFilter === "imported",
                  onClick: () => toggleTrackFilter("imported"),
                },
                {
                  key: "not_imported",
                  label: "Not Imported",
                  icon: "cloudUpload",
                  badge: importedCounts.notImported || null,
                  active: trackFilter === "not_imported",
                  onClick: () => toggleTrackFilter("not_imported"),
                },
                { type: "sep" },
                {
                  key: "needs_meta",
                  label: "Needs Tags",
                  badge: stats.needs_metadata || null,
                  active: trackFilter === "needs_meta",
                  onClick: () => toggleTrackFilter("needs_meta"),
                },
                stats.duplicate_count > 0 && {
                  key: "duplicates",
                  label: "Duplicates",
                  badge: stats.duplicate_count,
                  active: trackFilter === "duplicates",
                  onClick: () => toggleTrackFilter("duplicates"),
                },
                stats.incompatible_count > 0 && {
                  key: "incompatible",
                  label: "Non-Spotify",
                  badge: stats.incompatible_count,
                  active: trackFilter === "incompatible",
                  onClick: () => toggleTrackFilter("incompatible"),
                },
                stats.lossless_count > 0 && {
                  key: "lossless",
                  label: "Lossless",
                  badge: stats.lossless_count,
                  active: trackFilter === "lossless",
                  onClick: () => toggleTrackFilter("lossless"),
                },
                (library.folders || []).length > 0 && { type: "sep" },
                (library.folders || []).length > 0 && {
                  key: "folders",
                  label: "By Folder…",
                  icon: "folder",
                  onClick: () => navigateVault({ tab: "folders" }),
                },
              ],
            }),

          tab === "tracks" &&
            selectMode &&
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-sm lv-btn-soft",
                onClick: () => {
                  setSelectMode(false);
                  setSelectedTrackIds([]);
                },
              },
              "Done"
            ),

          tab === "tracks" &&
            h(GlassSelect, {
              ghost: true,
              value: sortBy,
              sortDir,
              onToggleDir: () => handleColumnSort(sortBy),
              onChange: (v) => handleColumnSort(v),
              options: [
                { value: "recent", label: "Recently Added" },
                { value: "spotify", label: "Spotify Imported" },
                { value: "title", label: "Title" },
                { value: "artist", label: "Artist" },
                { value: "album", label: "Album" },
                { value: "bitrate", label: "Quality" },
                { value: "duration", label: "Duration" },
              ],
            }),

          // Albums right controls: Singles switch (only when singles exist) + ghost Sort
          tab === "albums" &&
            filteredSingles.length > 0 &&
            h(
              "button",
              {
                type: "button",
                className: `lv-btn lv-btn-sm ${effectiveAlbumView === "singles" ? "lv-btn-soft" : "lv-btn-ghost"}`,
                onClick: () => navigateVault({ tab: "albums", albumView: effectiveAlbumView === "singles" ? "albums" : "singles" }),
              },
              effectiveAlbumView === "singles" ? "Showing Singles" : `Singles (${filteredSingles.length})`
            ),

          tab === "albums" &&
            effectiveAlbumView === "albums" &&
            h(GlassSelect, {
              ghost: true,
              value: albumSort,
              sortDir: albumSortDir,
              onToggleDir: () => {
                const defDir = albumSort === "recent" || albumSort === "tracks" || albumSort === "year" ? "desc" : "asc";
                if (albumSort !== "name" && albumSortDir !== defDir) {
                  setAlbumSort("name");
                  setAlbumSortDir("asc");
                } else {
                  setAlbumSortDir((d) => (d === "asc" ? "desc" : "asc"));
                }
              },
              onChange: (v) => {
                setAlbumSort(v);
                setAlbumSortDir(v === "recent" || v === "tracks" || v === "year" ? "desc" : "asc");
              },
              options: [
                { value: "name", label: "Album Name" },
                { value: "artist", label: "Artist" },
                { value: "year", label: "Year" },
                { value: "recent", label: "Recently Added" },
                { value: "tracks", label: "Track Count" },
              ],
            }),

          // Artists right controls: optional Featured toggle (only when featured-only artists exist) + ghost Sort
          tab === "artists" &&
            featuredArtistCount > 0 &&
            h(
              "button",
              {
                type: "button",
                className: `lv-btn lv-btn-sm ${showFeaturedArtists ? "lv-btn-soft" : "lv-btn-ghost"}`,
                title: showFeaturedArtists ? "Showing main & featured artists" : "Include featured / guest artists",
                onClick: () => setShowFeaturedArtists((v) => !v),
              },
              showFeaturedArtists ? "Showing All" : `Features (${featuredArtistCount})`
            ),

          tab === "artists" &&
            h(GlassSelect, {
              ghost: true,
              value: artistSort,
              sortDir: artistSortDir,
              onToggleDir: () => {
                const defDir = artistSort === "name" ? "asc" : "desc";
                if (artistSort !== "tracks" && artistSortDir !== defDir) {
                  setArtistSort("tracks");
                  setArtistSortDir("desc");
                } else {
                  setArtistSortDir((d) => (d === "asc" ? "desc" : "asc"));
                }
              },
              onChange: (v) => {
                setArtistSort(v);
                setArtistSortDir(v === "name" ? "asc" : "desc");
              },
              options: [
                { value: "tracks", label: "Most Tracks" },
                { value: "name", label: "Name" },
                { value: "albums", label: "Most Albums" },
                { value: "recent", label: "Recently Added" },
              ],
            })
        )
      ),

    h(AddMusicView, {
      online,
      isActive: tab === "download",
      config,
      library,
      jobs,
      setJobs,
      pendingUrl,
      onConsumePendingUrl: handleConsumePendingUrl,
      navigateVault,
      refreshLibrary,
    }),
    tab === "lyrics" &&
      h(LiveLyricsView, {
        activeTrack: activeLyricsContext.track,
        spotifyItem: activeLyricsContext.spItem,
        previewTrack,
        previewAudioRef,
        lyricsRevision,
        onEditLyrics: (tr) => setLyricsModalTrack(tr),
        onGoBack: () => {
          const ret = window.__LV_LYRICS_RETURN_PATH__;
          if (ret && ret !== "/local-vault/lyrics") {
            window.__LV_LYRICS_RETURN_PATH__ = null;
            try {
              Spicetify.Platform.History.push(ret);
              return;
            } catch {}
          }
          navigateVault({ tab: "tracks" });
        },
      }),
    tab === "albums" && renderAlbumsTab(),
    tab === "artists" && renderArtistsTab(),
    tab === "tracks" && renderTracksTab(),
    tab === "folders" && renderFoldersTab(),

    // Custom Liquid Glass Local Preview Mini-Player (replaces raw <audio controls>)
    previewTrack &&
      (() => {
        const list = previewContextRef.current || [];
        const idx = list.findIndex((x) => x.id === previewTrack.id);
        const canPrev = idx > 0;
        const canNext = idx !== -1 && idx + 1 < list.length;
        return h(PreviewMiniPlayer, {
          track: previewTrack,
          audioRef: previewAudioRef,
          spotifyIsPlaying: nowPlaying.isPlaying,
          canPrev,
          canNext,
          onPrev: () => {
            if (canPrev) setPreviewTrack(list[idx - 1]);
          },
          onNext: () => {
            if (canNext) setPreviewTrack(list[idx + 1]);
          },
          onPlayingChange: setPreviewPlaying,
          onOpenLyrics: () => navigateVault({ tab: "lyrics" }),
          onConvert: (tr) => handleConvertToSpotify(tr, "m4a"),
          onClose: () => {
            setPreviewPlaying(false);
            setPreviewTrack(null);
          },
        });
      })(),

    // Portaled Native-Style Context Menu
    h(TrackContextMenu, {
      state: contextMenu,
      spotifyIndex,
      nowPlaying,
      osLabels,
      onClose: () => setContextMenu(null),
      onPlay: handlePlayTrack,
      onQueue: handleQueueTracks,
      onUploadSpotify: handleUploadToSpotify,
      onGoArtist: navigateToArtist,
      onGoAlbum: navigateToAlbum,
      onMarkSingle: handleMarkAsSingle,
      onAiTag: (tracksList) => setAiModalState({ tracks: tracksList, mode: "selected" }),
      onConvert: handleConvertToSpotify,
      onConvertBatch: handleConvertBatch,
      onSendQr: (tracksList) => setQrTransferModal({ tracks: tracksList, label: tracksList.length === 1 ? tracksList[0].title : `${tracksList.length} Tracks` }),
      onLyrics: (track) => setLyricsModalTrack(track),
      onInspect: (track) => setInspectorTrack(track),
      onEdit: (tracksList) => setEditingTracks({ mode: tracksList.length > 1 ? "batch" : "single", tracks: tracksList }),
      onReveal: handleReveal,
      onDelete: handleDeleteTracks,
    }),

    // Tag Editor Modal
    editingTracks &&
      h(TagEditorModal, {
        mode: editingTracks.mode,
        tracks: editingTracks.tracks,
        library,
        onClose: () => setEditingTracks(null),
        onSaved: () => refreshLibrary(false),
      }),

    // AI Auto-Tag Review Modal
    aiModalState &&
      h(AiCleanupModal, {
        initialTracks: aiModalState.tracks,
        initialMode: aiModalState.mode,
        library,
        onOpenSettings: () => setShowSettings(true),
        onClose: () => setAiModalState(null),
        onApplied: () => refreshLibrary(false),
      }),

    // Artist Photo Picker Modal
    artistPhotoModal &&
      h(ArtistPhotoModal, {
        artistName: artistPhotoModal,
        onClose: () => setArtistPhotoModal(null),
        onSaved: () => refreshLibrary(false),
      }),

    // Artist Merge & Alias Manager Modal
    mergeModalState &&
      h(ArtistMergeModal, {
        library,
        config,
        prefillSource: mergeModalState.prefillSource || "",
        onClose: () => setMergeModalState(null),
        onMerged: () => {
          checkConnection();
        },
      }),

    // Wi-Fi Send to Phone (QR Transfer) Modal
    qrTransferModal &&
      h(QrTransferModal, {
        tracks: qrTransferModal.tracks,
        label: qrTransferModal.label,
        onClose: () => setQrTransferModal(null),
      }),

    // Synced Lyrics (.lrc) Modal
    lyricsModalTrack &&
      h(LyricsModal, {
        track: lyricsModalTrack,
        onSaved: () => setLyricsRevision((r) => r + 1),
        onClose: () => setLyricsModalTrack(null),
      }),

    // Track Technical Inspector Drawer
    inspectorTrack &&
      h(TrackInspectorModal, {
        track: inspectorTrack,
        spItem: resolvedByTrackId.get(inspectorTrack.id) || null,
        osLabels,
        onOpenLyrics: (tr) => setLyricsModalTrack(tr),
        onReveal: handleReveal,
        onConvert: (tr) => handleConvertToSpotify(tr, "m4a"),
        onClose: () => setInspectorTrack(null),
      }),

    // Side-by-Side Duplicate Resolver Modal
    showDupResolver &&
      h(DuplicateResolverModal, {
        library,
        resolvedByTrackId,
        osLabels,
        onTrashTrack: handleDeleteTracks,
        onTrashAllRedundant: handleTrashRedundantDuplicates,
        onClose: () => setShowDupResolver(false),
      }),

    // In-App Confirmation Modal
    confirmState &&
      h(ConfirmModal, {
        title: confirmState.title,
        message: confirmState.message,
        confirmLabel: confirmState.confirmLabel,
        danger: confirmState.danger,
        onConfirm: confirmState.onConfirm,
        onCancel: () => setConfirmState(null),
      }),

    // Settings Modal
    showSettings &&
      h(SettingsModal, {
        config,
        hostOs,
        osLabels,
        updateInfo,
        onUpdateInfo: (uRes) => {
          lastUpdateCheckRef.current = Date.now();
          setUpdateInfo(uRes);
        },
        onClose: () => setShowSettings(false),
        onSaved: (nextCfg) => {
          setConfig(nextCfg);
          refreshLibrary(false);
          api("/api/spotify-sync").then(setSpotifySync).catch(() => {});
        },
      })
  );
}

function render() {
  return Spicetify.React.createElement(LocalVaultApp);
}


window.render = render;
