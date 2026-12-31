/* SpotiVault — Add Music View (URL Inspection, Streaming Links, Drag-and-Drop Import Staging & Download Queue) */

const SUPPORTED_MUSIC_URL_RE =
  /^https?:\/\/(?:[\w-]+\.)?(?:youtube\.com|youtu\.be|music\.youtube\.com|soundcloud\.com|bandcamp\.com|qobuz\.com|tidal\.com|music\.apple\.com|deezer\.com|open\.spotify\.com|music\.amazon\.|song\.link|album\.link|odesli\.co)\//i;

function looksLikeMusicUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return false;
  if (/^https?:\/\//i.test(s)) return true;
  return /^(?:www\.|open\.|music\.)?(?:youtube\.com|youtu\.be|soundcloud\.com|bandcamp\.com|qobuz\.com|tidal\.com|apple\.com|deezer\.com|spotify\.com|song\.link)\//i.test(s);
}

function AddMusicView({
  online,
  isActive = true,
  config,
  library,
  jobs,
  setJobs,
  pendingUrl,
  onConsumePendingUrl,
  navigateVault,
  refreshLibrary,
}) {
  const React = getReact();
  const h = React.createElement;

  // Drop, Search & Probe state
  const [urlInput, setUrlInput] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [searchResults, setSearchResults] = React.useState(null); // { query, results, counts }
  const [searchSource, setSearchSource] = React.useState("all");
  const searchReqIdRef = React.useRef(0);
  const [clipboardUrl, setClipboardUrl] = React.useState("");
  const dismissedClipRef = React.useRef("");
  const [isDragOver, setIsDragOver] = React.useState(false);
  const [dragKind, setDragKind] = React.useState(null); // null | "file" | "url"
  const dropDepthRef = React.useRef(0);
  const fileInputRef = React.useRef(null);
  const [probing, setProbing] = React.useState(false);
  const [probeResult, setProbeResult] = React.useState(null);
  const [selectedFormat, setSelectedFormat] = React.useState("best_spotify");
  const [metaDraft, setMetaDraft] = React.useState({ title: "", artist: "", album: "", album_artist: "", year: "", genre: "" });
  const [selectedEntries, setSelectedEntries] = React.useState({});
  const [splitChapters, setSplitChapters] = React.useState(false);
  const [chapterDrafts, setChapterDrafts] = React.useState([]);
  const EMPTY_PROBE_AI = {
    status: "idle",
    provider: "",
    reason: "",
    candidates: [],
    selectedCand: 0,
    artCandidates: [],
    chosenArtUrl: "",
    chosenArtThumb: "",
    userHint: "",
    showHint: false,
    entryMap: {},
  };
  const [probeAi, setProbeAi] = React.useState(EMPTY_PROBE_AI);
  const probeDirtyRef = React.useRef(new Set());
  const probeReqIdRef = React.useRef(0);

  // Local audio file drop / import state
  const [importBatch, setImportBatch] = React.useState(null);
  const [importSelected, setImportSelected] = React.useState({});
  const [importMeta, setImportMeta] = React.useState({
    title: "",
    artist: "",
    album: "",
    album_artist: "",
    year: "",
    genre: "",
    artworkUrl: "",
    fallbackArtworkUrl: "",
    artworkBase64: "",
  });
  const [importArtQuery, setImportArtQuery] = React.useState("");
  const [importArtResults, setImportArtResults] = React.useState([]);
  const [importSearchingArt, setImportSearchingArt] = React.useState(false);
  const [importShowArtTools, setImportShowArtTools] = React.useState(false);
  const EMPTY_IMPORT_AI = {
    status: "idle",
    provider: "",
    reason: "",
    candidates: [],
    selectedCand: 0,
    artCandidates: [],
    itemTags: {},
    userHint: "",
    showHint: false,
  };
  const [importAi, setImportAi] = React.useState(EMPTY_IMPORT_AI);
  const importDirtyRef = React.useRef(new Set());
  const importReqIdRef = React.useRef(0);

  React.useEffect(() => {
    if (config?.default_format) {
      setSelectedFormat(config.default_format);
    }
  }, [config?.default_format]);

  React.useEffect(() => {
    if (online && pendingUrl) {
      onConsumePendingUrl();
      setUrlInput(pendingUrl);
      handleProbe(pendingUrl);
    }
  }, [online, pendingUrl]);

  // Subtle clipboard-link detector when Add Music is active (silent if clipboard access is blocked)
  React.useEffect(() => {
    if (!online || !isActive) return;
    let disposed = false;
    const checkClipboard = async () => {
      try {
        if (!navigator.clipboard?.readText) return;
        const txt = (await navigator.clipboard.readText())?.trim() || "";
        if (disposed || !txt) return;
        if (SUPPORTED_MUSIC_URL_RE.test(txt) && txt !== dismissedClipRef.current) {
          setClipboardUrl(txt);
        } else if (!SUPPORTED_MUSIC_URL_RE.test(txt)) {
          setClipboardUrl("");
        }
      } catch {
        // Clipboard permission denied or unsupported in this CEF session — stay silent
      }
    };
    checkClipboard();
    window.addEventListener("focus", checkClipboard);
    return () => {
      disposed = true;
      window.removeEventListener("focus", checkClipboard);
    };
  }, [online, isActive]);

  const artistOptionsForProbe = React.useMemo(
    () =>
      (library.artists || [])
        .filter((a) => a.name && a.name !== "Unknown Artist")
        .map((a) => ({ value: a.name, artworkUrl: a.portrait_url || a.artwork_url, meta: plural(a.track_count, "track") })),
    [library.artists]
  );

  const albumOptionsForProbe = React.useMemo(
    () => [
      { value: "Single", sub: "Standalone track (not shown as an album)", artworkUrl: null, meta: "Single" },
      ...(library.albums || [])
        .filter((a) => a.name && !["unknown album", "singles", "single"].includes(a.name.trim().toLowerCase()))
        .map((a) => ({ value: a.name, sub: a.artist, artworkUrl: a.artwork_url, meta: plural(a.track_count, "track") })),
    ],
    [library.albums]
  );

  function normalizeAiAlbum(val) {
    const s = String(val || "").trim();
    if (!s || s.toLowerCase() === "unknown album") return "";
    if (["single", "singles"].includes(s.toLowerCase())) return "Single";
    return s;
  }

  async function runProbeAiTag(probeObj, hintText = "", forceAllFields = false) {
    if (!probeObj) return;
    const reqId = ++probeReqIdRef.current;
    setProbeAi((prev) => ({ ...prev, status: "running", userHint: hintText }));
    try {
      const isPl = probeObj.kind === "playlist" && Array.isArray(probeObj.entries) && probeObj.entries.length > 0;
      const drafts = isPl
        ? probeObj.entries.slice(0, 20).map((e) => ({
            id: `entry-${e.index}`,
            filename: `${e.title || "Untitled"}.m4a`,
            folder: probeObj.title || "",
            title: e.title || "",
            artist: e.artist || probeObj.artist || "",
            album: probeObj.title || "",
            album_artist: probeObj.artist || e.artist || "",
            year: "",
            genre: "",
            duration: e.duration || 0,
            has_artwork: false,
          }))
        : [
            {
              id: "probe-0",
              filename: `${probeObj.raw_title || probeObj.title || "Untitled"}.m4a`,
              folder: "",
              title: probeObj.raw_title || probeObj.title || "",
              artist: probeObj.artist || "",
              album: ["single", "singles", "unknown album"].includes((probeObj.album || "").trim().toLowerCase())
                ? ""
                : probeObj.album || "",
              album_artist: probeObj.album_artist || probeObj.artist || "",
              year: probeObj.year || "",
              genre: probeObj.genre || "",
              duration: probeObj.duration || 0,
              has_artwork: false,
            },
          ];

      const res = await api("/api/metadata/analyze-drafts", {
        method: "POST",
        body: JSON.stringify({
          drafts,
          user_hint: (hintText || "").trim(),
          use_ai: true,
          use_music_db: true,
          fetch_artwork: config?.auto_fetch_artwork !== false,
          always_fetch_artwork: true,
          treat_single_as_unknown: true,
        }),
      });
      if (reqId !== probeReqIdRef.current) return;

      const results = res.results || [];
      const dirty = forceAllFields ? new Set() : probeDirtyRef.current;
      if (forceAllFields) probeDirtyRef.current = new Set();

      if (isPl) {
        const entryMap = {};
        for (const r of results) {
          const m = String(r.id || "").match(/^entry-(\d+)$/);
          if (!m) continue;
          const idx = Number(m[1]);
          const artCands = r.artwork_candidates || [];
          const topArt = artCands[0] && artCands[0].score >= 65 ? artCands[0] : null;
          entryMap[idx] = {
            ...(r.suggested || {}),
            album: normalizeAiAlbum(r.suggested?.album) || probeObj.title || "",
            artwork_url: topArt?.url || "",
            fallback_artwork_url: topArt?.thumb || "",
          };
        }
        const firstRes = results[0];
        const firstArtCands = firstRes?.artwork_candidates || [];
        const bestArt = firstArtCands[0] && firstArtCands[0].score >= 65 ? firstArtCands[0] : null;
        setMetaDraft((prev) => ({
          ...prev,
          artist: !dirty.has("artist") && firstRes?.suggested?.album_artist ? firstRes.suggested.album_artist : prev.artist,
          album: !dirty.has("album") && firstRes?.suggested?.album ? normalizeAiAlbum(firstRes.suggested.album) || prev.album : prev.album,
          album_artist: !dirty.has("artist") && firstRes?.suggested?.album_artist ? firstRes.suggested.album_artist : prev.album_artist,
          year: !dirty.has("year") && firstRes?.suggested?.year ? firstRes.suggested.year : prev.year,
          genre: !dirty.has("genre") && firstRes?.suggested?.genre ? firstRes.suggested.genre : prev.genre,
        }));
        setProbeAi((prev) => ({
          ...prev,
          status: "done",
          provider: res.ai_used ? res.ai_provider : "music-db",
          reason: firstRes?.reason || "",
          candidates: [],
          selectedCand: 0,
          artCandidates: firstArtCands,
          chosenArtUrl: !dirty.has("artwork") && bestArt ? bestArt.url : prev.chosenArtUrl,
          chosenArtThumb: !dirty.has("artwork") && bestArt ? bestArt.thumb || "" : prev.chosenArtThumb,
          entryMap,
        }));
      } else {
        const item = results[0];
        if (!item) {
          setProbeAi((prev) => ({ ...prev, status: "done" }));
          return;
        }
        const sug = item.suggested || {};
        const artCands = item.artwork_candidates || [];
        const bestArt = artCands[0] && artCands[0].score >= 65 ? artCands[0] : null;
        setMetaDraft((prev) => {
          const nextArtist = !dirty.has("artist") && sug.artist && sug.artist !== "Unknown Artist" ? sug.artist : prev.artist;
          return {
            ...prev,
            title: !dirty.has("title") && sug.title ? sug.title : prev.title,
            artist: nextArtist,
            album: !dirty.has("album") ? normalizeAiAlbum(sug.album) || prev.album || "Single" : prev.album,
            album_artist: !dirty.has("artist") ? sug.album_artist || splitArtistString(nextArtist)[0] || nextArtist : prev.album_artist,
            year: !dirty.has("year") && sug.year ? sug.year : prev.year,
            genre: !dirty.has("genre") && sug.genre ? sug.genre : prev.genre,
          };
        });
        setProbeAi((prev) => ({
          ...prev,
          status: "done",
          provider: res.ai_used ? res.ai_provider : "music-db",
          reason: item.reason || "",
          candidates: item.candidates || [],
          selectedCand: 0,
          artCandidates: artCands,
          chosenArtUrl: !dirty.has("artwork") && bestArt ? bestArt.url : prev.chosenArtUrl,
          chosenArtThumb: !dirty.has("artwork") && bestArt ? bestArt.thumb || "" : prev.chosenArtThumb,
          entryMap: {},
        }));
      }
    } catch (err) {
      if (reqId !== probeReqIdRef.current) return;
      setProbeAi((prev) => ({ ...prev, status: "error", reason: err.message }));
    }
  }

  function applyProbeCandidate(candIdx) {
    const cand = (probeAi.candidates || [])[candIdx];
    if (!cand) return;
    const nextArtist = cand.artist || metaDraft.artist;
    setProbeAi((prev) => ({ ...prev, selectedCand: candIdx }));
    setMetaDraft((prev) => ({
      ...prev,
      title: cand.title || prev.title,
      artist: nextArtist,
      album: normalizeAiAlbum(cand.album) || "Single",
      album_artist: cand.album_artist || splitArtistString(nextArtist)[0] || nextArtist,
      year: cand.year || "",
      genre: cand.genre || "",
    }));
  }

  async function handleSearch(rawQuery) {
    const q = (rawQuery ?? urlInput).trim();
    if (!q) return;
    cancelLocalImport();
    setProbeResult(null);
    const reqId = ++searchReqIdRef.current;
    setSearching(true);
    setSearchSource("all");
    try {
      const res = await api("/api/search", {
        method: "POST",
        body: JSON.stringify({ query: q, sources: "all", limit: 14 }),
      });
      if (reqId !== searchReqIdRef.current) return;
      setSearchResults({
        query: q,
        results: res.results || [],
        counts: res.counts || {},
      });
      if (!res.results?.length) {
        notify(`No results found for "${q}"`);
      }
    } catch (err) {
      if (reqId === searchReqIdRef.current) notify(err.message, true);
    } finally {
      if (reqId === searchReqIdRef.current) setSearching(false);
    }
  }

  async function handleInputSubmit(rawVal) {
    if (probing || searching) return;
    const val = (rawVal ?? urlInput).trim();
    if (!val) return;
    if (looksLikeMusicUrl(val)) {
      const normalized = /^https?:\/\//i.test(val) ? val : `https://${val}`;
      await handleProbe(normalized);
    } else {
      await handleSearch(val);
    }
  }

  async function handleProbe(rawUrl) {
    const target = (rawUrl ?? urlInput).trim();
    if (!target) return;
    cancelLocalImport();
    searchReqIdRef.current += 1;
    setSearching(false);
    setSearchResults(null);
    probeReqIdRef.current += 1;
    probeDirtyRef.current = new Set();
    setProbeAi(EMPTY_PROBE_AI);
    setSplitChapters(false);
    setChapterDrafts([]);
    setProbing(true);
    setProbeResult(null);
    try {
      const res = await api("/api/probe", { method: "POST", body: JSON.stringify({ url: target }) });
      const p = res.probe;
      setProbeResult(p);
      setSelectedFormat(config?.default_format || "best_spotify");
      setMetaDraft({
        title: p.title || "",
        artist: p.artist || "",
        album: normalizeAiAlbum(p.album) || "Single",
        album_artist: p.album_artist || p.artist || "",
        year: p.year || "",
        genre: p.genre || "",
      });
      if (p.kind === "playlist" && p.entries) {
        const map = {};
        for (const e of p.entries) map[e.index] = true;
        setSelectedEntries(map);
      } else if (Array.isArray(p.chapters) && p.chapters.length >= 2) {
        setChapterDrafts(
          p.chapters.map((ch, idx) => ({
            index: ch.index || idx + 1,
            enabled: true,
            track_number: ch.track_number || idx + 1,
            title: ch.title || `Track ${idx + 1}`,
            start_time: ch.start_time,
            end_time: ch.end_time,
            duration: ch.duration || Math.max(0, (ch.end_time || 0) - (ch.start_time || 0)),
          }))
        );
      }
      if (p.catalog_verified) {
        // Streaming catalog links (Qobuz, Tidal, Apple Music, Deezer, Spotify) already carry clean metadata & art
        setProbeAi({
          ...EMPTY_PROBE_AI,
          status: "done",
          provider: p.matched_from || "Catalog",
          reason: `Metadata & artwork from ${p.matched_from || "catalog"} · audio matched via ${p.matched_via || "YouTube"}`,
          chosenArtUrl: p.thumbnail || "",
          chosenArtThumb: p.fallback_artwork_url || p.thumbnail || "",
        });
      } else {
        // Automatically AI-tag the inspected link in the background
        runProbeAiTag(p, "", false);
      }
    } catch (err) {
      notify(`Could not inspect link: ${err.message}`, true);
    } finally {
      setProbing(false);
    }
  }

  async function handleQueueDownload() {
    if (!probeResult) return;
    const needsBackendAi = !probeResult.catalog_verified && probeAi.status !== "done" && probeDirtyRef.current.size === 0;
    try {
      if (probeResult.kind === "playlist") {
        const picked = (probeResult.entries || []).filter((e) => selectedEntries[e.index]);
        if (!picked.length) return notify("Select at least one track", true);
        const items = picked.map((e, idx) => {
          const aiE = probeAi.entryMap?.[e.index];
          return {
            url: e.url,
            format_choice: selectedFormat,
            raw_title: e.title,
            title: aiE?.title || e.title,
            artist: aiE?.artist || e.artist || metaDraft.artist,
            album: metaDraft.album || aiE?.album || probeResult.title,
            album_artist: metaDraft.album_artist || aiE?.album_artist || metaDraft.artist || probeResult.artist,
            year: metaDraft.year || aiE?.year || "",
            genre: metaDraft.genre || aiE?.genre || "",
            track_number: idx + 1,
            thumbnail: probeAi.chosenArtUrl || aiE?.artwork_url || e.thumbnail || probeResult.thumbnail,
            fallback_artwork_url: probeAi.chosenArtThumb || aiE?.fallback_artwork_url || e.fallback_artwork_url || e.thumbnail || probeResult.fallback_artwork_url || probeResult.thumbnail || "",
            auto_ai_tag: !aiE && needsBackendAi,
          };
        });
        const res = await api("/api/download", { method: "POST", body: JSON.stringify({ items }) });
        setJobs((prev) => [...(res.jobs || []).reverse(), ...prev]);
        notify(`Queued ${plural(items.length, "track")}`);
      } else if (splitChapters && chapterDrafts.length >= 2) {
        const pickedChapters = chapterDrafts
          .filter((ch) => ch.enabled)
          .map((ch, idx) => ({
            title: String(ch.title || "").trim() || `Track ${idx + 1}`,
            track_number: Math.max(1, Number(ch.track_number) || idx + 1),
            start_time: ch.start_time,
            end_time: ch.end_time,
          }))
          .sort((a, b) => a.track_number - b.track_number || a.start_time - b.start_time);
        if (!pickedChapters.length) return notify("Select at least one chapter", true);
        const albRaw = String(metaDraft.album || "").trim();
        const splitAlbum =
          albRaw && !["single", "singles", "unknown album"].includes(albRaw.toLowerCase())
            ? albRaw
            : metaDraft.title || probeResult.title || "Album";
        const res = await api("/api/download", {
          method: "POST",
          body: JSON.stringify({
            url: probeResult.url,
            format_choice: selectedFormat,
            raw_title: probeResult.raw_title || probeResult.title,
            title: splitAlbum,
            artist: metaDraft.artist || probeResult.artist,
            album: splitAlbum,
            album_artist: metaDraft.album_artist || metaDraft.artist || probeResult.artist,
            year: metaDraft.year,
            genre: metaDraft.genre,
            thumbnail: probeAi.chosenArtUrl || probeResult.thumbnail,
            fallback_artwork_url: probeAi.chosenArtThumb || probeResult.fallback_artwork_url || probeResult.thumbnail || "",
            chapters: pickedChapters,
            auto_ai_tag: false,
          }),
        });
        if (res.job) setJobs((prev) => [res.job, ...prev]);
        notify(`Downloading & splitting "${splitAlbum}" into ${plural(pickedChapters.length, "track")}`);
      } else {
        const res = await api("/api/download", {
          method: "POST",
          body: JSON.stringify({
            url: probeResult.url,
            format_choice: selectedFormat,
            raw_title: probeResult.raw_title || probeResult.title,
            title: metaDraft.title || probeResult.title,
            artist: metaDraft.artist || probeResult.artist,
            album: metaDraft.album || probeResult.album,
            album_artist: metaDraft.album_artist || metaDraft.artist || probeResult.artist,
            year: metaDraft.year,
            genre: metaDraft.genre,
            track_number: probeResult.track_number || 0,
            thumbnail: probeAi.chosenArtUrl || probeResult.thumbnail,
            fallback_artwork_url: probeAi.chosenArtThumb || probeResult.fallback_artwork_url || probeResult.thumbnail || "",
            auto_ai_tag: needsBackendAi,
          }),
        });
        if (res.job) setJobs((prev) => [res.job, ...prev]);
        notify(`Downloading "${metaDraft.title || probeResult.title}"`);
      }
      probeReqIdRef.current += 1;
      setProbeResult(null);
      setProbeAi(EMPTY_PROBE_AI);
      setSplitChapters(false);
      setChapterDrafts([]);
      setUrlInput("");
    } catch (err) {
      notify(err.message, true);
    }
  }

  const AUDIO_FILE_EXT_RE = /\.(mp3|m4a|mp4|wav|flac|ogg|opus|aac|aiff|aif|wma)$/i;

  async function collectDroppedAudioFiles(dataTransfer) {
    const out = [];
    const seen = new Set();
    const pushFile = (file, relPath = "") => {
      if (!file || !AUDIO_FILE_EXT_RE.test(file.name || "")) return;
      const key = `${relPath || file.name}:${file.size}:${file.lastModified}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ file, relPath: relPath || file.webkitRelativePath || file.name });
    };

    const items = Array.from(dataTransfer?.items || []);
    const entries = items
      .map((it) => (typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null))
      .filter(Boolean);

    if (entries.length) {
      const walk = async (entry, prefix = "") => {
        if (entry.isFile) {
          await new Promise((resolve) => {
            entry.file(
              (f) => {
                pushFile(f, prefix ? `${prefix}/${f.name}` : f.name);
                resolve();
              },
              () => resolve()
            );
          });
        } else if (entry.isDirectory) {
          if (entry.name.startsWith(".") || entry.name === "__MACOSX") return;
          const reader = entry.createReader();
          const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
          let batch = [];
          do {
            batch = await new Promise((resolve) => {
              reader.readEntries(
                (list) => resolve(list || []),
                () => resolve([])
              );
            });
            for (const child of batch) {
              await walk(child, nextPrefix);
            }
          } while (batch.length > 0);
        }
      };
      for (const en of entries) await walk(en, "");
    }

    for (const f of Array.from(dataTransfer?.files || [])) {
      pushFile(f, f.webkitRelativePath || f.name);
    }
    return out;
  }

  function hydrateImportDraft(items) {
    if (!items.length) return;
    const single = items.length === 1;
    const first = items[0];
    const cleanVal = (v, bad) => {
      const s = String(v || "").trim();
      return !s || s.toLowerCase() === bad ? "" : s;
    };
    if (single) {
      const art = cleanVal(first.artist, "unknown artist");
      const aa = cleanVal(first.album_artist, "unknown artist") || splitArtistString(art)[0] || art;
      setImportMeta({
        title: first.title || "",
        artist: art,
        album: cleanVal(first.album, "unknown album"),
        album_artist: aa,
        year: first.year || "",
        genre: first.genre || "",
        artworkUrl: "",
        fallbackArtworkUrl: "",
        artworkBase64: "",
      });
    } else {
      const commonOrEmpty = (getter, bad = "") => {
        const vals = items.map((x) => cleanVal(getter(x), bad)).filter(Boolean);
        if (!vals.length) return "";
        const firstLow = vals[0].toLowerCase();
        return vals.every((v) => v.toLowerCase() === firstLow) ? vals[0] : "";
      };
      const commonArt = commonOrEmpty((x) => x.artist, "unknown artist");
      const commonAlb = commonOrEmpty((x) => x.album, "unknown album");
      const commonAA = commonOrEmpty((x) => x.album_artist, "unknown artist") || splitArtistString(commonArt)[0] || commonArt;
      const commonYear = commonOrEmpty((x) => x.year);
      const commonGenre = commonOrEmpty((x) => x.genre);
      setImportMeta({
        title: "",
        artist: commonArt,
        album: commonAlb,
        album_artist: commonAA,
        year: commonYear,
        genre: commonGenre,
        artworkUrl: "",
        fallbackArtworkUrl: "",
        artworkBase64: "",
      });
    }
    setImportArtQuery("");
    setImportArtResults([]);
  }

  function cancelLocalImport() {
    const bid = importBatch?.batchId;
    importReqIdRef.current += 1;
    importDirtyRef.current = new Set();
    setImportBatch(null);
    setImportSelected({});
    setImportArtResults([]);
    setImportArtQuery("");
    setImportShowArtTools(false);
    setImportAi(EMPTY_IMPORT_AI);
    if (bid) {
      api(`/api/import/stage/${encodeURIComponent(bid)}`, { method: "DELETE" }).catch(() => {});
    }
  }

  async function runImportAiTag(items, hintText = "", forceAllFields = false) {
    if (!items?.length) return;
    const reqId = ++importReqIdRef.current;
    setImportAi((prev) => ({ ...prev, status: "running", userHint: hintText }));
    try {
      const drafts = items.slice(0, 25).map((it) => {
        const folder = pathParentFolder(it.rel_path);
        return {
          id: it.stage_id,
          filename: it.original_filename || it.filename || "",
          folder,
          title: it.title || "",
          artist: it.artist || "",
          album: it.album || "",
          album_artist: it.album_artist || it.artist || "",
          year: it.year || "",
          genre: it.genre || "",
          duration: it.duration || 0,
          has_artwork: Boolean(it.has_artwork),
        };
      });
      const res = await api("/api/metadata/analyze-drafts", {
        method: "POST",
        body: JSON.stringify({
          drafts,
          user_hint: (hintText || "").trim(),
          use_ai: true,
          use_music_db: true,
          fetch_artwork: config?.auto_fetch_artwork !== false,
          always_fetch_artwork: true,
          treat_single_as_unknown: true,
        }),
      });
      if (reqId !== importReqIdRef.current) return;

      const results = res.results || [];
      const dirty = forceAllFields ? new Set() : importDirtyRef.current;
      if (forceAllFields) importDirtyRef.current = new Set();

      const itemTags = {};
      for (const r of results) {
        const sug = r.suggested || {};
        const artCands = r.artwork_candidates || [];
        const bestArt = artCands[0] && artCands[0].score >= 65 ? artCands[0] : null;
        itemTags[r.id] = {
          title: sug.title || "",
          artist: sug.artist && sug.artist !== "Unknown Artist" ? sug.artist : "",
          album: normalizeAiAlbum(sug.album),
          album_artist: sug.album_artist && sug.album_artist !== "Unknown Artist" ? sug.album_artist : "",
          year: sug.year || "",
          genre: sug.genre || "",
          artwork_url: bestArt?.url || "",
          fallback_artwork_url: bestArt?.thumb || "",
        };
      }

      const isSingle = items.length === 1;
      const firstRes = results[0];
      const firstArtCands = firstRes?.artwork_candidates || [];
      const bestArt = firstArtCands[0] && firstArtCands[0].score >= 65 ? firstArtCands[0] : null;

      if (isSingle && firstRes) {
        const t0 = itemTags[items[0].stage_id] || {};
        const shouldAutoPickArt = !dirty.has("artwork") && bestArt && (!items[0].has_artwork || Boolean((hintText || "").trim()));
        setImportMeta((prev) => {
          const nextArt = !dirty.has("artist") && t0.artist ? t0.artist : prev.artist;
          return {
            ...prev,
            title: !dirty.has("title") && t0.title ? t0.title : prev.title,
            artist: nextArt,
            album: !dirty.has("album") && t0.album ? t0.album : prev.album,
            album_artist: !dirty.has("artist") ? t0.album_artist || splitArtistString(nextArt)[0] || nextArt : prev.album_artist,
            year: !dirty.has("year") && t0.year ? t0.year : prev.year,
            genre: !dirty.has("genre") && t0.genre ? t0.genre : prev.genre,
            artworkUrl: shouldAutoPickArt ? bestArt.url : prev.artworkUrl,
            fallbackArtworkUrl: shouldAutoPickArt ? bestArt.thumb || "" : prev.fallbackArtworkUrl,
            artworkBase64: shouldAutoPickArt ? "" : prev.artworkBase64,
          };
        });
      } else if (results.length > 0) {
        // Fill shared fields if every AI-tagged track agrees
        const common = (getter) => {
          const vals = Object.values(itemTags).map(getter).filter(Boolean);
          if (!vals.length) return "";
          const low = vals[0].toLowerCase();
          return vals.every((v) => v.toLowerCase() === low) ? vals[0] : "";
        };
        const commonArtist = common((x) => x.album_artist || x.artist);
        const commonAlbum = common((x) => x.album);
        const commonYear = common((x) => x.year);
        const anyMissingArt = items.some((it) => !it.has_artwork);
        const shouldAutoPickArt = !dirty.has("artwork") && bestArt && (anyMissingArt || Boolean((hintText || "").trim()));
        setImportMeta((prev) => ({
          ...prev,
          artist: !dirty.has("artist") && commonArtist ? commonArtist : prev.artist,
          album: !dirty.has("album") && commonAlbum ? commonAlbum : prev.album,
          album_artist: !dirty.has("artist") && commonArtist ? commonArtist : prev.album_artist,
          year: !dirty.has("year") && commonYear ? commonYear : prev.year,
          artworkUrl: shouldAutoPickArt ? bestArt.url : prev.artworkUrl,
          fallbackArtworkUrl: shouldAutoPickArt ? bestArt.thumb || "" : prev.fallbackArtworkUrl,
        }));
      }

      setImportAi((prev) => ({
        ...prev,
        status: "done",
        provider: res.ai_used ? res.ai_provider : "music-db",
        reason: firstRes?.reason || "",
        candidates: isSingle ? firstRes?.candidates || [] : [],
        selectedCand: 0,
        artCandidates: firstArtCands,
        itemTags,
      }));
    } catch (err) {
      if (reqId !== importReqIdRef.current) return;
      setImportAi((prev) => ({ ...prev, status: "error", reason: err.message }));
    }
  }

  function applyImportCandidate(candIdx) {
    const cand = (importAi.candidates || [])[candIdx];
    if (!cand) return;
    const nextArtist = cand.artist || importMeta.artist;
    setImportAi((prev) => ({ ...prev, selectedCand: candIdx }));
    setImportMeta((prev) => ({
      ...prev,
      title: cand.title || prev.title,
      artist: nextArtist,
      album: normalizeAiAlbum(cand.album) || "Single",
      album_artist: cand.album_artist || splitArtistString(nextArtist)[0] || nextArtist,
      year: cand.year || "",
      genre: cand.genre || "",
    }));
  }

  async function handleStageLocalFiles(entries, { append = false } = {}) {
    const valid = (entries || []).filter((e) => e?.file && AUDIO_FILE_EXT_RE.test(e.file.name || ""));
    if (!valid.length) {
      notify("Drop an audio file (MP3, M4A, WAV, FLAC, AIFF, OGG, OPUS) or a music link", true);
      return;
    }
    if (!online) {
      notify("Companion server is offline — start it before importing files", true);
      return;
    }

    setProbeResult(null);
    let activeBatchId = append && importBatch?.batchId ? importBatch.batchId : null;
    const existingItems = append && importBatch?.items?.length ? [...importBatch.items] : [];
    if (!append && importBatch?.batchId) {
      api(`/api/import/stage/${encodeURIComponent(importBatch.batchId)}`, { method: "DELETE" }).catch(() => {});
    }

    setImportBatch({
      batchId: activeBatchId,
      items: existingItems,
      uploading: true,
      uploadDone: 0,
      uploadTotal: valid.length,
      formatChoice: importBatch?.formatChoice || "keep_original",
      committing: false,
    });

    const newlyStaged = [];
    let failed = 0;

    for (let i = 0; i < valid.length; i++) {
      const { file, relPath } = valid[i];
      try {
        const qs = new URLSearchParams({ filename: file.name });
        if (activeBatchId) qs.set("batch_id", activeBatchId);
        if (relPath) qs.set("rel_path", relPath);
        const resp = await fetch(`${API_BASE}/api/import/stage?${qs.toString()}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data.ok === false) {
          throw new Error(data.error || `Failed to read ${file.name}`);
        }
        if (!activeBatchId && data.batch_id) activeBatchId = data.batch_id;
        if (data.item) newlyStaged.push(data.item);
      } catch (err) {
        failed++;
        console.warn("[LocalVault] Stage file error:", file.name, err);
      }
      setImportBatch((prev) =>
        prev ? { ...prev, batchId: activeBatchId, uploadDone: i + 1, items: [...existingItems, ...newlyStaged] } : prev
      );
    }

    const allItems = [...existingItems, ...newlyStaged];
    if (!allItems.length) {
      setImportBatch(null);
      notify("Could not read dropped audio files", true);
      return;
    }

    const needsSpotifyConvert = allItems.some((it) => !it.spotify_compatible && it.ext !== "wav");
    const defaultFmt = append && importBatch?.formatChoice ? importBatch.formatChoice : needsSpotifyConvert ? "m4a" : "keep_original";

    setImportBatch({
      batchId: activeBatchId,
      items: allItems,
      uploading: false,
      uploadDone: valid.length,
      uploadTotal: valid.length,
      formatChoice: defaultFmt,
      committing: false,
    });
    setImportSelected((prev) => {
      const next = append ? { ...prev } : {};
      for (const it of allItems) next[it.stage_id] = true;
      return next;
    });
    hydrateImportDraft(allItems);
    importDirtyRef.current = new Set();
    setImportAi(EMPTY_IMPORT_AI);
    runImportAiTag(allItems, "", false);
    if (failed > 0) {
      notify(`Loaded ${plural(newlyStaged.length, "file")} (${failed} skipped)`, true);
    }
  }

  async function handleImportArtSearch() {
    const q = (importArtQuery || `${importMeta.artist} ${importMeta.album || importMeta.title}`).trim();
    if (!q) return;
    setImportSearchingArt(true);
    try {
      const qs = new URLSearchParams({
        q,
        title: importMeta.title || "",
        artist: importMeta.artist || "",
        album: importMeta.album || "",
        manual: "1",
        limit: "6",
      });
      const res = await api(`/api/artwork/search?${qs.toString()}`);
      setImportArtResults(res.results || []);
      if (!(res.results || []).length) notify("No matching cover art found");
    } catch (err) {
      notify(err.message, true);
    } finally {
      setImportSearchingArt(false);
    }
  }

  function handleImportArtFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportMeta((m) => ({ ...m, artworkBase64: String(reader.result || ""), artworkUrl: "", fallbackArtworkUrl: "" }));
    };
    reader.readAsDataURL(f);
    e.target.value = "";
  }

  async function handleCommitLocalImport() {
    if (!importBatch?.batchId || importBatch.committing) return;
    const picked = (importBatch.items || []).filter((it) => importSelected[it.stage_id]);
    if (!picked.length) return notify("Select at least one track to import", true);

    const isSingle = importBatch.items.length === 1;
    const needsBackendAi = importAi.status !== "done" && importDirtyRef.current.size === 0;
    setImportBatch((prev) => (prev ? { ...prev, committing: true } : prev));
    try {
      const payloadItems = picked.map((it) => {
        const aiT = importAi.itemTags?.[it.stage_id] || {};
        const tags = {};
        if (isSingle) {
          if (importMeta.title.trim()) tags.title = importMeta.title.trim();
          if (importMeta.artist.trim()) tags.artist = importMeta.artist.trim();
          if (importMeta.album.trim()) tags.album = importMeta.album.trim();
          const aa = (importMeta.album_artist || splitArtistString(importMeta.artist)[0] || importMeta.artist || "").trim();
          if (aa) tags.album_artist = aa;
          if (importMeta.year.trim()) tags.year = importMeta.year.trim();
          if (importMeta.genre.trim()) tags.genre = importMeta.genre.trim();
        } else {
          // Multi-file import: apply per-track AI tags first, then any explicit shared user overrides
          if (aiT.title) tags.title = aiT.title;
          if (importMeta.artist.trim()) tags.artist = importMeta.artist.trim();
          else if (aiT.artist) tags.artist = aiT.artist;
          if (importMeta.album.trim()) tags.album = importMeta.album.trim();
          else if (aiT.album) tags.album = aiT.album;
          if (importMeta.album_artist.trim()) tags.album_artist = importMeta.album_artist.trim();
          else if (aiT.album_artist) tags.album_artist = aiT.album_artist;
          if (importMeta.year.trim()) tags.year = importMeta.year.trim();
          else if (aiT.year) tags.year = aiT.year;
          if (importMeta.genre.trim()) tags.genre = importMeta.genre.trim();
          else if (aiT.genre) tags.genre = aiT.genre;
        }
        const entry = { stage_id: it.stage_id, tags };
        if (importMeta.artworkBase64) entry.artwork_base64 = importMeta.artworkBase64;
        else if (importMeta.artworkUrl.trim()) {
          entry.artwork_url = importMeta.artworkUrl.trim();
          if (importMeta.fallbackArtworkUrl) entry.fallback_artwork_url = importMeta.fallbackArtworkUrl;
        } else if (!isSingle && !it.has_artwork && aiT.artwork_url) {
          entry.artwork_url = aiT.artwork_url;
          if (aiT.fallback_artwork_url) entry.fallback_artwork_url = aiT.fallback_artwork_url;
        }
        return entry;
      });

      const res = await api("/api/import/commit", {
        method: "POST",
        body: JSON.stringify({
          batch_id: importBatch.batchId,
          format_choice: importBatch.formatChoice || "keep_original",
          auto_ai_tag: needsBackendAi,
          items: payloadItems,
        }),
      });
      importReqIdRef.current += 1;
      setImportBatch(null);
      setImportSelected({});
      setImportArtResults([]);
      setImportArtQuery("");
      setImportShowArtTools(false);
      setImportAi(EMPTY_IMPORT_AI);
      const count = res.imported_count || payloadItems.length;
      const firstTitle = isSingle ? importMeta.title || picked[0]?.title : null;
      notify(firstTitle ? `Imported "${firstTitle}" into SpotiVault` : `Imported ${plural(count, "track")} into SpotiVault`);
      if ((res.errors || []).length) {
        notify(`${res.errors.length} file(s) had import errors`, true);
      }
      refreshLibrary(false);
    } catch (err) {
      notify(`Import failed: ${err.message}`, true);
      setImportBatch((prev) => (prev ? { ...prev, committing: false } : prev));
    }
  }

  function detectDragKind(e) {
    const types = Array.from(e.dataTransfer?.types || []);
    if (types.includes("Files")) return "file";
    if (types.includes("text/uri-list") || types.includes("text/plain")) return "url";
    return null;
  }

  function handleZoneDragEnter(e) {
    e.preventDefault();
    e.stopPropagation();
    dropDepthRef.current += 1;
    setIsDragOver(true);
    setDragKind(detectDragKind(e) || "file");
  }

  function handleZoneDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (!isDragOver) setIsDragOver(true);
    if (!dragKind) setDragKind(detectDragKind(e) || "file");
  }

  function handleZoneDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    dropDepthRef.current = Math.max(0, dropDepthRef.current - 1);
    if (dropDepthRef.current === 0) {
      setIsDragOver(false);
      setDragKind(null);
    }
  }

  async function handleDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    dropDepthRef.current = 0;
    setIsDragOver(false);
    setDragKind(null);

    // 1. Check for dropped local music file(s) or folder(s) first
    const hasFiles =
      (e.dataTransfer?.files && e.dataTransfer.files.length > 0) ||
      Array.from(e.dataTransfer?.types || []).includes("Files");
    if (hasFiles) {
      const audioEntries = await collectDroppedAudioFiles(e.dataTransfer);
      if (audioEntries.length > 0) {
        await handleStageLocalFiles(audioEntries, { append: false });
        return;
      }
    }

    // 2. Otherwise inspect dropped music link (YouTube, SoundCloud, Bandcamp, etc.)
    const dropped = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain") || "";
    const match = dropped.match(/https?:\/\/[^\s]+/i);
    if (match) {
      cancelLocalImport();
      setUrlInput(match[0]);
      handleProbe(match[0]);
    } else {
      notify("Drop an audio file (MP3, M4A, WAV, FLAC, AIFF, OGG, OPUS) or a music link", true);
    }
  }

  function renderImportCard() {
    if (!importBatch) return null;
    const items = importBatch.items || [];
    const isSingle = items.length === 1;
    const first = items[0] || {};
    const selectedCount = items.filter((it) => importSelected[it.stage_id]).length;
    const totalDuration = items.reduce((acc, it) => acc + (it.duration || 0), 0);
    const allNative = items.length > 0 && items.every((it) => it.spotify_compatible);
    const anyNonNative = items.some((it) => !it.spotify_compatible);
    const extSet = Array.from(new Set(items.map((it) => (it.ext || "").toUpperCase()).filter(Boolean)));
    const extLabel = extSet.join(" / ") || "AUDIO";
    const embeddedArtUrl = items.find((it) => it.artwork_url)?.artwork_url
      ? `${API_BASE}${items.find((it) => it.artwork_url).artwork_url}`
      : null;
    const previewArt = importMeta.artworkBase64 || importMeta.artworkUrl || embeddedArtUrl;

    const formatOptions = [
      {
        value: "keep_original",
        label: isSingle
          ? `Keep Original (${(first.ext || "").toUpperCase()}${first.bitrate ? ` · ${first.bitrate}k` : ""})`
          : `Keep Original (${extLabel})`,
        sub: allNative
          ? "Zero re-encoding — copies directly into Spotify Local Files"
          : "Untouched source audio (WAV plays on Desktop; FLAC/OGG/OPUS need M4A)",
      },
      {
        value: "m4a",
        label: "Best for Spotify (M4A · AAC 256k)",
        sub: "Universal Spotify compatibility with embedded square cover art",
      },
      {
        value: "mp3",
        label: "MP3 (320 kbps)",
        sub: "Maximum compatibility across every player and device",
      },
      ...(anyNonNative
        ? [
            {
              value: "keep_and_m4a",
              label: "Keep Original + Spotify M4A",
              sub: "Archives original lossless file alongside a Spotify-ready M4A copy",
            },
          ]
        : []),
    ];

    const artChoices = importArtResults.length > 0 ? importArtResults : importAi.artCandidates || [];

    return h(
      "div",
      { className: "lv-probe-card" },
      importBatch.uploading &&
        h(
          "div",
          { style: { padding: "6px 0" } },
          h("div", { style: { fontSize: 14, fontWeight: 600 } }, `Inspecting audio (${importBatch.uploadDone} / ${importBatch.uploadTotal})…`),
          h(
            "div",
            { className: "lv-progress-bar", style: { marginTop: 8 } },
            h("div", {
              className: "lv-progress-fill",
              style: { width: `${Math.round((importBatch.uploadDone / Math.max(1, importBatch.uploadTotal)) * 100)}%` },
            })
          )
        ),

      !importBatch.uploading &&
        items.length > 0 &&
        h(
          React.Fragment,
          null,
          h(
            "div",
            { className: "lv-probe-top" },
            h(
              "div",
              { className: "lv-probe-art", style: { overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" } },
              h(SafeArt, { src: previewArt, iconName: "music", iconSize: 34 })
            ),
            h(
              "div",
              { style: { minWidth: 0 } },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 4 } },
                h(
                  "span",
                  { style: { fontSize: 12, color: "var(--lv-subtext)" } },
                  isSingle
                    ? `${(first.ext || "").toUpperCase()}${first.bitrate ? ` · ${first.bitrate} kbps` : ""} · ${formatDuration(first.duration)} · ${formatSize(first.size)}`
                    : `${plural(items.length, "file")} · ${extLabel} · ${formatDuration(totalDuration)}`
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "lv-btn lv-btn-sm lv-btn-ghost",
                    onClick: () => {
                      if (fileInputRef.current) {
                        fileInputRef.current.dataset.mode = "append";
                        fileInputRef.current.click();
                      }
                    },
                  },
                  h(Icon, { name: "plus", size: 13 }),
                  "Add Files"
                )
              ),
              h(
                "h3",
                { className: "lv-truncate", style: { margin: "0 0 3px", fontSize: 20, fontWeight: 700 } },
                isSingle ? importMeta.title || first.title || first.original_filename : importMeta.album || `${plural(items.length, "Track")} Ready to Import`
              ),
              h(
                "div",
                { className: "lv-truncate", style: { fontSize: 13, color: "var(--lv-subtext)" } },
                isSingle ? importMeta.artist || first.artist || "Unknown Artist" : importMeta.artist || "Per-track tags & AI cleanup ready"
              ),
              h(
                "div",
                { className: "lv-add-meta-row" },
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: 1, minWidth: 200 } },
                  h("span", { style: { fontSize: 12, color: "var(--lv-subtext)" } }, "Format"),
                  h(GlassSelect, {
                    value: importBatch.formatChoice || "keep_original",
                    options: formatOptions,
                    onChange: (val) => setImportBatch((prev) => (prev ? { ...prev, formatChoice: val } : prev)),
                    style: { width: "auto", minWidth: 210, height: 32, fontSize: 12.5 },
                  })
                ),
                h(
                  "span",
                  { style: { fontSize: 12, fontWeight: 500, color: allNative ? "var(--lv-success)" : "var(--lv-subtext)" } },
                  allNative ? "Spotify Native" : "M4A conversion ready"
                )
              )
            )
          ),

          // Compact inline AI auto-tagging status & optional hint refinement
          h(
            "div",
            { className: "lv-ai-status-bar" },
            h(
              "div",
              { className: `lv-ai-status-pill ${importAi.status === "done" ? "ready" : ""}` },
              h(Icon, { name: "sparkles", size: 13 }),
              importAi.status === "running"
                ? "AI tagging metadata & artwork…"
                : importAi.status === "done"
                ? `AI tagged${importAi.provider && importAi.provider !== "music-db" ? ` · ${importAi.provider}` : ""}${importAi.reason ? ` — ${importAi.reason}` : ""}`
                : importAi.status === "error"
                ? "AI tag unavailable — using file tags"
                : "Metadata"
            ),
            h(
              "div",
              { style: { display: "flex", alignItems: "center", gap: 4 } },
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm lv-btn-ghost",
                  onClick: () => setImportShowArtTools((v) => !v),
                },
                h(Icon, { name: "image", size: 12 }),
                importShowArtTools ? "Hide Art" : "Artwork"
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm lv-btn-ghost",
                  disabled: importAi.status === "running",
                  onClick: () => setImportAi((prev) => ({ ...prev, showHint: !prev.showHint })),
                },
                h(Icon, { name: "sparkles", size: 12 }),
                importAi.showHint ? "Hide Hint" : "Refine AI"
              )
            )
          ),

          importAi.showHint &&
            h(
              "div",
              { className: "lv-hint-box" },
              h("input", {
                className: "lv-input",
                style: { flex: 1, height: 32, fontSize: 12.5 },
                placeholder: 'Hint for AI — e.g. "Kanye West Yandhi leak (2018)"…',
                value: importAi.userHint,
                onChange: (e) => setImportAi((prev) => ({ ...prev, userHint: e.target.value })),
                onKeyDown: (e) => e.key === "Enter" && importAi.status !== "running" && runImportAiTag(items, importAi.userHint, true),
              }),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm lv-btn-primary",
                  disabled: importAi.status === "running",
                  onClick: () => runImportAiTag(items, importAi.userHint, true),
                },
                importAi.status === "running" ? "Tagging…" : "Re-tag"
              )
            ),

          isSingle &&
            (importAi.candidates || []).length > 1 &&
            h(
              "div",
              { className: "lv-rank-pills", style: { marginTop: 0, marginBottom: 10 } },
              importAi.candidates.map((cand, cIdx) =>
                h(
                  "button",
                  {
                    key: `imp-c-${cIdx}`,
                    type: "button",
                    className: `lv-rank-pill ${importAi.selectedCand === cIdx ? "active" : ""}`,
                    title: cand.reason || cand.label,
                    onClick: () => applyImportCandidate(cIdx),
                  },
                  h("span", { className: "lv-rank-num" }, `#${cand.rank || cIdx + 1}`),
                  h("span", null, cand.label || `${cand.artist} · ${cand.album}`)
                )
              )
            ),

          // Compact Cover Art Strip (shown when AI found art or user opened Artwork tools)
          (artChoices.length > 0 || importShowArtTools) &&
            h(
              "div",
              { style: { marginBottom: 12 } },
              importShowArtTools &&
                h(
                  "div",
                  { style: { display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 8 } },
                  h("input", {
                    className: "lv-input",
                    style: { flex: 1, minWidth: 170, height: 32, fontSize: 12.5 },
                    placeholder: "Search cover art…",
                    value: importArtQuery,
                    onChange: (e) => setImportArtQuery(e.target.value),
                    onKeyDown: (e) => e.key === "Enter" && handleImportArtSearch(),
                  }),
                  h(
                    "button",
                    { type: "button", className: "lv-btn lv-btn-sm", disabled: importSearchingArt, onClick: handleImportArtSearch },
                    importSearchingArt ? "Searching…" : "Search"
                  ),
                  h(
                    "label",
                    { className: "lv-btn lv-btn-sm", style: { cursor: "pointer" } },
                    importMeta.artworkBase64 ? "Uploaded ✓" : "Upload",
                    h("input", { type: "file", accept: "image/*", style: { display: "none" }, onChange: handleImportArtFile })
                  )
                ),
              (embeddedArtUrl || artChoices.length > 0) &&
                h(
                  "div",
                  { className: "lv-art-strip-compact" },
                  embeddedArtUrl &&
                    h(
                      "button",
                      {
                        type: "button",
                        className: `lv-art-thumb-btn ${!importMeta.artworkUrl && !importMeta.artworkBase64 ? "selected" : ""}`,
                        title: "Keep file's embedded artwork",
                        onClick: () => {
                          importDirtyRef.current.add("artwork");
                          setImportMeta((m) => ({ ...m, artworkUrl: "", fallbackArtworkUrl: "", artworkBase64: "" }));
                        },
                      },
                      h("img", { src: embeddedArtUrl, alt: "Embedded" }),
                      h("span", { className: "lv-art-thumb-tag" }, "File")
                    ),
                  artChoices.slice(0, 6).map((a, idx) =>
                    h(
                      "button",
                      {
                        key: a.url,
                        type: "button",
                        className: `lv-art-thumb-btn ${importMeta.artworkUrl === a.url ? "selected" : ""}`,
                        title: `${a.album || a.title || a.label} (${a.source || "Web"})`,
                        onClick: () => {
                          importDirtyRef.current.add("artwork");
                          setImportMeta((m) => ({
                            ...m,
                            artworkUrl: a.url,
                            fallbackArtworkUrl: a.thumb || "",
                            artworkBase64: "",
                          }));
                        },
                      },
                      h("img", { src: a.thumb || a.url, alt: a.album || a.title || `Art ${idx + 1}` }),
                      h("span", { className: "lv-art-thumb-tag" }, `#${a.rank || idx + 1}`)
                    )
                  )
                )
            ),

          h(
            "div",
            { className: "lv-form-grid" },
            isSingle &&
              h(
                "div",
                { className: "lv-field" },
                h("label", null, "Title"),
                h("input", {
                  className: "lv-input",
                  value: importMeta.title,
                  onChange: (e) => {
                    importDirtyRef.current.add("title");
                    setImportMeta({ ...importMeta, title: e.target.value });
                  },
                })
              ),
            h(
              "div",
              { className: "lv-field" },
              h("label", null, "Artists"),
              h(MultiArtistCombobox, {
                value: importMeta.artist,
                onChange: (val) => {
                  importDirtyRef.current.add("artist");
                  const firstArt = splitArtistString(val)[0] || val;
                  setImportMeta({ ...importMeta, artist: val, album_artist: isSingle ? firstArt : importMeta.album_artist || firstArt });
                },
                options: artistOptionsForProbe,
                placeholder: isSingle ? "Pick or type artists…" : "Override artists (optional)…",
              })
            ),
            h(
              "div",
              { className: "lv-field" },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 } },
                h("label", { style: { marginBottom: 0 } }, "Album"),
                h(
                  "button",
                  {
                    type: "button",
                    className: `lv-pill ${["single", "singles"].includes((importMeta.album || "").trim().toLowerCase()) ? "active" : ""}`,
                    style: { height: 21, padding: "0 8px", fontSize: 10.5 },
                    onClick: () => {
                      importDirtyRef.current.add("album");
                      setImportMeta({
                        ...importMeta,
                        album: ["single", "singles"].includes((importMeta.album || "").trim().toLowerCase()) ? "" : "Single",
                      });
                    },
                  },
                  ["single", "singles"].includes((importMeta.album || "").trim().toLowerCase()) ? "Single ✓" : "Single"
                )
              ),
              h(SearchableCombobox, {
                value: importMeta.album,
                onChange: (val) => {
                  importDirtyRef.current.add("album");
                  setImportMeta({ ...importMeta, album: val });
                },
                options: albumOptionsForProbe,
                placeholder: isSingle ? "Pick album or mark Single…" : "Shared album (optional)…",
                iconName: "album",
              })
            ),
            h(
              "div",
              { className: "lv-field" },
              h("label", null, "Year"),
              h("input", {
                className: "lv-input",
                placeholder: isSingle ? "2026" : "Keep existing",
                value: importMeta.year,
                onChange: (e) => {
                  importDirtyRef.current.add("year");
                  setImportMeta({ ...importMeta, year: e.target.value });
                },
              })
            )
          ),

          !isSingle &&
            h(
              "div",
              { style: { marginBottom: 14 } },
              h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 } },
                h("span", { style: { fontSize: 12, color: "var(--lv-subtext)" } }, `${selectedCount} of ${items.length} selected`),
                h(
                  "div",
                  { style: { display: "flex", gap: 6 } },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "lv-btn lv-btn-sm lv-btn-ghost",
                      onClick: () => {
                        const all = {};
                        for (const it of items) all[it.stage_id] = true;
                        setImportSelected(all);
                      },
                    },
                    "Select All"
                  ),
                  h("button", { type: "button", className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => setImportSelected({}) }, "Clear")
                )
              ),
              h(
                "div",
                { className: "lv-playlist-entries" },
                items.map((it, idx) => {
                  const aiT = importAi.itemTags?.[it.stage_id];
                  return h(
                    "label",
                    { key: it.stage_id, className: "lv-playlist-row", style: { cursor: "pointer" } },
                    h("input", {
                      type: "checkbox",
                      checked: Boolean(importSelected[it.stage_id]),
                      onChange: (e) => setImportSelected({ ...importSelected, [it.stage_id]: e.target.checked }),
                    }),
                    h("span", { style: { width: 22, color: "var(--lv-subtext)", fontSize: 12 } }, idx + 1),
                    h("span", { className: "lv-truncate", style: { flex: 1, fontWeight: 500 } }, aiT?.title || it.title || it.original_filename),
                    h("span", { className: "lv-truncate", style: { color: "var(--lv-subtext)", maxWidth: 180 } }, aiT?.artist || it.artist || "Unknown Artist"),
                    h("span", { style: { color: "var(--lv-subtext)", fontSize: 11, fontVariantNumeric: "tabular-nums" } }, `${(it.ext || "").toUpperCase()}${it.bitrate ? ` · ${it.bitrate}k` : ""}`),
                    h("span", { style: { color: "var(--lv-subtext)", fontSize: 12, fontVariantNumeric: "tabular-nums" } }, formatDuration(it.duration))
                  );
                })
              )
            ),

          h(
            "div",
            { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
            h("button", { type: "button", className: "lv-btn lv-btn-ghost", disabled: importBatch.committing, onClick: cancelLocalImport }, "Cancel"),
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-primary",
                disabled: importBatch.committing || selectedCount === 0,
                onClick: handleCommitLocalImport,
              },
              h(Icon, { name: "upload", size: 14 }),
              importBatch.committing
                ? "Importing…"
                : isSingle
                ? "Import to Library"
                : `Import ${plural(selectedCount, "Track")}`
            )
          )
        )
    );
  }

  function renderDownloadTab() {
    const probeFormatOptions = (probeResult?.format_options || []).map((opt) => ({
      value: opt.id,
      label: opt.label,
      sub: opt.description,
    }));
    const probePreviewArt = probeAi.chosenArtUrl || probeResult?.thumbnail || null;

    return h(
      "div",
      {
        onDragOver: (e) => {
          if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
            e.preventDefault();
          }
        },
        onDrop: (e) => {
          if (e.target?.closest?.(".lv-dropzone")) return;
          if (e.dataTransfer?.files?.length) handleDrop(e);
        },
      },
      h("input", {
        ref: fileInputRef,
        type: "file",
        multiple: true,
        accept: "audio/*,.mp3,.m4a,.mp4,.wav,.flac,.ogg,.opus,.aac,.aiff,.aif,.wma",
        style: { display: "none" },
        onChange: async (e) => {
          const list = Array.from(e.target.files || []).map((f) => ({ file: f, relPath: f.webkitRelativePath || f.name }));
          const append = e.target.dataset.mode === "append";
          e.target.dataset.mode = "";
          e.target.value = "";
          if (list.length) await handleStageLocalFiles(list, { append });
        },
      }),
      h(
        "button",
        {
          type: "button",
          className: "lv-btn lv-btn-sm lv-btn-ghost",
          style: { marginBottom: 14 },
          onClick: () => navigateVault({ tab: "tracks" }),
        },
        h(Icon, { name: "back", size: 14 }),
        "Library"
      ),
      h(
        "div",
        {
          className: `lv-dropzone ${isDragOver ? "dragover" : ""}`,
          onDragEnter: handleZoneDragEnter,
          onDragOver: handleZoneDragOver,
          onDragLeave: handleZoneDragLeave,
          onDrop: handleDrop,
        },
        h(
          "h2",
          { className: "lv-drop-title" },
          isDragOver ? (dragKind === "file" ? "Drop Audio Files to Import" : "Drop Link to Inspect") : "Add Music"
        ),
        h(
          "p",
          { className: "lv-drop-sub" },
          "Search by song, artist, or album, paste any music link, or drop audio files — tags and cover art clean automatically."
        ),
        h(
          "div",
          { className: "lv-url-bar" },
          h("input", {
            className: "lv-input",
            placeholder: "Search tracks/albums or paste YouTube, Qobuz, Tidal, Apple Music, Deezer, SoundCloud URL…",
            value: urlInput,
            onChange: (e) => setUrlInput(e.target.value),
            onKeyDown: (e) => e.key === "Enter" && handleInputSubmit(),
          }),
          h(
            "button",
            {
              className: "lv-btn lv-btn-primary",
              disabled: !online || probing || searching || !urlInput.trim(),
              onClick: () => handleInputSubmit(),
            },
            probing
              ? "Inspecting…"
              : searching
              ? "Searching…"
              : looksLikeMusicUrl(urlInput)
              ? "Inspect"
              : "Search"
          )
        ),
        clipboardUrl &&
          clipboardUrl !== urlInput.trim() &&
          h(
            "div",
            { className: "lv-clipboard-chip" },
            h(Icon, { name: "link", size: 12 }),
            h("span", { className: "lv-truncate", style: { maxWidth: 360 } }, `Clipboard: ${clipboardUrl.replace(/^https?:\/\/(?:www\.)?/i, "")}`),
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-sm lv-btn-primary",
                style: { height: 24, padding: "0 10px", fontSize: 11.5 },
                onClick: () => {
                  const u = clipboardUrl;
                  dismissedClipRef.current = u;
                  setClipboardUrl("");
                  setUrlInput(u);
                  handleProbe(u);
                },
              },
              "Inspect"
            ),
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-icon",
                style: { width: 22, height: 22 },
                title: "Dismiss",
                onClick: () => {
                  dismissedClipRef.current = clipboardUrl;
                  setClipboardUrl("");
                },
              },
              h(Icon, { name: "close", size: 11 })
            )
          ),
        h(
          "div",
          { className: "lv-drop-footer" },
          h(
            "button",
            {
              type: "button",
              className: "lv-btn lv-btn-sm lv-btn-ghost",
              disabled: !online || Boolean(importBatch?.uploading),
              onClick: () => {
                if (fileInputRef.current) {
                  fileInputRef.current.dataset.mode = "";
                  fileInputRef.current.click();
                }
              },
            },
            h(Icon, { name: "upload", size: 13 }),
            "Choose Audio Files…"
          )
        )
      ),

      // Inline Search Results (Catalog, YouTube, SoundCloud)
      searchResults &&
        !probeResult &&
        h(
          "div",
          { className: "lv-search-results-card" },
          h(
            "div",
            { className: "lv-search-results-head" },
            h(
              "div",
              { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
              h("span", { style: { fontWeight: 600, fontSize: 13.5 } }, `Results for "${searchResults.query}"`),
              h(
                "div",
                { className: "lv-chip-nav" },
                [
                  { id: "all", label: `All (${searchResults.results.length})` },
                  { id: "catalog", label: `Catalog (${searchResults.counts?.catalog || 0})` },
                  { id: "youtube", label: `YouTube (${searchResults.counts?.youtube || 0})` },
                  { id: "soundcloud", label: `SoundCloud (${searchResults.counts?.soundcloud || 0})` },
                ].map((tabItem) =>
                  h(
                    "button",
                    {
                      key: tabItem.id,
                      type: "button",
                      className: `lv-chip ${searchSource === tabItem.id ? "selected" : ""}`,
                      onClick: () => setSearchSource(tabItem.id),
                    },
                    tabItem.label
                  )
                )
              )
            ),
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-icon",
                title: "Close results",
                onClick: () => setSearchResults(null),
              },
              h(Icon, { name: "close", size: 13 })
            )
          ),
          (() => {
            const visibleResults =
              searchSource === "all"
                ? searchResults.results
                : searchResults.results.filter((r) => r.source === searchSource);
            if (!visibleResults.length) {
              return h("div", { style: { padding: "20px 12px", textAlign: "center", fontSize: 13, color: "var(--lv-subtext)" } }, "No results in this source.");
            }
            return h(
              "div",
              { className: "lv-search-results-list" },
              visibleResults.map((item) =>
                h(
                  "div",
                  {
                    key: item.id,
                    className: "lv-search-result-row",
                    onClick: () => {
                      setUrlInput(item.url);
                      handleProbe(item.url);
                    },
                  },
                  h(
                    "div",
                    { className: "lv-track-thumb", style: { width: 44, height: 44, flexShrink: 0 } },
                    h(SafeArt, { src: item.thumbnail, iconName: item.kind === "album" ? "album" : "music", iconSize: 18 })
                  ),
                  h(
                    "div",
                    { style: { flex: 1, minWidth: 0 } },
                    h(
                      "div",
                      { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } },
                      h("span", { className: "lv-truncate", style: { fontWeight: 600, fontSize: 13.5 } }, item.title),
                      h("span", { className: `lv-result-kind-badge ${item.kind}` }, item.kind === "album" ? `Album${item.track_count ? ` · ${item.track_count}` : ""}` : "Single")
                    ),
                    h(
                      "div",
                      { className: "lv-truncate", style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 2 } },
                      `${item.artist}${item.album && item.kind !== "album" ? ` · ${item.album}` : ""}${item.year ? ` · ${item.year}` : ""} · ${item.source_label}`
                    )
                  ),
                  item.duration > 0 &&
                    h("span", { style: { fontSize: 12, color: "var(--lv-subtext)", fontVariantNumeric: "tabular-nums" } }, formatDuration(item.duration)),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "lv-btn lv-btn-sm lv-btn-soft",
                      disabled: probing,
                      onClick: (e) => {
                        e.stopPropagation();
                        setUrlInput(item.url);
                        handleProbe(item.url);
                      },
                    },
                    "Inspect"
                  )
                )
              )
            );
          })()
        ),

      renderImportCard(),

      probeResult &&
        h(
          "div",
          { className: "lv-probe-card" },
          h(
            "div",
            { className: "lv-probe-top" },
            h(
              "div",
              { className: "lv-probe-art", style: { overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" } },
              h(SafeArt, { src: probePreviewArt, iconSize: 34 })
            ),
            h(
              "div",
              { style: { minWidth: 0 } },
              h(
                "div",
                { style: { fontSize: 12, color: "var(--lv-subtext)", marginBottom: 4 } },
                `${probeResult.extractor || "Web"} · ${probeResult.kind === "playlist" ? plural(probeResult.track_count, "track") : formatDuration(probeResult.duration)}${probeResult.best_source?.label ? ` · ${probeResult.best_source.label}` : ""}`
              ),
              h("h3", { className: "lv-truncate", style: { margin: "0 0 3px", fontSize: 20, fontWeight: 700 } }, metaDraft.title || probeResult.title),
              h("div", { className: "lv-truncate", style: { fontSize: 13, color: "var(--lv-subtext)" } }, metaDraft.artist || probeResult.artist),
              h(
                "div",
                { className: "lv-add-meta-row" },
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: 1, minWidth: 200 } },
                  h("span", { style: { fontSize: 12, color: "var(--lv-subtext)" } }, "Format"),
                  h(GlassSelect, {
                    value: selectedFormat,
                    options: probeFormatOptions,
                    onChange: setSelectedFormat,
                    style: { width: "auto", minWidth: 220, height: 32, fontSize: 12.5 },
                  })
                ),
                h(
                  "span",
                  { style: { fontSize: 12, fontWeight: 500, color: probeResult.best_source?.spotify_native ? "var(--lv-success)" : "var(--lv-subtext)" } },
                  probeResult.best_source?.spotify_native ? "Spotify Native" : "Auto-packaged for Spotify"
                )
              )
            )
          ),

          // Inline AI Auto-Tag status & optional hint
          h(
            "div",
            { className: "lv-ai-status-bar" },
            h(
              "div",
              { className: `lv-ai-status-pill ${probeAi.status === "done" ? "ready" : ""}` },
              h(Icon, { name: "sparkles", size: 13 }),
              probeAi.status === "running"
                ? "AI tagging metadata & cover art…"
                : probeAi.status === "done"
                ? `AI tagged${probeAi.provider && probeAi.provider !== "music-db" ? ` · ${probeAi.provider}` : ""}${probeAi.reason ? ` — ${probeAi.reason}` : ""}`
                : probeAi.status === "error"
                ? "AI tag unavailable — using source tags"
                : "Tags"
            ),
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-sm lv-btn-ghost",
                disabled: probeAi.status === "running",
                onClick: () => setProbeAi((prev) => ({ ...prev, showHint: !prev.showHint })),
              },
              h(Icon, { name: "sparkles", size: 12 }),
              probeAi.showHint ? "Hide Hint" : "Refine AI"
            )
          ),

          probeAi.showHint &&
            h(
              "div",
              { className: "lv-hint-box" },
              h("input", {
                className: "lv-input",
                style: { flex: 1, height: 32, fontSize: 12.5 },
                placeholder: 'Hint for AI — e.g. "Kanye West Bully (2025)" or "Playboi Carti WLR V1"…',
                value: probeAi.userHint,
                onChange: (e) => setProbeAi((prev) => ({ ...prev, userHint: e.target.value })),
                onKeyDown: (e) => e.key === "Enter" && probeAi.status !== "running" && runProbeAiTag(probeResult, probeAi.userHint, true),
              }),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm lv-btn-primary",
                  disabled: probeAi.status === "running",
                  onClick: () => runProbeAiTag(probeResult, probeAi.userHint, true),
                },
                probeAi.status === "running" ? "Tagging…" : "Re-tag"
              )
            ),

          probeResult.kind !== "playlist" &&
            (probeAi.candidates || []).length > 1 &&
            h(
              "div",
              { className: "lv-rank-pills", style: { marginTop: 0, marginBottom: 10 } },
              probeAi.candidates.map((cand, cIdx) =>
                h(
                  "button",
                  {
                    key: `probe-c-${cIdx}`,
                    type: "button",
                    className: `lv-rank-pill ${probeAi.selectedCand === cIdx ? "active" : ""}`,
                    title: cand.reason || cand.label,
                    onClick: () => applyProbeCandidate(cIdx),
                  },
                  h("span", { className: "lv-rank-num" }, `#${cand.rank || cIdx + 1}`),
                  h("span", null, cand.label || `${cand.artist} · ${cand.album}`)
                )
              )
            ),

          // Compact cover art picker strip (Source thumbnail + AI ranked covers)
          (probeAi.artCandidates || []).length > 0 &&
            h(
              "div",
              { className: "lv-art-strip-compact" },
              probeResult.thumbnail &&
                h(
                  "button",
                  {
                    type: "button",
                    className: `lv-art-thumb-btn ${!probeAi.chosenArtUrl ? "selected" : ""}`,
                    title: "Use source thumbnail",
                    onClick: () => {
                      probeDirtyRef.current.add("artwork");
                      setProbeAi((prev) => ({ ...prev, chosenArtUrl: "", chosenArtThumb: "" }));
                    },
                  },
                  h("img", { src: probeResult.thumbnail, alt: "Source" }),
                  h("span", { className: "lv-art-thumb-tag" }, "Source")
                ),
              probeAi.artCandidates.slice(0, 6).map((a, idx) =>
                h(
                  "button",
                  {
                    key: a.url,
                    type: "button",
                    className: `lv-art-thumb-btn ${probeAi.chosenArtUrl === a.url ? "selected" : ""}`,
                    title: `${a.album || a.title || a.label} (${a.source || "Web"})`,
                    onClick: () => {
                      probeDirtyRef.current.add("artwork");
                      setProbeAi((prev) => ({ ...prev, chosenArtUrl: a.url, chosenArtThumb: a.thumb || "" }));
                    },
                  },
                  h("img", { src: a.thumb || a.url, alt: a.album || a.title || `Cover ${idx + 1}` }),
                  h("span", { className: "lv-art-thumb-tag" }, `#${a.rank || idx + 1}`)
                )
              )
            ),

          h(
            "div",
            { className: "lv-form-grid" },
            probeResult.kind !== "playlist" &&
              h(
                "div",
                { className: "lv-field" },
                h("label", null, "Title"),
                h("input", {
                  className: "lv-input",
                  value: metaDraft.title,
                  onChange: (e) => {
                    probeDirtyRef.current.add("title");
                    setMetaDraft({ ...metaDraft, title: e.target.value });
                  },
                })
              ),
            h(
              "div",
              { className: "lv-field" },
              h("label", null, "Artists"),
              h(MultiArtistCombobox, {
                value: metaDraft.artist,
                onChange: (val) => {
                  probeDirtyRef.current.add("artist");
                  const firstArt = splitArtistString(val)[0] || val;
                  setMetaDraft({ ...metaDraft, artist: val, album_artist: firstArt });
                },
                options: artistOptionsForProbe,
                placeholder: "Pick or type artists…",
              })
            ),
            h(
              "div",
              { className: "lv-field" },
              h(
                "div",
                { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 } },
                h("label", { style: { marginBottom: 0 } }, "Album"),
                h(
                  "button",
                  {
                    type: "button",
                    className: `lv-pill ${["single", "singles"].includes((metaDraft.album || "").trim().toLowerCase()) ? "active" : ""}`,
                    style: { height: 21, padding: "0 8px", fontSize: 10.5 },
                    onClick: () => {
                      probeDirtyRef.current.add("album");
                      setMetaDraft({
                        ...metaDraft,
                        album: ["single", "singles"].includes((metaDraft.album || "").trim().toLowerCase()) ? "" : "Single",
                      });
                    },
                  },
                  ["single", "singles"].includes((metaDraft.album || "").trim().toLowerCase()) ? "Single ✓" : "Single"
                )
              ),
              h(SearchableCombobox, {
                value: metaDraft.album,
                onChange: (val) => {
                  probeDirtyRef.current.add("album");
                  setMetaDraft({ ...metaDraft, album: val });
                },
                options: albumOptionsForProbe,
                placeholder: "Pick album or mark Single…",
                iconName: "album",
              })
            ),
            h(
              "div",
              { className: "lv-field" },
              h("label", null, "Year"),
              h("input", {
                className: "lv-input",
                placeholder: "2026",
                value: metaDraft.year,
                onChange: (e) => {
                  probeDirtyRef.current.add("year");
                  setMetaDraft({ ...metaDraft, year: e.target.value });
                },
              })
            )
          ),

          probeResult.kind === "playlist" &&
            h(
              "div",
              null,
              h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 } },
                h("span", { style: { fontSize: 12, color: "var(--lv-subtext)" } }, `${Object.values(selectedEntries).filter(Boolean).length} of ${probeResult.entries.length} selected`),
                h(
                  "div",
                  { style: { display: "flex", gap: 6 } },
                  h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => { const all = {}; for (const e of probeResult.entries) all[e.index] = true; setSelectedEntries(all); } }, "Select All"),
                  h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => setSelectedEntries({}) }, "Clear")
                )
              ),
              h(
                "div",
                { className: "lv-playlist-entries" },
                probeResult.entries.map((entry) => {
                  const aiE = probeAi.entryMap?.[entry.index];
                  return h(
                    "label",
                    { key: entry.index, className: "lv-playlist-row", style: { cursor: "pointer" } },
                    h("input", { type: "checkbox", checked: Boolean(selectedEntries[entry.index]), onChange: (e) => setSelectedEntries({ ...selectedEntries, [entry.index]: e.target.checked }) }),
                    h("span", { style: { width: 22, color: "var(--lv-subtext)", fontSize: 12 } }, entry.index),
                    h("span", { className: "lv-truncate", style: { flex: 1, fontWeight: 500 } }, aiE?.title || entry.title),
                    h("span", { className: "lv-truncate", style: { color: "var(--lv-subtext)", maxWidth: 180 } }, aiE?.artist || entry.artist),
                    h("span", { style: { color: "var(--lv-subtext)", fontSize: 12 } }, formatDuration(entry.duration))
                  );
                })
              )
            ),

          probeResult.kind !== "playlist" &&
            chapterDrafts.length >= 2 &&
            (() => {
              const enabledCount = chapterDrafts.filter((c) => c.enabled).length;
              return h(
                "div",
                { className: "lv-chapter-section" },
                h(
                  "div",
                  { className: "lv-chapter-head" },
                  h(
                    "div",
                    { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
                    h("span", { style: { fontSize: 13, fontWeight: 600 } }, `${chapterDrafts.length} chapters detected`),
                    h(
                      "span",
                      { style: { fontSize: 12, color: "var(--lv-subtext)" } },
                      splitChapters
                        ? `${enabledCount} of ${chapterDrafts.length} selected · shared album artwork & tags`
                        : "Split this video into individual tagged album tracks via FFmpeg"
                    )
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: `lv-btn lv-btn-sm ${splitChapters ? "lv-btn-primary" : "lv-btn-soft"}`,
                      onClick: () => {
                        const next = !splitChapters;
                        setSplitChapters(next);
                        if (next) {
                          const curAlb = String(metaDraft.album || "").trim().toLowerCase();
                          if (!curAlb || curAlb === "single" || curAlb === "singles") {
                            probeDirtyRef.current.add("album");
                            setMetaDraft((prev) => ({ ...prev, album: prev.title || probeResult.title || "Album" }));
                          }
                        }
                      },
                    },
                    splitChapters ? `Split into ${enabledCount} Tracks ✓` : `Split into ${chapterDrafts.length} Tracks`
                  )
                ),
                splitChapters &&
                  h(
                    React.Fragment,
                    null,
                    h(
                      "div",
                      { style: { display: "flex", justifyContent: "flex-end", gap: 6, marginBottom: 6 } },
                      h(
                        "button",
                        {
                          type: "button",
                          className: "lv-btn lv-btn-sm lv-btn-ghost",
                          onClick: () => setChapterDrafts((prev) => prev.map((c) => ({ ...c, enabled: true }))),
                        },
                        "Select All"
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "lv-btn lv-btn-sm lv-btn-ghost",
                          onClick: () => setChapterDrafts((prev) => prev.map((c) => ({ ...c, enabled: false }))),
                        },
                        "Clear"
                      )
                    ),
                    h(
                      "div",
                      { className: "lv-chapter-list" },
                      chapterDrafts.map((ch, idx) =>
                        h(
                          "div",
                          { key: ch.index, className: `lv-chapter-row ${ch.enabled ? "" : "muted"}` },
                          h("input", {
                            type: "checkbox",
                            checked: Boolean(ch.enabled),
                            onChange: (e) => {
                              const checked = e.target.checked;
                              setChapterDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, enabled: checked } : item)));
                            },
                          }),
                          h("input", {
                            type: "number",
                            min: 1,
                            max: 999,
                            className: "lv-input lv-chapter-num",
                            title: "Track number",
                            value: ch.track_number,
                            onChange: (e) => {
                              const val = e.target.value;
                              setChapterDrafts((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, track_number: val === "" ? "" : Math.max(1, parseInt(val, 10) || 1) } : item))
                              );
                            },
                          }),
                          h("input", {
                            type: "text",
                            className: "lv-input lv-chapter-title-input",
                            placeholder: `Track ${idx + 1}`,
                            value: ch.title,
                            onChange: (e) => {
                              const val = e.target.value;
                              setChapterDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, title: val } : item)));
                            },
                          }),
                          h(
                            "span",
                            { className: "lv-chapter-time" },
                            `${formatDuration(ch.start_time)}–${formatDuration(ch.end_time)} · ${formatDuration(ch.duration)}`
                          )
                        )
                      )
                    )
                  )
              );
            })(),

          h(
            "div",
            { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
            h(
              "button",
              {
                className: "lv-btn lv-btn-ghost",
                onClick: () => {
                  probeReqIdRef.current += 1;
                  setProbeResult(null);
                  setProbeAi(EMPTY_PROBE_AI);
                  setSplitChapters(false);
                  setChapterDrafts([]);
                },
              },
              "Cancel"
            ),
            h(
              "button",
              { className: "lv-btn lv-btn-primary", onClick: handleQueueDownload },
              h(Icon, { name: "download", size: 14 }),
              probeResult.kind === "playlist"
                ? "Download Selected"
                : splitChapters && chapterDrafts.length >= 2
                ? `Download & Split (${chapterDrafts.filter((c) => c.enabled).length} tracks)`
                : "Download"
            )
          )
        ),

      jobs.length > 0 &&
        h(
          "div",
          null,
          h(
            "div",
            { className: "lv-section-title" },
            h("span", null, `Downloads (${jobs.length})`),
            jobs.some((j) => ["completed", "error", "cancelled"].includes(j.status)) &&
              h(
                "button",
                {
                  className: "lv-btn lv-btn-sm lv-btn-ghost",
                  onClick: async () => {
                    for (const j of jobs) {
                      if (["completed", "error", "cancelled"].includes(j.status)) {
                        await api(`/api/downloads/${j.id}`, { method: "DELETE" }).catch(() => {});
                      }
                    }
                    const dRes = await api("/api/downloads").catch(() => ({ jobs: [] }));
                    setJobs(dRes.jobs || []);
                  },
                },
                "Clear Finished"
              )
          ),
          h(
            "div",
            { className: "lv-queue-list" },
            jobs.map((job) =>
              h(
                "div",
                { key: job.id, className: "lv-job-card" },
                h("div", { className: "lv-job-art", style: { overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" } }, h(SafeArt, { src: job.thumbnail, iconSize: 18 })),
                h(
                  "div",
                  { className: "lv-job-body" },
                  h(
                    "div",
                    { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 } },
                    h("div", { className: "lv-truncate", style: { fontWeight: 600, fontSize: 13.5 } }, `${job.title} — ${job.artist}`),
                    h("span", { style: { fontSize: 11.5, color: "var(--lv-subtext)" } }, job.detected_format || job.format_choice.toUpperCase())
                  ),
                  h("div", { style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 2 } }, job.error || `${job.message}${job.eta ? ` · ETA ${job.eta}` : ""}`),
                  h("div", { className: "lv-progress-bar" }, h("div", { className: `lv-progress-fill ${job.status === "completed" ? "done" : ""}`, style: { width: `${job.progress || 0}%` } }))
                ),
                ["queued", "downloading", "processing", "tagging"].includes(job.status)
                  ? h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost lv-btn-danger", onClick: () => api(`/api/downloads/${job.id}/cancel`, { method: "POST" }) }, "Cancel")
                  : h(
                      "div",
                      { style: { display: "flex", alignItems: "center", gap: 6 } },
                      (job.status === "error" || job.status === "cancelled") &&
                        h(
                          "button",
                          {
                            className: "lv-btn lv-btn-sm lv-btn-soft",
                            onClick: async () => {
                              try {
                                const res = await api(`/api/downloads/${job.id}/retry`, { method: "POST" });
                                setJobs((prev) => [res.job, ...prev.filter((x) => x.id !== job.id)]);
                              } catch (err) {
                                notify(err.message, true);
                              }
                            },
                          },
                          "Retry"
                        ),
                      h("button", { className: "lv-btn lv-btn-icon", onClick: async () => { await api(`/api/downloads/${job.id}`, { method: "DELETE" }); setJobs((prev) => prev.filter((x) => x.id !== job.id)); } }, h(Icon, { name: "close", size: 13 }))
                    )
              )
            )
          )
        )
    );
  }

  if (!isActive) return null;
  return renderDownloadTab();
}
