/* SpotiVault — Modal Dialogs (TagEditor, AI Cleanup, Artist Photo, Artist Merge, Settings) */

// ---------------------------------------------------------------------------
// Tag / Metadata Editor Modal (with Searchable Comboboxes & Cover Art Finder)
// ---------------------------------------------------------------------------
function TagEditorModal({ mode, tracks, library, onClose, onSaved }) {
  const React = getReact();
  const h = React.createElement;
  const isBatch = mode === "batch";
  const first = tracks[0] || {};

  const [title, setTitle] = React.useState(isBatch ? "" : first.title || "");
  const [artist, setArtist] = React.useState(isBatch ? "" : first.artist || "");
  const initialAlbum = isBatch
    ? ""
    : ["singles", "single"].includes((first.album || "").trim().toLowerCase())
    ? "Single"
    : first.album === "Unknown Album"
    ? ""
    : first.album || "";
  const [album, setAlbum] = React.useState(initialAlbum);
  const [albumArtist, setAlbumArtist] = React.useState(isBatch ? "" : first.album_artist || "");
  const [year, setYear] = React.useState(isBatch ? "" : first.year || "");
  const [genre, setGenre] = React.useState(isBatch ? "" : first.genre || "");
  const [trackNumber, setTrackNumber] = React.useState(isBatch ? "" : String(first.track_number || ""));
  const [discNumber, setDiscNumber] = React.useState(isBatch ? "" : String(first.disc_number || ""));
  const [autoTrackNumbers, setAutoTrackNumbers] = React.useState(false);
  const [artworkUrl, setArtworkUrl] = React.useState("");
  const [fallbackArtworkUrl, setFallbackArtworkUrl] = React.useState("");
  const [artworkBase64, setArtworkBase64] = React.useState("");
  const [artQuery, setArtQuery] = React.useState("");
  const [artResults, setArtResults] = React.useState([]);
  const [searchingArt, setSearchingArt] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  const artistOptions = React.useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const a of library.artists || []) {
      if (!a.name || a.name === "Unknown Artist") continue;
      const lk = a.name.toLowerCase();
      if (seen.has(lk)) continue;
      seen.add(lk);
      out.push({
        value: a.name,
        artworkUrl: a.portrait_url || a.artwork_url,
        meta: plural(a.track_count, "track"),
      });
    }
    // Also include any artists currently entered on this track so Album Artist can pick them immediately
    for (const name of splitArtistString(artist)) {
      const lk = name.toLowerCase();
      if (!seen.has(lk)) {
        seen.add(lk);
        out.unshift({ value: name, artworkUrl: null, meta: "Current" });
      }
    }
    return out;
  }, [library.artists, artist]);

  const albumOptions = React.useMemo(() => {
    const realAlbums = (library.albums || [])
      .filter((a) => a.name && !["unknown album", "singles", "single"].includes(a.name.trim().toLowerCase()))
      .map((a) => ({
        value: a.name,
        sub: a.artist !== "Unknown Artist" ? a.artist : "",
        artworkUrl: a.artwork_url,
        meta: plural(a.track_count, "track"),
      }));
    return [
      { value: "Single", sub: "Standalone track (not shown as an album)", artworkUrl: null, meta: "Single" },
      ...realAlbums,
    ];
  }, [library.albums]);
  const isMarkedSingle = ["single", "singles"].includes((album || "").trim().toLowerCase());

  const genreOptions = React.useMemo(() => {
    const counts = new Map();
    for (const t of library.tracks || []) {
      const g = (t.genre || "").trim();
      if (g) counts.set(g, (counts.get(g) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([g, c]) => ({ value: g, meta: String(c) }));
  }, [library.tracks]);

  function handleArtistChange(next) {
    const prevParts = splitArtistString(artist);
    const nextParts = splitArtistString(next);
    setArtist(next);
    if (
      !isBatch &&
      nextParts.length > 0 &&
      (!albumArtist || albumArtist === "Unknown Artist" || albumArtist === prevParts[0] || albumArtist === artist)
    ) {
      setAlbumArtist(nextParts[0]);
    }
  }

  function handleArtFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setArtworkBase64(String(reader.result || ""));
      setArtworkUrl("");
      setFallbackArtworkUrl("");
    };
    reader.readAsDataURL(file);
  }

  async function handleSearchArt(customQ) {
    const primaryArt =
      (albumArtist && albumArtist !== "Unknown Artist" ? albumArtist : "") ||
      splitArtistString(artist)[0] ||
      "";
    const q = (customQ ?? artQuery).trim() || [
      primaryArt,
      album && album !== "Unknown Album" ? album : title,
    ]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!q) return notify("Enter a cover art search (e.g. 'Turbo Grafx 16')", true);
    setSearchingArt(true);
    try {
      const params = new URLSearchParams({
        q,
        title: title || "",
        artist: primaryArt,
        album: album || "",
        manual: "1",
        limit: "8",
      });
      const res = await api(`/api/artwork/search?${params.toString()}`);
      setArtResults(res.results || []);
      if (!(res.results || []).length) notify("No matching cover art found across Web, Genius, iTunes & Deezer");
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSearchingArt(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const cleanArtists = splitArtistString(artist);
      const finalArtistStr = cleanArtists.length ? cleanArtists.join(", ") : artist.trim();
      const finalAlbumArtist = albumArtist.trim() || cleanArtists[0] || finalArtistStr;
      if (isBatch) {
        const tags = {};
        if (finalArtistStr) tags.artist = finalArtistStr;
        if (album.trim()) tags.album = album.trim();
        if (albumArtist.trim()) tags.album_artist = albumArtist.trim();
        if (year.trim()) tags.year = year.trim();
        if (genre.trim()) tags.genre = genre.trim();
        if (autoTrackNumbers) tags.auto_track_numbers = true;
        await api("/api/tracks/batch-edit", {
          method: "POST",
          body: JSON.stringify({
            track_ids: tracks.map((t) => t.id),
            tags,
            artwork_url: artworkUrl.trim() || null,
            fallback_artwork_url: fallbackArtworkUrl.trim() || null,
            artwork_base64: artworkBase64 || null,
          }),
        });
        notify(`Updated ${plural(tracks.length, "track")}`);
      } else {
        await api(`/api/tracks/${encodeURIComponent(first.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            tags: {
              title,
              artist: finalArtistStr,
              album,
              album_artist: finalAlbumArtist,
              year,
              genre,
              track_number: Number(trackNumber) || 0,
              disc_number: Number(discNumber) || 0,
            },
            artwork_url: artworkUrl.trim() || null,
            fallback_artwork_url: fallbackArtworkUrl.trim() || null,
            artwork_base64: artworkBase64 || null,
          }),
        });
        notify(`Saved tags for "${title || first.title}"`);
      }
      onSaved();
      onClose();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSaving(false);
    }
  }

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal" },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 } },
          h(
            "div",
            null,
            h("h2", { style: { margin: 0, fontSize: 19 } }, isBatch ? `Edit ${plural(tracks.length, "Track")}` : "Edit Track"),
            h(
              "div",
              { style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 3 } },
              isBatch ? "Blank fields keep each track's existing metadata." : first.filename
            )
          ),
          h("button", { className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),
        h(
          "div",
          { className: "lv-form-grid" },
          !isBatch &&
            h(
              "div",
              { className: "lv-field", style: { gridColumn: "1 / -1" } },
              h("label", null, "Title"),
              h("input", { className: "lv-input", value: title, onChange: (e) => setTitle(e.target.value) })
            ),
          h(
            "div",
            { className: "lv-field", style: { gridColumn: "1 / -1" } },
            h("label", null, "Artists (pick multiple or type & press Enter)"),
            h(MultiArtistCombobox, {
              value: artist,
              onChange: handleArtistChange,
              options: artistOptions,
              placeholder: isBatch ? "Pick or type artists…" : "Add artists (e.g. Alicia Keys, Kanye West, Travis Scott)…",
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
                  className: `lv-pill ${isMarkedSingle ? "active" : ""}`,
                  style: { height: 22, padding: "0 9px", fontSize: 11 },
                  onClick: () => setAlbum(isMarkedSingle ? "" : "Single"),
                },
                isMarkedSingle ? "Single ✓" : "Mark as Single"
              )
            ),
            h(SearchableCombobox, {
              value: album,
              onChange: setAlbum,
              options: albumOptions,
              placeholder: isBatch ? "Pick album or Single…" : "Pick album, type new, or mark Single…",
              roundAvatar: false,
              iconName: "album",
            })
          ),
          h(
            "div",
            { className: "lv-field" },
            h("label", null, "Album Artist (Primary Grouping)"),
            h(SearchableCombobox, {
              value: albumArtist,
              onChange: setAlbumArtist,
              options: artistOptions,
              placeholder: isBatch ? "Keep existing" : "Canonical primary artist…",
              roundAvatar: true,
              iconName: "artist",
            })
          ),
          h(
            "div",
            { className: "lv-field" },
            h("label", null, "Year"),
            h("input", { className: "lv-input", placeholder: "2026", value: year, onChange: (e) => setYear(e.target.value) })
          ),
          h(
            "div",
            { className: "lv-field" },
            h("label", null, "Genre"),
            h(SearchableCombobox, {
              value: genre,
              onChange: setGenre,
              options: genreOptions,
              placeholder: "Optional",
              iconName: "music",
            })
          ),
          !isBatch &&
            h(
              "div",
              { className: "lv-field" },
              h("label", null, "Track #"),
              h("input", { className: "lv-input", type: "number", min: 0, value: trackNumber, onChange: (e) => setTrackNumber(e.target.value) })
            ),
          !isBatch &&
            h(
              "div",
              { className: "lv-field" },
              h("label", null, "Disc #"),
              h("input", { className: "lv-input", type: "number", min: 0, value: discNumber, onChange: (e) => setDiscNumber(e.target.value) })
            )
        ),
        isBatch &&
          h(
            "label",
            { style: { display: "flex", alignItems: "center", gap: 8, marginBottom: 14, fontSize: 13, cursor: "pointer" } },
            h("input", { type: "checkbox", checked: autoTrackNumbers, onChange: (e) => setAutoTrackNumbers(e.target.checked) }),
            "Auto-number tracks sequentially (1 … N)"
          ),
        h(
          "div",
          { style: { marginBottom: 18 } },
          h(
            "div",
            { style: { fontSize: 11.5, fontWeight: 600, color: "var(--lv-subtext)", marginBottom: 6 } },
            ["", "unknown album", "single", "singles"].includes((album || "").trim().toLowerCase())
              ? "Cover Artwork (Single — unique to this track · auto square-cropped)"
              : "Cover Artwork (shared across every track in this album · auto square-cropped)"
          ),
          h(
            "div",
            { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 } },
            h("input", {
              className: "lv-input",
              style: { flex: 1, minWidth: 180 },
              placeholder: "Search cover art (e.g. Turbo Grafx 16, Yandhi)…",
              value: artQuery,
              onChange: (e) => setArtQuery(e.target.value),
              onKeyDown: (e) => e.key === "Enter" && handleSearchArt(),
            }),
            h(
              "button",
              { type: "button", className: "lv-btn lv-btn-sm", disabled: searchingArt, onClick: () => handleSearchArt() },
              h(Icon, { name: "image", size: 13 }),
              searchingArt ? "Searching…" : "Find Art"
            ),
            h(
              "label",
              { className: "lv-btn lv-btn-sm", style: { cursor: "pointer" } },
              artworkBase64 ? "Image Selected ✓" : "Upload",
              h("input", { type: "file", accept: "image/*", style: { display: "none" }, onChange: handleArtFile })
            )
          ),
          h("input", {
            className: "lv-input",
            style: { height: 32, fontSize: 12 },
            placeholder: "Or paste direct image URL…",
            value: artworkUrl,
            onChange: (e) => {
              setArtworkUrl(e.target.value);
              setFallbackArtworkUrl("");
              setArtworkBase64("");
            },
          }),
          artResults.length > 0 &&
            h(
              "div",
              { className: "lv-art-grid" },
              artResults.map((a, idx) =>
                h(
                  "button",
                  {
                    key: a.url,
                    type: "button",
                    className: `lv-art-pick ${artworkUrl === a.url ? "selected" : ""}`,
                    style: { position: "relative" },
                    title: `${a.label || a.album} (${a.source || "Web"} · Score ${a.score || ""})`,
                    onClick: () => {
                      setArtworkUrl(a.url);
                      setFallbackArtworkUrl(a.thumb || "");
                      setArtworkBase64("");
                    },
                  },
                  h("span", { className: "lv-art-choice-badge" }, `#${a.rank || idx + 1}`),
                  h("img", { src: a.thumb || a.url, alt: a.album || a.title }),
                  h("div", { className: "lv-truncate", style: { fontSize: 10.5, marginTop: 4, fontWeight: 600 } }, a.album || a.title),
                  h("div", { className: "lv-truncate", style: { fontSize: 9.5, color: "var(--lv-subtext)" } }, `${a.source || "Web"}${a.score ? ` · ${a.score}%` : ""}`)
                )
              )
            )
        ),
        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
          h("button", { className: "lv-btn lv-btn-ghost", onClick: onClose }, "Cancel"),
          h("button", { className: "lv-btn lv-btn-primary", disabled: saving, onClick: handleSave }, saving ? "Saving…" : "Save")
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// AI Auto-Tag & Review Diff Modal (Hints, Ranked Metadata Choices & Ranked Cover Art)
// ---------------------------------------------------------------------------
function AiCleanupModal({ initialTracks, initialMode, library, onOpenSettings, onClose, onApplied }) {
  const React = getReact();
  const h = React.createElement;

  const [scope, setScope] = React.useState(initialTracks?.length ? "selected" : initialMode || "needs_meta");
  const [fetchArt, setFetchArt] = React.useState(true);
  const [userHint, setUserHint] = React.useState("");
  const [trackHints, setTrackHints] = React.useState({}); // { [id]: string }
  const [aiStatus, setAiStatus] = React.useState(null);
  const [running, setRunning] = React.useState(false);
  const [rerunningId, setRerunningId] = React.useState(null);
  const [applying, setApplying] = React.useState(false);
  const [report, setReport] = React.useState(null);

  // Interactive per-track selections
  const [approved, setApproved] = React.useState({});
  const [selectedRank, setSelectedRank] = React.useState({}); // { [id]: candidateIndex }
  const [editedTags, setEditedTags] = React.useState({}); // { [id]: { title, artist, album, album_artist, year, genre } }
  const [selectedArt, setSelectedArt] = React.useState({}); // { [id]: url | null }
  const [customArtList, setCustomArtList] = React.useState({}); // { [id]: ArtCandidate[] }
  const [artSearchText, setArtSearchText] = React.useState({}); // { [id]: string }
  const [artSearchingId, setArtSearchingId] = React.useState(null);
  const [expandedEdit, setExpandedEdit] = React.useState({}); // { [id]: bool }
  const [approvedAliases, setApprovedAliases] = React.useState({});

  React.useEffect(() => {
    api("/api/ai/status")
      .then((r) => setAiStatus(r.status))
      .catch(() => {});
  }, []);

  function hydrateSelections(results, mergeIntoExisting = false) {
    setApproved((prev) => {
      const next = mergeIntoExisting ? { ...prev } : {};
      for (const item of results) {
        if (item.has_changes) next[item.id] = true;
      }
      return next;
    });
    setSelectedRank((prev) => {
      const next = mergeIntoExisting ? { ...prev } : {};
      for (const item of results) next[item.id] = 0;
      return next;
    });
    setEditedTags((prev) => {
      const next = mergeIntoExisting ? { ...prev } : {};
      for (const item of results) next[item.id] = { ...item.suggested };
      return next;
    });
    setSelectedArt((prev) => {
      const next = mergeIntoExisting ? { ...prev } : {};
      for (const item of results) next[item.id] = item.suggested_artwork_url || null;
      return next;
    });
  }

  const runAnalysis = React.useCallback(
    async (overrideScope, overrideHint) => {
      const useScope = overrideScope || scope;
      const useHint = overrideHint !== undefined ? overrideHint : userHint;
      setRunning(true);
      setReport(null);
      try {
        const payload = {
          mode: useScope,
          track_ids: useScope === "selected" ? (initialTracks || []).map((t) => t.id) : undefined,
          use_ai: true,
          use_music_db: true,
          fetch_artwork: fetchArt,
          user_hint: useHint.trim(),
          track_hints: trackHints,
        };
        const res = await api("/api/metadata/analyze", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setReport(res);
        setAiStatus(res.ai_status || aiStatus);
        hydrateSelections(res.results || [], false);
        const nextAl = {};
        for (const al of res.suggested_aliases || []) {
          nextAl[al.alias.toLowerCase()] = true;
        }
        setApprovedAliases(nextAl);
      } catch (err) {
        notify(`Analysis failed: ${err.message}`, true);
      } finally {
        setRunning(false);
      }
    },
    [scope, initialTracks, fetchArt, userHint, trackHints, aiStatus]
  );

  // Re-run AI on a single track with a specific user hint
  async function rerunSingleTrack(item) {
    const hint = (trackHints[item.id] || "").trim() || userHint.trim();
    setRerunningId(item.id);
    try {
      const res = await api("/api/metadata/analyze", {
        method: "POST",
        body: JSON.stringify({
          mode: "selected",
          track_ids: [item.id],
          use_ai: true,
          use_music_db: true,
          fetch_artwork: fetchArt,
          user_hint: userHint.trim(),
          track_hints: hint ? { [item.id]: hint } : {},
        }),
      });
      const updated = (res.results || [])[0];
      if (updated) {
        setReport((prev) =>
          prev
            ? {
                ...prev,
                results: (prev.results || []).map((r) => (r.id === item.id ? updated : r)),
                ai_error: res.ai_error || null,
              }
            : res
        );
        hydrateSelections([updated], true);
        setCustomArtList((prev) => {
          const copy = { ...prev };
          delete copy[item.id];
          return copy;
        });
        notify(`Updated suggestions for "${updated.suggested?.title || item.filename}"`);
      }
    } catch (err) {
      notify(`Re-analyze failed: ${err.message}`, true);
    } finally {
      setRerunningId(null);
    }
  }

  async function searchTrackArt(item, customQuery, overrideTags = null) {
    const tags = overrideTags || editedTags[item.id] || item.suggested;
    const q =
      (customQuery ?? artSearchText[item.id] ?? "").trim() ||
      `${tags.album_artist || tags.artist || ""} ${tags.album && tags.album !== "Unknown Album" ? tags.album : tags.title || ""}`.trim();
    if (!q) return;
    setArtSearchingId(item.id);
    try {
      const params = new URLSearchParams({
        q,
        title: tags.title || "",
        artist: tags.album_artist || tags.artist || "",
        album: tags.album || "",
        release_type: item.release_type || "unreleased",
        manual: "1",
        limit: "6",
      });
      const res = await api(`/api/artwork/search?${params.toString()}`);
      const found = res.results || [];
      setCustomArtList((prev) => ({ ...prev, [item.id]: found }));
      if (found.length && found[0].score >= 55) {
        setSelectedArt((prev) => ({ ...prev, [item.id]: found[0].url }));
        setApproved((prev) => ({ ...prev, [item.id]: true }));
      } else if (!found.length) {
        notify("No cover art found for that query");
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      setArtSearchingId(null);
    }
  }

  function pickRankedCandidate(item, candIdx) {
    const cand = (item.candidates || [])[candIdx];
    if (!cand) return;
    setSelectedRank((prev) => ({ ...prev, [item.id]: candIdx }));
    const nextTags = {
      title: cand.title || item.suggested.title,
      artist: cand.artist || item.suggested.artist,
      album: cand.album || item.suggested.album,
      album_artist: cand.album_artist || item.suggested.album_artist,
      year: cand.year ?? "",
      genre: cand.genre ?? "",
    };
    setEditedTags((prev) => ({ ...prev, [item.id]: nextTags }));
    setApproved((prev) => ({ ...prev, [item.id]: true }));
    // Refresh cover art to match the newly chosen candidate's album/query
    if (fetchArt && (cand.artwork_query || cand.album)) {
      searchTrackArt(
        { ...item, release_type: cand.release_type || item.release_type },
        cand.artwork_query || `${nextTags.album_artist} ${nextTags.album}`,
        nextTags
      );
    }
  }

  // Auto-run immediately when launched for specific tracks
  React.useEffect(() => {
    if (initialTracks?.length) {
      runAnalysis("selected", "");
    }
  }, []);

  function computeEffectiveDiffFields(item) {
    const chosen = editedTags[item.id] || item.suggested;
    const fields = ["title", "artist", "album", "album_artist", "year", "genre"].filter(
      (f) => String(chosen[f] || "").trim() !== String(item.current[f] || "").trim()
    );
    if (selectedArt[item.id]) fields.push("artwork");
    return fields;
  }

  async function handleApply() {
    if (!report) return;
    const items = (report.results || [])
      .filter((r) => approved[r.id] && computeEffectiveDiffFields(r).length > 0)
      .map((r) => {
        const chosenUrl = selectedArt[r.id] || null;
        const allCands = customArtList[r.id] || r.artwork_candidates || [];
        const matchedArt = chosenUrl ? allCands.find((c) => c.url === chosenUrl) : null;
        return {
          id: r.id,
          tags: editedTags[r.id] || r.suggested,
          artwork_url: chosenUrl,
          fallback_artwork_url: matchedArt?.thumb || null,
        };
      });
    const saveAliases = (report.suggested_aliases || []).filter((al) => approvedAliases[al.alias.toLowerCase()]);
    if (!items.length && !saveAliases.length) {
      return notify("Select at least one track change to apply", true);
    }
    setApplying(true);
    try {
      const res = await api("/api/metadata/apply", {
        method: "POST",
        body: JSON.stringify({ items, save_aliases: saveAliases }),
      });
      notify(`Updated ${plural(res.updated_count || 0, "track")}${res.errors?.length ? ` (${res.errors.length} failed)` : ""}`);
      onApplied();
      onClose();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setApplying(false);
    }
  }

  // When analyzing specific selected tracks (or with a hint), show every analyzed track so user can always refine/pick art
  const allResults = report?.results || [];
  const displayItems =
    scope === "selected" || userHint.trim()
      ? allResults
      : allResults.filter((r) => r.has_changes || computeEffectiveDiffFields(r).length > 0);
  const approvedCount = displayItems.filter((r) => approved[r.id] && computeEffectiveDiffFields(r).length > 0).length;

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal lv-modal-wide" },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 14 } },
          h(
            "div",
            null,
            h("h2", { style: { margin: 0, fontSize: 19, display: "flex", alignItems: "center", gap: 8 } }, h(Icon, { name: "sparkles", size: 17 }), "AI Metadata & Consistency Assistant"),
            h(
              "div",
              { style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 4, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 } },
              h("span", null, aiStatus?.detail || "Checking available AI providers (Groq, OpenRouter, Gemini, Ollama) + Genius/iTunes/Deezer…"),
              aiStatus?.rate_limit &&
                (aiStatus.rate_limit.cooldown_sec > 0 || aiStatus.rate_limit.cache_hits > 0) &&
                h(
                  "span",
                  {
                    style: {
                      fontSize: 11,
                      padding: "1px 7px",
                      borderRadius: 999,
                      background: aiStatus.rate_limit.cooldown_sec > 0 ? "rgba(255, 159, 10, 0.16)" : "var(--lv-surface)",
                      color: aiStatus.rate_limit.cooldown_sec > 0 ? "var(--lv-warn)" : "var(--lv-subtext)",
                    },
                  },
                  aiStatus.rate_limit.cooldown_sec > 0
                    ? `Rate-limit cooldown ${Math.ceil(aiStatus.rate_limit.cooldown_sec)}s`
                    : `${aiStatus.rate_limit.cache_hits} cache hits`
                )
            )
          ),
          h("button", { className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),

        // Provider status / quick link to Settings if no AI configured yet
        aiStatus &&
          !aiStatus.ready &&
          h(
            "div",
            { className: "lv-banner", style: { padding: "10px 14px", marginBottom: 12 } },
            h(
              "div",
              { style: { fontSize: 12.5, flex: 1 } },
              h("strong", null, "Running in Zero-Key Mode (Rules + Genius + MusicBrainz + iTunes). "),
              "Add a free Groq / Gemini / OpenRouter key or run Ollama locally in Settings for smarter leak & live-session identification."
            ),
            h(
              "button",
              {
                className: "lv-btn lv-btn-sm",
                onClick: () => {
                  onClose();
                  onOpenSettings();
                },
              },
              "Configure AI…"
            )
          ),

        // User Hint / Guidance Bar for the AI
        h(
          "div",
          { className: "lv-hint-box" },
          h("input", {
            className: "lv-input",
            style: { flex: 1, height: 34, fontSize: 12.5 },
            placeholder: "Hint for AI (optional) — e.g. \"Kanye West Yandhi unreleased leaks (2018)\" or \"Frank Ocean Lonny Breaux mixtape\"",
            value: userHint,
            onChange: (e) => setUserHint(e.target.value),
            onKeyDown: (e) => e.key === "Enter" && !running && runAnalysis(),
          }),
          userHint &&
            h("button", { type: "button", className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => setUserHint("") }, "Clear")
        ),

        // Scope controls
        h(
          "div",
          { style: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12 } },
          h(
            "div",
            { className: "lv-filter-pills" },
            initialTracks?.length > 0 &&
              h("button", { className: `lv-pill ${scope === "selected" ? "active" : ""}`, onClick: () => setScope("selected") }, `Selected (${initialTracks.length})`),
            h("button", { className: `lv-pill ${scope === "needs_meta" ? "active" : ""}`, onClick: () => setScope("needs_meta") }, `Needs Tags (${library.stats?.needs_metadata || 0})`),
            h("button", { className: `lv-pill ${scope === "all" ? "active" : ""}`, onClick: () => setScope("all") }, `All Tracks (${library.stats?.track_count || 0})`)
          ),
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 10 } },
            h(
              "label",
              { style: { display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer" } },
              h("input", { type: "checkbox", checked: fetchArt, onChange: (e) => setFetchArt(e.target.checked) }),
              "Fetch ranked cover art"
            ),
            h(
              "button",
              { className: "lv-btn lv-btn-primary lv-btn-sm", disabled: running, onClick: () => runAnalysis() },
              h(Icon, { name: "sparkles", size: 13 }),
              running ? "Analyzing…" : report ? "Re-Analyze" : "Analyze"
            )
          )
        ),

        report?.ai_error &&
          h(
            "div",
            { className: "lv-banner", style: { borderColor: "var(--lv-warn)", fontSize: 12.5 } },
            `AI provider returned an error (${report.ai_error}). Fell back to local rules + Genius/iTunes.`
          ),

        running &&
          h("div", { className: "lv-empty", style: { padding: "40px 16px" } }, "Analyzing tags, generating ranked choices & fetching Genius / iTunes / Deezer cover art…"),

        !running &&
          report &&
          h(
            "div",
            null,
            h(
              "div",
              { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, color: "var(--lv-subtext)" } },
              h(
                "span",
                null,
                `Showing ${plural(displayItems.length, "track")} of ${allResults.length}` +
                  (report.ai_used ? ` · Powered by ${report.ai_provider} (${report.ai_model})` : " · Powered by Rules + Genius + MusicBrainz + iTunes")
              ),
              displayItems.length > 0 &&
                h(
                  "div",
                  { style: { display: "flex", gap: 6 } },
                  h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => { const m = {}; displayItems.forEach((x) => (m[x.id] = true)); setApproved(m); } }, "Select All"),
                  h("button", { className: "lv-btn lv-btn-sm lv-btn-ghost", onClick: () => setApproved({}) }, "None")
                )
            ),

            (report.suggested_aliases || []).length > 0 &&
              h(
                "div",
                { className: "lv-banner lv-banner-accent", style: { marginTop: 10, marginBottom: 4, padding: "10px 14px" } },
                h(
                  "div",
                  { style: { fontSize: 12.5 } },
                  h("div", { style: { fontWeight: 600, marginBottom: 4 } }, "Discovered Artist Aliases (save permanently):"),
                  h(
                    "div",
                    { style: { display: "flex", flexWrap: "wrap", gap: 10 } },
                    report.suggested_aliases.map((al) =>
                      h(
                        "label",
                        { key: al.alias, style: { display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" } },
                        h("input", {
                          type: "checkbox",
                          checked: Boolean(approvedAliases[al.alias.toLowerCase()]),
                          onChange: (e) => setApprovedAliases({ ...approvedAliases, [al.alias.toLowerCase()]: e.target.checked }),
                        }),
                        `${al.alias} → ${al.canonical}`
                      )
                    )
                  )
                )
              ),

            displayItems.length === 0
              ? h("div", { className: "lv-empty", style: { padding: "36px 16px" } }, "No tag changes suggested — add a hint above if you want to guide the AI.")
              : h(
                  "div",
                  { className: "lv-diff-list" },
                  displayItems.map((item) => {
                    const checked = Boolean(approved[item.id]);
                    const chosenTags = editedTags[item.id] || item.suggested;
                    const chosenArt = selectedArt[item.id] ?? null;
                    const effFields = computeEffectiveDiffFields(item);
                    const activeRankIdx = selectedRank[item.id] || 0;
                    const metaCands = item.candidates || [];
                    const artCands = customArtList[item.id] || item.artwork_candidates || [];
                    const isEditing = Boolean(expandedEdit[item.id]);
                    const isRerunning = rerunningId === item.id;

                    return h(
                      "div",
                      { key: item.id, className: `lv-diff-card ${checked ? "selected" : ""}` },
                      h("input", {
                        type: "checkbox",
                        style: { marginTop: 4 },
                        checked,
                        onChange: (e) => setApproved({ ...approved, [item.id]: e.target.checked }),
                      }),
                      h(
                        "div",
                        { className: "lv-track-thumb", style: { width: 52, height: 52 } },
                        h(SafeArt, {
                          src: chosenArt || (item.current_artwork_url ? `${API_BASE}${item.current_artwork_url}` : null),
                          iconSize: 18,
                        })
                      ),
                      h(
                        "div",
                        { style: { flex: 1, minWidth: 0 } },
                        h(
                          "div",
                          { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" } },
                          h(
                            "div",
                            { style: { display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", minWidth: 0 } },
                            h("span", { style: { fontWeight: 600, fontSize: 13.5 } }, chosenTags.title || item.current.title),
                            h("span", { className: "lv-badge lv-badge-accent" }, item.confidence),
                            item.release_type && item.release_type !== "official" && h("span", { className: "lv-badge lv-badge-dup" }, item.release_type),
                            h("span", { style: { fontSize: 11.5, color: "var(--lv-subtext)" } }, item.reason)
                          ),
                          h(
                            "button",
                            {
                              type: "button",
                              className: "lv-btn lv-btn-sm lv-btn-ghost",
                              style: { height: 24, padding: "0 9px", fontSize: 11 },
                              onClick: () => setExpandedEdit((prev) => ({ ...prev, [item.id]: !prev[item.id] })),
                            },
                            isEditing ? "Hide Hint / Edit" : "Hint / Edit"
                          )
                        ),

                        // Ranked AI Metadata Candidates (#1, #2, #3)
                        metaCands.length > 1 &&
                          h(
                            "div",
                            { className: "lv-rank-pills" },
                            metaCands.map((cand, cIdx) =>
                              h(
                                "button",
                                {
                                  key: `${item.id}-c-${cIdx}`,
                                  type: "button",
                                  className: `lv-rank-pill ${activeRankIdx === cIdx ? "active" : ""}`,
                                  title: cand.reason || cand.label,
                                  onClick: () => pickRankedCandidate(item, cIdx),
                                },
                                h("span", { className: "lv-rank-num" }, `#${cand.rank || cIdx + 1}`),
                                h("span", null, cand.label || `${cand.artist} · ${cand.album}`)
                              )
                            )
                          ),

                        // Field Before -> After diffs
                        effFields
                          .filter((f) => f !== "artwork")
                          .map((field) =>
                            h(
                              "div",
                              { key: field, className: "lv-diff-row" },
                              h("span", { style: { textTransform: "uppercase", fontSize: 10.5, fontWeight: 600, color: "var(--lv-subtext)", minWidth: 74 } }, field.replace("_", " ")),
                              h("span", { className: "lv-diff-old" }, item.current[field] || "(empty)"),
                              h("span", { style: { color: "var(--lv-subtext)" } }, "→"),
                              h("span", { className: "lv-diff-new" }, chosenTags[field])
                            )
                          ),

                        // Per-track Hint + Inline Manual Tag Override
                        isEditing &&
                          h(
                            "div",
                            { style: { marginTop: 8 } },
                            h(
                              "div",
                              { style: { display: "flex", gap: 6, marginBottom: 8 } },
                              h("input", {
                                className: "lv-input",
                                style: { flex: 1, height: 30, fontSize: 12 },
                                placeholder: "Track hint — e.g. \"Yandhi 2018 leak by Kanye West\"…",
                                value: trackHints[item.id] || "",
                                onChange: (e) => setTrackHints((prev) => ({ ...prev, [item.id]: e.target.value })),
                                onKeyDown: (e) => e.key === "Enter" && !isRerunning && rerunSingleTrack(item),
                              }),
                              h(
                                "button",
                                {
                                  type: "button",
                                  className: "lv-btn lv-btn-primary lv-btn-sm",
                                  style: { height: 30 },
                                  disabled: isRerunning,
                                  onClick: () => rerunSingleTrack(item),
                                },
                                isRerunning ? "Thinking…" : "Re-run AI"
                              )
                            ),
                            h(
                              "div",
                              { className: "lv-inline-edit-grid" },
                              ["title", "artist", "album", "album_artist", "year", "genre"].map((field) =>
                                h(
                                  "div",
                                  { key: field, className: "lv-field" },
                                  h("label", { style: { textTransform: "capitalize" } }, field.replace("_", " ")),
                                  h("input", {
                                    className: "lv-input",
                                    style: { height: 30, fontSize: 12 },
                                    value: chosenTags[field] || "",
                                    onChange: (e) => {
                                      const val = e.target.value;
                                      setEditedTags((prev) => ({
                                        ...prev,
                                        [item.id]: { ...(prev[item.id] || item.suggested), [field]: val },
                                      }));
                                      setApproved((prev) => ({ ...prev, [item.id]: true }));
                                    },
                                  })
                                )
                              )
                            )
                          ),

                        // Ranked Cover Art Candidate Strip + Custom Cover Search
                        fetchArt &&
                          h(
                            "div",
                            { style: { marginTop: 8 } },
                            h(
                              "div",
                              { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" } },
                              h(
                                "span",
                                { style: { fontSize: 10.5, fontWeight: 600, color: "var(--lv-subtext)", textTransform: "uppercase", letterSpacing: "0.04em" } },
                                artCands.length ? `Cover Art Choices (${artCands.length} ranked)` : "Cover Art"
                              ),
                              h(
                                "div",
                                { style: { display: "flex", gap: 5, alignItems: "center" } },
                                h("input", {
                                  className: "lv-input",
                                  style: { width: 190, height: 26, fontSize: 11.5, padding: "0 8px", borderRadius: 7 },
                                  placeholder: "Search cover (e.g. Yandhi)…",
                                  value: artSearchText[item.id] || "",
                                  onChange: (e) => setArtSearchText((prev) => ({ ...prev, [item.id]: e.target.value })),
                                  onKeyDown: (e) => e.key === "Enter" && searchTrackArt(item),
                                }),
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    className: "lv-btn lv-btn-sm",
                                    style: { height: 26, padding: "0 9px", fontSize: 11 },
                                    disabled: artSearchingId === item.id,
                                    onClick: () => searchTrackArt(item),
                                  },
                                  artSearchingId === item.id ? "…" : "Search"
                                )
                              )
                            ),
                            artCands.length > 0 &&
                              h(
                                "div",
                                { className: "lv-art-strip" },
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    className: `lv-art-choice ${!chosenArt ? "selected" : ""}`,
                                    onClick: () => setSelectedArt((prev) => ({ ...prev, [item.id]: null })),
                                  },
                                  h(
                                    "div",
                                    {
                                      style: {
                                        width: "100%",
                                        aspectRatio: "1 / 1",
                                        borderRadius: 6,
                                        background: "var(--lv-surface-hover)",
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        color: "var(--lv-subtext)",
                                        fontSize: 10.5,
                                        textAlign: "center",
                                        padding: 4,
                                      },
                                    },
                                    item.current_artwork_url ? "Keep Current" : "No Art"
                                  ),
                                  h("div", { className: "lv-art-choice-src" }, "Skip art")
                                ),
                                artCands.map((ac, aIdx) =>
                                  h(
                                    "button",
                                    {
                                      key: ac.url,
                                      type: "button",
                                      className: `lv-art-choice ${chosenArt === ac.url ? "selected" : ""}`,
                                      title: `${ac.label} (${ac.source} · ${ac.match_reason} · Score ${ac.score}%)`,
                                      onClick: () => {
                                        setSelectedArt((prev) => ({ ...prev, [item.id]: ac.url }));
                                        setApproved((prev) => ({ ...prev, [item.id]: true }));
                                      },
                                    },
                                    h("span", { className: "lv-art-choice-badge" }, `#${ac.rank || aIdx + 1} · ${ac.score}%`),
                                    h("img", { src: ac.thumb || ac.url, alt: ac.label }),
                                    h("div", { className: "lv-art-choice-src", style: { fontWeight: 600, color: "var(--lv-text)" } }, ac.album || ac.title),
                                    h("div", { className: "lv-art-choice-src" }, ac.source)
                                  )
                                )
                              )
                          )
                      )
                    );
                  })
                )
          ),

        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 12, borderTop: "1px solid var(--lv-hairline)" } },
          h("button", { className: "lv-btn lv-btn-ghost", onClick: onClose }, "Close"),
          report &&
            displayItems.length > 0 &&
            h(
              "button",
              { className: "lv-btn lv-btn-primary", disabled: applying || approvedCount === 0, onClick: handleApply },
              applying ? "Applying to Files…" : `Apply ${plural(approvedCount, "Change")}`
            )
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Artist Photo Picker Modal (Deezer + Genius + Web Square Portraits + Upload)
// ---------------------------------------------------------------------------
function ArtistPhotoModal({ artistName, onClose, onSaved }) {
  const React = getReact();
  const h = React.createElement;
  const [query, setQuery] = React.useState(artistName || "");
  const [results, setResults] = React.useState([]);
  const [searching, setSearching] = React.useState(false);
  const [chosenUrl, setChosenUrl] = React.useState("");
  const [fallbackUrl, setFallbackUrl] = React.useState("");
  const [uploadedB64, setUploadedB64] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  async function doSearch(qOverride) {
    const qVal = (qOverride ?? query).trim() || artistName;
    if (!qVal) return;
    setSearching(true);
    try {
      const params = new URLSearchParams({ name: artistName, q: qVal, limit: "8" });
      const res = await api(`/api/artists/portrait-search?${params.toString()}`);
      setResults(res.results || []);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSearching(false);
    }
  }

  React.useEffect(() => {
    doSearch(artistName);
  }, [artistName]);

  function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setUploadedB64(String(reader.result || ""));
      setChosenUrl("");
      setFallbackUrl("");
    };
    reader.readAsDataURL(file);
  }

  async function handleSave() {
    if (!chosenUrl.trim() && !uploadedB64) return notify("Pick a photo, paste a URL, or upload an image", true);
    setSaving(true);
    try {
      await api("/api/artists/portrait", {
        method: "POST",
        body: JSON.stringify({
          artist: artistName,
          artwork_url: chosenUrl.trim() || null,
          fallback_artwork_url: fallbackUrl.trim() || null,
          artwork_base64: uploadedB64 || null,
        }),
      });
      notify(`Updated artist photo for "${artistName}"`);
      onSaved();
      onClose();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSaving(false);
    }
  }

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal" },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 } },
          h(
            "div",
            null,
            h("h2", { style: { margin: 0, fontSize: 19 } }, `Artist Photo — ${artistName}`),
            h("div", { style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 3 } }, "Deezer · Genius · Web Portraits (auto square-cropped & cached locally)")
          ),
          h("button", { className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),
        h(
          "div",
          { style: { display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" } },
          h("input", {
            className: "lv-input",
            style: { flex: 1, minWidth: 180 },
            placeholder: "Search artist photo…",
            value: query,
            onChange: (e) => setQuery(e.target.value),
            onKeyDown: (e) => e.key === "Enter" && doSearch(),
          }),
          h(
            "button",
            { type: "button", className: "lv-btn lv-btn-sm", disabled: searching, onClick: () => doSearch() },
            h(Icon, { name: "search", size: 13 }),
            searching ? "Searching…" : "Search"
          ),
          h(
            "label",
            { className: "lv-btn lv-btn-sm", style: { cursor: "pointer" } },
            uploadedB64 ? "Uploaded ✓" : "Upload",
            h("input", { type: "file", accept: "image/*", style: { display: "none" }, onChange: handleUpload })
          )
        ),
        h("input", {
          className: "lv-input",
          style: { height: 32, fontSize: 12, marginBottom: 12 },
          placeholder: "Or paste direct image URL…",
          value: chosenUrl,
          onChange: (e) => {
            setChosenUrl(e.target.value);
            setFallbackUrl("");
            setUploadedB64("");
          },
        }),
        searching
          ? h("div", { className: "lv-empty", style: { padding: "28px 12px" } }, "Finding artist portraits…")
          : results.length > 0 &&
              h(
                "div",
                { className: "lv-art-grid", style: { marginBottom: 16 } },
                results.map((item, idx) =>
                  h(
                    "button",
                    {
                      key: item.url,
                      type: "button",
                      className: `lv-art-pick ${chosenUrl === item.url ? "selected" : ""}`,
                      style: { position: "relative" },
                      onClick: () => {
                        setChosenUrl(item.url);
                        setFallbackUrl(item.thumb || "");
                        setUploadedB64("");
                      },
                    },
                    h("span", { className: "lv-art-choice-badge" }, `#${item.rank || idx + 1}`),
                    h("img", { src: item.thumb || item.url, alt: item.label, style: { borderRadius: "50%" } }),
                    h("div", { className: "lv-truncate", style: { fontSize: 10.5, marginTop: 4, fontWeight: 600, textAlign: "center" } }, item.source)
                  )
                )
              ),
        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
          h("button", { className: "lv-btn lv-btn-ghost", onClick: onClose }, "Cancel"),
          h("button", { className: "lv-btn lv-btn-primary", disabled: saving, onClick: handleSave }, saving ? "Saving…" : "Save Photo")
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Artist Merge & Alias Manager Modal (e.g. Lonny Breaux -> Frank Ocean)
// ---------------------------------------------------------------------------
function ArtistMergeModal({ library, config, prefillSource = "", onClose, onMerged }) {
  const React = getReact();
  const h = React.createElement;
  const [subTab, setSubTab] = React.useState("merge");
  const [selectedSources, setSelectedSources] = React.useState(prefillSource ? [prefillSource] : []);
  const [targetArtist, setTargetArtist] = React.useState("");
  const [saveAlias, setSaveAlias] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  // Alias editor state
  const [aliases, setAliases] = React.useState(() => ({ ...(config?.artist_aliases || {}) }));
  const [newAliasFrom, setNewAliasFrom] = React.useState("");
  const [newAliasTo, setNewAliasTo] = React.useState("");

  const allArtistNames = React.useMemo(() => {
    const set = new Set();
    for (const a of library.artists || []) {
      if (a.name && a.name !== "Unknown Artist") set.add(a.name);
      for (const rv of a.raw_variants || []) {
        if (rv && rv !== "Unknown Artist") set.add(rv);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [library.artists]);

  const targetOptions = React.useMemo(
    () =>
      (library.artists || [])
        .filter((a) => a.name && a.name !== "Unknown Artist")
        .map((a) => ({ value: a.name, artworkUrl: a.artwork_url, meta: plural(a.track_count, "track") })),
    [library.artists]
  );

  const suggestions = library.artist_merge_suggestions || [];

  function toggleSource(name) {
    setSelectedSources((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }

  async function runMerge(sources, target) {
    if (!sources.length || !target.trim()) return notify("Choose at least one source artist and a target artist", true);
    setBusy(true);
    try {
      const res = await api("/api/artists/merge", {
        method: "POST",
        body: JSON.stringify({
          source_artists: sources,
          target_artist: target.trim(),
          save_alias: saveAlias,
        }),
      });
      notify(`Merged into "${target.trim()}" (${plural(res.updated_count || 0, "file")} updated)`);
      if (res.artist_aliases) setAliases(res.artist_aliases);
      setSelectedSources([]);
      setTargetArtist("");
      onMerged();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function saveAliasesMap(nextMap) {
    setBusy(true);
    try {
      const res = await api("/api/aliases", {
        method: "POST",
        body: JSON.stringify({ artist_aliases: nextMap }),
      });
      setAliases(res.artist_aliases || nextMap);
      notify("Saved artist alias rules");
      onMerged();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal" },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 } },
          h(
            "div",
            null,
            h("h2", { style: { margin: 0, fontSize: 19, display: "flex", alignItems: "center", gap: 8 } }, h(Icon, { name: "merge", size: 17 }), "Merge Artists & Aliases"),
            h("div", { style: { fontSize: 12, color: "var(--lv-subtext)", marginTop: 3 } }, "Keep aliases like Lonny Breaux → Frank Ocean unified across all files.")
          ),
          h("button", { className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),

        h(
          "div",
          { className: "lv-tabs", style: { marginBottom: 16 } },
          h("button", { className: `lv-tab ${subTab === "merge" ? "active" : ""}`, onClick: () => setSubTab("merge") }, "Merge Artists"),
          h("button", { className: `lv-tab ${subTab === "aliases" ? "active" : ""}`, onClick: () => setSubTab("aliases") }, `Alias Rules (${Object.keys(aliases).length})`)
        ),

        subTab === "merge" &&
          h(
            "div",
            null,
            suggestions.length > 0 &&
              h(
                "div",
                { style: { marginBottom: 18 } },
                h("div", { style: { fontSize: 11.5, fontWeight: 600, color: "var(--lv-subtext)", marginBottom: 8 } }, "Suggested Merges Found in Your Library"),
                h(
                  "div",
                  { style: { display: "flex", flexDirection: "column", gap: 6 } },
                  suggestions.map((s) =>
                    h(
                      "div",
                      {
                        key: `${s.source}->${s.target}`,
                        style: {
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "8px 12px",
                          borderRadius: 10,
                          background: "var(--lv-surface)",
                          fontSize: 13,
                        },
                      },
                      h(
                        "div",
                        null,
                        h("strong", null, s.source),
                        " → ",
                        h("strong", { style: { color: "var(--lv-accent)" } }, s.target),
                        h("span", { style: { fontSize: 11.5, color: "var(--lv-subtext)", marginLeft: 8 } }, `${s.reason} · ${plural(s.track_hits, "tag")}`)
                      ),
                      h("button", { className: "lv-btn lv-btn-primary lv-btn-sm", disabled: busy, onClick: () => runMerge([s.source], s.target) }, "Merge")
                    )
                  )
                )
              ),

            h("div", { style: { fontSize: 11.5, fontWeight: 600, color: "var(--lv-subtext)", marginBottom: 4 } }, "1. Select Artist(s) to Merge"),
            h(
              "div",
              { className: "lv-chip-wrap", style: { maxHeight: 150, overflowY: "auto", padding: "4px 0 12px" } },
              allArtistNames.map((name) =>
                h(
                  "button",
                  {
                    key: name,
                    type: "button",
                    className: `lv-chip ${selectedSources.includes(name) ? "selected" : ""}`,
                    onClick: () => toggleSource(name),
                  },
                  name
                )
              )
            ),

            h(
              "div",
              { className: "lv-field", style: { marginBottom: 12 } },
              h("label", null, "2. Merge Into Canonical Artist"),
              h(SearchableCombobox, {
                value: targetArtist,
                onChange: setTargetArtist,
                options: targetOptions,
                placeholder: "e.g. Frank Ocean",
                roundAvatar: true,
                iconName: "artist",
              })
            ),

            h(
              "label",
              { style: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, marginBottom: 16, cursor: "pointer" } },
              h("input", { type: "checkbox", checked: saveAlias, onChange: (e) => setSaveAlias(e.target.checked) }),
              "Save as permanent alias rule for future downloads & AI cleanup"
            ),

            h(
              "div",
              { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
              h("button", { className: "lv-btn lv-btn-ghost", onClick: onClose }, "Close"),
              h(
                "button",
                {
                  className: "lv-btn lv-btn-primary",
                  disabled: busy || !selectedSources.length || !targetArtist.trim(),
                  onClick: () => runMerge(selectedSources, targetArtist),
                },
                busy ? "Merging…" : `Merge ${plural(selectedSources.length, "Artist")}`
              )
            )
          ),

        subTab === "aliases" &&
          h(
            "div",
            null,
            h(
              "div",
              { style: { display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" } },
              h("input", {
                className: "lv-input",
                style: { flex: 1, minWidth: 140 },
                placeholder: "Alias (e.g. Lonny Breaux)",
                value: newAliasFrom,
                onChange: (e) => setNewAliasFrom(e.target.value),
              }),
              h("input", {
                className: "lv-input",
                style: { flex: 1, minWidth: 140 },
                placeholder: "Canonical (e.g. Frank Ocean)",
                value: newAliasTo,
                onChange: (e) => setNewAliasTo(e.target.value),
              }),
              h(
                "button",
                {
                  className: "lv-btn lv-btn-primary",
                  disabled: busy || !newAliasFrom.trim() || !newAliasTo.trim(),
                  onClick: () => {
                    const next = { ...aliases, [newAliasFrom.trim().toLowerCase()]: newAliasTo.trim() };
                    setNewAliasFrom("");
                    setNewAliasTo("");
                    saveAliasesMap(next);
                  },
                },
                "Add"
              )
            ),
            h(
              "div",
              { style: { maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 5 } },
              Object.entries(aliases)
                .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
                .map(([k, v]) =>
                  h(
                    "div",
                    {
                      key: k,
                      style: {
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "7px 11px",
                        borderRadius: 9,
                        background: "var(--lv-surface)",
                        fontSize: 12.5,
                      },
                    },
                    h("span", null, h("span", { style: { color: "var(--lv-subtext)" } }, k), " → ", h("strong", null, v)),
                    h(
                      "button",
                      {
                        className: "lv-btn lv-btn-icon lv-btn-danger",
                        title: "Remove alias",
                        onClick: () => {
                          const next = { ...aliases };
                          delete next[k];
                          saveAliasesMap(next);
                        },
                      },
                      h(Icon, { name: "close", size: 13 })
                    )
                  )
                )
            )
          )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Settings Modal (Folders, Formats, AI Provider & Connection Test)
// ---------------------------------------------------------------------------
function SettingsModal({ config, hostOs, osLabels, updateInfo: initialUpdateInfo, onUpdateInfo, onClose, onSaved }) {
  const React = getReact();
  const h = React.createElement;

  const [downloadDir, setDownloadDir] = React.useState(config?.download_dir || "");
  const [spotifyReadyDir, setSpotifyReadyDir] = React.useState(config?.spotify_ready_dir || "");
  const [watchedDirs, setWatchedDirs] = React.useState(config?.watched_dirs || []);
  const [defaultFormat, setDefaultFormat] = React.useState(config?.default_format || "best_spotify");
  const [organize, setOrganize] = React.useState(Boolean(config?.organize_by_artist_album));
  const [embedArt, setEmbedArt] = React.useState(config?.embed_artwork !== false);
  const [cleanTitles, setCleanTitles] = React.useState(config?.clean_titles !== false);
  const [deduplicatePairs, setDeduplicatePairs] = React.useState(config?.deduplicate_lossless_pairs !== false);
  const [foldSingleTrackAlbums, setFoldSingleTrackAlbums] = React.useState(Boolean(config?.fold_single_track_albums));
  const [normalizeLufs, setNormalizeLufs] = React.useState(Boolean(config?.normalize_lufs));
  const [activeTab, setActiveTab] = React.useState("folders"); // folders | downloads | ai | storage

  // YouTube / yt-dlp cookies settings
  const [ytCookiesMode, setYtCookiesMode] = React.useState(config?.yt_cookies_mode || "none");
  const [ytCookiesBrowser, setYtCookiesBrowser] = React.useState(config?.yt_cookies_browser || "firefox");
  const [ytCookiesFile, setYtCookiesFile] = React.useState(config?.yt_cookies_file || "");

  // AI Settings
  const [aiProvider, setAiProvider] = React.useState(config?.ai_provider || "auto");
  const [aiApiKey, setAiApiKey] = React.useState(config?.ai_api_key || "");
  const [aiModel, setAiModel] = React.useState(config?.ai_model || "");
  const [ollamaUrl, setOllamaUrl] = React.useState(config?.ollama_url || "http://127.0.0.1:11434");
  const [autoFetchArt, setAutoFetchArt] = React.useState(config?.auto_fetch_artwork !== false);
  const [preserveVersionTags, setPreserveVersionTags] = React.useState(config?.preserve_version_tags !== false);
  const [aiStatus, setAiStatus] = React.useState(null);
  const [testingAi, setTestingAi] = React.useState(false);
  const [testMsg, setTestMsg] = React.useState("");
  const [storageStats, setStorageStats] = React.useState(null);
  const [cleaningStorage, setCleaningStorage] = React.useState(false);
  const [cleanMsg, setCleanMsg] = React.useState("");
  const [picking, setPicking] = React.useState(null); // "download" | "watched" | "cookies" | null
  const [manualWatchedDir, setManualWatchedDir] = React.useState("");
  const [confirmOrganizeOpen, setConfirmOrganizeOpen] = React.useState(false);
  const [updateInfo, setUpdateInfo] = React.useState(initialUpdateInfo || null);
  const [copiedUpdateCmd, setCopiedUpdateCmd] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    api("/api/ai/status")
      .then((r) => setAiStatus(r.status))
      .catch(() => {});
    api("/api/storage")
      .then((r) => setStorageStats(r.storage))
      .catch(() => {});
    api("/api/update-check")
      .then((r) => {
        setUpdateInfo(r);
        if (onUpdateInfo) onUpdateInfo(r);
      })
      .catch(() => {});
  }, []);

  const updateCommand = React.useMemo(() => {
    const osKey = hostOs || detectClientOs();
    const fromApi = updateInfo?.update_commands?.[osKey];
    if (fromApi) return fromApi;
    return osKey === "windows"
      ? "git pull; powershell -ExecutionPolicy Bypass -File .\\install.ps1"
      : "git pull && ./install.sh";
  }, [hostOs, updateInfo]);

  function handleCopyUpdateCmd() {
    const cmd = updateCommand;
    if (!cmd) return;
    const done = () => {
      setCopiedUpdateCmd(true);
      notify("Update command copied");
      setTimeout(() => setCopiedUpdateCmd(false), 2000);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(cmd).then(done).catch(() => notify("Copy failed — select and copy manually", true));
    } else {
      notify("Select and copy the update command manually");
    }
  }

  async function handleCleanupStorage() {
    setCleaningStorage(true);
    setCleanMsg("");
    try {
      const res = await api("/api/maintenance/cleanup", {
        method: "POST",
        body: JSON.stringify({ clear_metadata_cache: false }),
      });
      setStorageStats(res.storage || storageStats);
      const reclaimed = Number(res.reclaimed_bytes || 0);
      const msg = reclaimed > 0 ? `Freed ${formatSize(reclaimed)} and compacted database` : "Storage is already compact";
      setCleanMsg(msg);
      notify(msg);
    } catch (err) {
      setCleanMsg(`Error: ${err.message}`);
      notify(err.message, true);
    } finally {
      setCleaningStorage(false);
    }
  }

  function appendWatchedDir(dirPath, { prepend = false } = {}) {
    const clean = String(dirPath || "").trim().replace(/^["']|["']$/g, "");
    if (!clean) return false;
    if (watchedDirs.some((d) => pathsEqual(d, clean))) {
      return false;
    }
    setWatchedDirs(prepend ? [clean, ...watchedDirs] : [...watchedDirs, clean]);
    return true;
  }

  async function pickPrimaryFolder() {
    if (picking) return;
    setPicking("download");
    try {
      const res = await api("/api/pick-folder", {
        method: "POST",
        body: JSON.stringify({ prompt: "Choose primary Spotify Local Files folder" }),
      });
      if (res.path) {
        setDownloadDir(res.path);
        appendWatchedDir(res.path, { prepend: true });
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      setPicking(null);
    }
  }

  async function pickSpotifyReadyFolder() {
    if (picking) return;
    setPicking("ready");
    try {
      const res = await api("/api/pick-folder", {
        method: "POST",
        body: JSON.stringify({ prompt: "Choose Spotify-ready M4A conversion output folder" }),
      });
      if (res.path) {
        setSpotifyReadyDir(res.path);
        appendWatchedDir(res.path);
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      setPicking(null);
    }
  }

  async function addWatchedFolder() {
    if (picking) return;
    setPicking("watched");
    try {
      const res = await api("/api/pick-folder", {
        method: "POST",
        body: JSON.stringify({ prompt: "Add a local music folder to watch" }),
      });
      if (res.path) appendWatchedDir(res.path);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setPicking(null);
    }
  }

  function addManualWatchedFolder() {
    const clean = manualWatchedDir.trim().replace(/^["']|["']$/g, "");
    if (!clean) return;
    appendWatchedDir(clean);
    setManualWatchedDir("");
  }

  async function pickCookiesFile() {
    if (picking) return;
    setPicking("cookies");
    try {
      const res = await api("/api/pick-file", {
        method: "POST",
        body: JSON.stringify({ prompt: "Choose exported cookies.txt file" }),
      });
      if (res.path) setYtCookiesFile(res.path);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setPicking(null);
    }
  }

  async function handleTestAi() {
    setTestingAi(true);
    setTestMsg("");
    try {
      const res = await api("/api/ai/test", {
        method: "POST",
        body: JSON.stringify({
          ai_provider: aiProvider,
          ai_api_key: aiApiKey.trim(),
          ai_model: aiModel.trim(),
          ollama_url: ollamaUrl.trim(),
        }),
      });
      setTestMsg(`Connected: ${res.provider} (${res.model})`);
      setAiStatus(res.status || aiStatus);
    } catch (err) {
      setTestMsg(`Error: ${err.message}`);
    } finally {
      setTestingAi(false);
    }
  }

  async function handleSave() {
    setBusy(true);
    try {
      const res = await api("/api/config", {
        method: "POST",
        body: JSON.stringify({
          download_dir: downloadDir,
          spotify_ready_dir: spotifyReadyDir.trim(),
          watched_dirs: watchedDirs,
          default_format: defaultFormat,
          organize_by_artist_album: organize,
          embed_artwork: embedArt,
          clean_titles: cleanTitles,
          deduplicate_lossless_pairs: deduplicatePairs,
          fold_single_track_albums: foldSingleTrackAlbums,
          normalize_lufs: normalizeLufs,
          yt_cookies_mode: ytCookiesMode,
          yt_cookies_browser: ytCookiesMode === "browser" ? ytCookiesBrowser : "",
          yt_cookies_file: ytCookiesMode === "file" ? ytCookiesFile.trim() : "",
          ai_provider: aiProvider,
          ai_api_key: aiApiKey.trim(),
          ai_model: aiModel.trim(),
          ollama_url: ollamaUrl.trim() || "http://127.0.0.1:11434",
          auto_fetch_artwork: autoFetchArt,
          preserve_version_tags: preserveVersionTags,
        }),
      });
      notify("Settings saved");
      onSaved(res.config);
      onClose();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  function handleOrganizeAll() {
    setConfirmOrganizeOpen(true);
  }

  async function executeOrganizeAll() {
    setConfirmOrganizeOpen(false);
    setBusy(true);
    try {
      const res = await api("/api/tracks/organize", {
        method: "POST",
        body: JSON.stringify({ base_dir: downloadDir }),
      });
      notify(`Organized ${plural(res.moved, "track")} (${res.skipped} already tidy)`);
      onSaved(config);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  const formatChoices = [
    { value: "best_spotify", label: "Best for Spotify (Auto M4A/MP3)" },
    { value: "best_raw", label: "Best Original Source (No Re-encode)" },
    { value: "m4a", label: "M4A (AAC)" },
    { value: "mp3", label: "MP3 (320 kbps)" },
    { value: "wav", label: "WAV (Lossless)" },
    { value: "flac", label: "FLAC (Lossless)" },
  ];

  const cookieModeChoices = [
    { value: "none", label: "Off (No Cookies)" },
    { value: "browser", label: "Import from Browser" },
    { value: "file", label: "Use Exported cookies.txt File" },
  ];

  const cookieBrowserChoices = [
    { value: "firefox", label: "Firefox (Recommended on Windows)" },
    { value: "chrome", label: "Google Chrome" },
    { value: "edge", label: "Microsoft Edge" },
    { value: "brave", label: "Brave" },
    { value: "safari", label: "Safari (macOS)" },
    { value: "opera", label: "Opera" },
    { value: "vivaldi", label: "Vivaldi" },
    { value: "chromium", label: "Chromium" },
  ];

  const aiChoices = [
    { value: "auto", label: "Auto (Cloud Key → Local Ollama → Music DB)" },
    { value: "groq", label: "Groq — Llama 3.3 70B (Free API Key)" },
    { value: "openrouter", label: "OpenRouter — Free Open-Source Models" },
    { value: "gemini", label: "Google Gemini — AI Studio Free Tier" },
    { value: "ollama", label: "Ollama — 100% Local (No Key)" },
    { value: "none", label: "Rules + MusicBrainz + iTunes Only" },
  ];

  const needsKey = ["auto", "groq", "openrouter", "gemini"].includes(aiProvider);
  const showOllama = ["auto", "ollama"].includes(aiProvider);

  const settingsTabs = [
    { id: "folders", label: "Folders" },
    { id: "downloads", label: "Downloads & Cookies" },
    { id: "ai", label: "AI & Tagging" },
    { id: "storage", label: "Storage" },
  ];

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal lv-settings-modal" },
        // Fixed Header + Segmented Tabs
        h(
          "div",
          { className: "lv-settings-header" },
          h(
            "div",
            { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 } },
            h(
              "div",
              { style: { display: "flex", alignItems: "baseline", gap: 8 } },
              h("h2", { style: { margin: 0, fontSize: 19 } }, "Settings"),
              updateInfo?.current_version &&
                h("span", { style: { fontSize: 12, color: "var(--lv-subtext)" } }, `v${updateInfo.current_version}`)
            ),
            h("button", { type: "button", className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
          ),
          h(
            "div",
            { className: "lv-seg-tabs", role: "tablist" },
            settingsTabs.map((st) =>
              h(
                "button",
                {
                  key: st.id,
                  type: "button",
                  role: "tab",
                  "aria-selected": activeTab === st.id,
                  className: `lv-seg-tab ${activeTab === st.id ? "active" : ""}`,
                  onClick: () => setActiveTab(st.id),
                },
                st.label
              )
            )
          )
        ),

        // Scrollable Tab Body (auto-hidden scrollbars)
        h(
          "div",
          { className: "lv-settings-body" },
          updateInfo?.update_available &&
            h(
              "div",
              { className: "lv-update-banner" },
              h(
                "div",
                { className: "lv-update-banner-head" },
                h(
                  "div",
                  null,
                  h(
                    "div",
                    { style: { fontSize: 13, fontWeight: 600 } },
                    `Update available: v${updateInfo.latest_version}`
                  ),
                  h(
                    "div",
                    { style: { fontSize: 11.5, color: "var(--lv-subtext)", marginTop: 2 } },
                    `Installed v${updateInfo.current_version} · Run in your SpotiVault folder to update both app and companion`
                  )
                ),
                updateInfo.release_url &&
                  h(
                    "a",
                    {
                      className: "lv-btn lv-btn-sm lv-btn-ghost",
                      href: updateInfo.release_url,
                      target: "_blank",
                      rel: "noopener noreferrer",
                    },
                    "Release notes"
                  )
              ),
              h(
                "div",
                { className: "lv-update-cmd-row" },
                h("code", { className: "lv-code lv-update-cmd" }, updateCommand),
                h(
                  "button",
                  { type: "button", className: "lv-btn lv-btn-sm", onClick: handleCopyUpdateCmd },
                  copiedUpdateCmd ? "Copied" : "Copy"
                )
              )
            ),
          activeTab === "folders" &&
            h(
              React.Fragment,
              null,
              h(
                "div",
                { className: "lv-field", style: { marginBottom: 14 } },
                h("label", null, "Download & Spotify Local Files Folder"),
                h(
                  "div",
                  { style: { display: "flex", gap: 8 } },
                  h("input", { className: "lv-input", value: downloadDir, onChange: (e) => setDownloadDir(e.target.value) }),
                  h("button", { type: "button", className: "lv-btn", disabled: Boolean(picking), onClick: pickPrimaryFolder }, picking === "download" ? "Opening…" : "Choose…")
                )
              ),
              h(
                "div",
                { className: "lv-field", style: { marginBottom: 14 } },
                h("label", null, "Spotify-Ready M4A Conversion Folder (Optional Override)"),
                h(
                  "div",
                  { style: { display: "flex", gap: 8 } },
                  h("input", {
                    className: "lv-input",
                    placeholder: `Default: ${downloadDir || "<Download Folder>"}${osLabels?.pathSep || "/"}<Artist>${osLabels?.pathSep || "/"}<Album>`,
                    value: spotifyReadyDir,
                    onChange: (e) => setSpotifyReadyDir(e.target.value),
                  }),
                  h("button", { type: "button", className: "lv-btn", disabled: Boolean(picking), onClick: pickSpotifyReadyFolder }, picking === "ready" ? "Opening…" : "Choose…"),
                  spotifyReadyDir &&
                    h("button", { type: "button", className: "lv-btn lv-btn-ghost", onClick: () => setSpotifyReadyDir("") }, "Default")
                ),
                h(
                  "div",
                  { style: { fontSize: 11.5, color: "var(--lv-subtext)", marginTop: 4 } },
                  "Converted M4A/MP3 copies save here as <Artist>/<Album>/ so archival FLACs stay untouched."
                )
              ),
              h(
                "div",
                { className: "lv-field", style: { marginBottom: 14 } },
                h(
                  "div",
                  { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 } },
                  h("label", { style: { margin: 0 } }, "Watched Folders (auto-scanned recursively)"),
                  h("button", { type: "button", className: "lv-btn lv-btn-sm", disabled: Boolean(picking), onClick: addWatchedFolder }, picking === "watched" ? "Opening…" : "+ Browse…")
                ),
                h(
                  "div",
                  { style: { display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 } },
                  watchedDirs.map((dir) =>
                    h(
                      "div",
                      {
                        key: dir,
                        style: {
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "7px 11px",
                          borderRadius: 9,
                          background: "var(--lv-surface)",
                          fontSize: 12.5,
                        },
                      },
                      h("span", { className: "lv-truncate" }, dir),
                      watchedDirs.length > 1 &&
                        h("button", { type: "button", className: "lv-btn lv-btn-sm lv-btn-ghost lv-btn-danger", onClick: () => setWatchedDirs(watchedDirs.filter((d) => !pathsEqual(d, dir))) }, "Remove")
                    )
                  )
                ),
                h(
                  "div",
                  { style: { display: "flex", gap: 8 } },
                  h("input", {
                    className: "lv-input",
                    placeholder: "Or paste a folder path to watch…",
                    value: manualWatchedDir,
                    onChange: (e) => setManualWatchedDir(e.target.value),
                    onKeyDown: (e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addManualWatchedFolder();
                      }
                    },
                  }),
                  h("button", { type: "button", className: "lv-btn lv-btn-sm", disabled: !manualWatchedDir.trim(), onClick: addManualWatchedFolder }, "Add")
                )
              ),
              h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 9, paddingTop: 10, borderTop: "1px solid var(--lv-hairline)", fontSize: 13 } },
                h(
                  "label",
                  { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } },
                  h("input", { type: "checkbox", checked: deduplicatePairs, onChange: (e) => setDeduplicatePairs(e.target.checked) }),
                  "Collapse matching FLAC + M4A pairs into one entry (syncs tag & cover edits to both files)"
                ),
                h(
                  "label",
                  { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } },
                  h("input", { type: "checkbox", checked: foldSingleTrackAlbums, onChange: (e) => setFoldSingleTrackAlbums(e.target.checked) }),
                  "Fold 1-track self-titled files into Singles instead of creating single-track album cards"
                )
              )
            ),

          activeTab === "downloads" &&
            h(
              React.Fragment,
              null,
              h(
                "div",
                { className: "lv-field", style: { marginBottom: 14 } },
                h("label", null, "Default Download Format"),
                h(GlassSelect, { value: defaultFormat, options: formatChoices, onChange: setDefaultFormat })
              ),
              h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 9, marginBottom: 16, fontSize: 13 } },
                h("label", { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } }, h("input", { type: "checkbox", checked: organize, onChange: (e) => setOrganize(e.target.checked) }), "Organize downloads into Artist / Album folders"),
                h("label", { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } }, h("input", { type: "checkbox", checked: embedArt, onChange: (e) => setEmbedArt(e.target.checked) }), "Square-crop & embed cover artwork on download"),
                h("label", { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } }, h("input", { type: "checkbox", checked: cleanTitles, onChange: (e) => setCleanTitles(e.target.checked) }), "Clean YouTube title tags like (Official Video)"),
                h("label", { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } }, h("input", { type: "checkbox", checked: normalizeLufs, onChange: (e) => setNormalizeLufs(e.target.checked) }), "Normalize audio loudness to -14 LUFS on download & conversion (matches Spotify volume)")
              ),
              h(
                "div",
                { style: { paddingTop: 14, borderTop: "1px solid var(--lv-hairline)" } },
                h("div", { style: { fontSize: 14, fontWeight: 600, marginBottom: 10 } }, "YouTube Cookies (Sign-In / Anti-Bot Fix)"),
                h(
                  "div",
                  { className: "lv-field", style: { marginBottom: 10 } },
                  h("label", null, "Cookie Source"),
                  h(GlassSelect, { value: ytCookiesMode, options: cookieModeChoices, onChange: setYtCookiesMode })
                ),
                ytCookiesMode === "browser" &&
                  h(
                    "div",
                    { className: "lv-field", style: { marginBottom: 6 } },
                    h("label", null, "Browser"),
                    h(GlassSelect, { value: ytCookiesBrowser, options: cookieBrowserChoices, onChange: setYtCookiesBrowser }),
                    h(
                      "div",
                      { style: { fontSize: 11.5, color: "var(--lv-subtext)", marginTop: 5 } },
                      "On Windows, Chrome & Edge lock their cookie store — Firefox or an exported cookies.txt file works most reliably."
                    )
                  ),
                ytCookiesMode === "file" &&
                  h(
                    "div",
                    { className: "lv-field", style: { marginBottom: 6 } },
                    h("label", null, "Netscape cookies.txt Path"),
                    h(
                      "div",
                      { style: { display: "flex", gap: 8 } },
                      h("input", {
                        className: "lv-input",
                        placeholder: "Path to exported YouTube cookies.txt",
                        value: ytCookiesFile,
                        onChange: (e) => setYtCookiesFile(e.target.value),
                      }),
                      h("button", { type: "button", className: "lv-btn", disabled: Boolean(picking), onClick: pickCookiesFile }, picking === "cookies" ? "Opening…" : "Choose…")
                    )
                  )
              )
            ),

          activeTab === "ai" &&
            h(
              React.Fragment,
              null,
              h("div", { style: { fontSize: 14, fontWeight: 600, marginBottom: 10, display: "flex", alignItems: "center", gap: 6 } }, h(Icon, { name: "sparkles", size: 15 }), "AI Metadata & Tagging Assistant"),
              h(
                "div",
                { className: "lv-field", style: { marginBottom: 12 } },
                h("label", null, "AI Provider"),
                h(GlassSelect, { value: aiProvider, options: aiChoices, onChange: setAiProvider })
              ),
              needsKey &&
                h(
                  "div",
                  { className: "lv-field", style: { marginBottom: 12 } },
                  h("label", null, "Free API Key (Groq gsk_… / OpenRouter sk-or-… / Gemini AIza…)"),
                  h("input", {
                    className: "lv-input",
                    type: "password",
                    placeholder: "Optional — free key from console.groq.com, openrouter.ai, or aistudio.google.com",
                    value: aiApiKey,
                    onChange: (e) => setAiApiKey(e.target.value),
                  })
                ),
              showOllama &&
                h(
                  "div",
                  { className: "lv-form-grid", style: { marginBottom: 12 } },
                  h(
                    "div",
                    { className: "lv-field" },
                    h("label", null, "Ollama Local URL"),
                    h("input", { className: "lv-input", value: ollamaUrl, onChange: (e) => setOllamaUrl(e.target.value) })
                  ),
                  h(
                    "div",
                    { className: "lv-field" },
                    h("label", null, aiStatus?.ollama_models?.length ? `Model (${aiStatus.ollama_models.length} local detected)` : "Model Override (Optional)"),
                    h("input", {
                      className: "lv-input",
                      placeholder: aiStatus?.ollama_models?.[0] || "Blank = smart default",
                      value: aiModel,
                      onChange: (e) => setAiModel(e.target.value),
                    })
                  )
                ),
              !showOllama &&
                aiProvider !== "none" &&
                h(
                  "div",
                  { className: "lv-field", style: { marginBottom: 12 } },
                  h("label", null, "Model Override (Optional)"),
                  h("input", { className: "lv-input", placeholder: "Leave blank for recommended default", value: aiModel, onChange: (e) => setAiModel(e.target.value) })
                ),
              h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 16 } },
                h("button", { type: "button", className: "lv-btn lv-btn-sm", disabled: testingAi, onClick: handleTestAi }, testingAi ? "Testing…" : "Test AI Connection"),
                testMsg &&
                  h("span", { style: { fontSize: 12, color: testMsg.startsWith("Error") ? "var(--lv-danger)" : "var(--lv-success)" } }, testMsg)
              ),
              h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: 9, paddingTop: 12, borderTop: "1px solid var(--lv-hairline)", fontSize: 13 } },
                h("label", { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } }, h("input", { type: "checkbox", checked: autoFetchArt, onChange: (e) => setAutoFetchArt(e.target.checked) }), "Auto-fetch ranked cover art during AI cleanup (Genius · iTunes · Deezer)"),
                h("label", { style: { display: "flex", alignItems: "center", gap: 9, cursor: "pointer" } }, h("input", { type: "checkbox", checked: preserveVersionTags, onChange: (e) => setPreserveVersionTags(e.target.checked) }), "Keep version & live tags like [V3] / (Live) during AI cleanup")
              )
            ),

          activeTab === "storage" &&
            h(
              React.Fragment,
              null,
              storageStats
                ? h(
                    "div",
                    { style: { display: "flex", flexDirection: "column", gap: 14 } },
                    h(
                      "div",
                      { className: "lv-stats-grid", style: { marginBottom: 0 } },
                      h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val", style: { fontSize: 18 } }, formatSize(storageStats.total_companion_bytes)), h("div", { className: "lv-stat-label" }, "Companion Total")),
                      h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val", style: { fontSize: 18 } }, formatSize(storageStats.database?.bytes)), h("div", { className: "lv-stat-label" }, "Index DB")),
                      h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val", style: { fontSize: 18 } }, formatSize(storageStats.art_cache?.bytes)), h("div", { className: "lv-stat-label" }, `Art Cache (${storageStats.art_cache?.files || 0})`)),
                      h("div", { className: "lv-stat-card" }, h("div", { className: "lv-stat-val", style: { fontSize: 18 } }, formatSize(storageStats.metadata_cache?.bytes)), h("div", { className: "lv-stat-label" }, "AI Cache"))
                    ),
                    h(
                      "div",
                      { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "12px 14px", borderRadius: 12, background: "var(--lv-surface)" } },
                      h(
                        "div",
                        null,
                        h("div", { style: { fontSize: 13, fontWeight: 600 } }, "Database & Cache Maintenance"),
                        h("div", { style: { fontSize: 11.5, color: "var(--lv-subtext)", marginTop: 2 } }, `Logs: ${formatSize(storageStats.logs?.bytes)} · Compacts SQLite & prunes stale thumbnails`)
                      ),
                      h(
                        "button",
                        { type: "button", className: "lv-btn lv-btn-sm", disabled: cleaningStorage, onClick: handleCleanupStorage },
                        cleaningStorage ? "Optimizing…" : "Optimize & Clean"
                      )
                    ),
                    cleanMsg &&
                      h("div", { style: { fontSize: 12, color: cleanMsg.startsWith("Error") ? "var(--lv-danger)" : "var(--lv-success)" } }, cleanMsg)
                  )
                : h("div", { style: { fontSize: 13, color: "var(--lv-subtext)" } }, "Loading storage statistics…"),
              h(
                "div",
                { style: { marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--lv-hairline)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" } },
                h(
                  "div",
                  null,
                  h("div", { style: { fontSize: 13, fontWeight: 600 } }, "Organize Existing Library"),
                  h("div", { style: { fontSize: 11.5, color: "var(--lv-subtext)", marginTop: 2 } }, "Move indexed tracks into <Artist>/<Album>/<Track> folders under your download directory.")
                ),
                h("button", { type: "button", className: "lv-btn lv-btn-sm", disabled: busy, onClick: handleOrganizeAll }, "Organize Library…")
              )
            )
        ),

        // Sticky Save / Cancel Footer
        h(
          "div",
          { className: "lv-settings-footer" },
          h("button", { type: "button", className: "lv-btn lv-btn-sm lv-btn-ghost", disabled: busy, onClick: handleOrganizeAll }, "Organize Library…"),
          h(
            "div",
            { style: { display: "flex", gap: 8 } },
            h("button", { type: "button", className: "lv-btn lv-btn-ghost", onClick: onClose }, "Cancel"),
            h("button", { type: "button", className: "lv-btn lv-btn-primary", disabled: busy, onClick: handleSave }, busy ? "Saving…" : "Save")
          )
        )
      ),
      confirmOrganizeOpen &&
        (() => {
          const sep = osLabels?.pathSep || "/";
          const cleanBase = String(downloadDir || "").replace(/[\\/]+$/, "");
          return h(ConfirmModal, {
            title: "Organize Library Folders",
            message: `Move all indexed tracks into "${cleanBase}${sep}<Artist>${sep}<Album>${sep}<Track>"?`,
            confirmLabel: "Organize",
            onCancel: () => setConfirmOrganizeOpen(false),
            onConfirm: executeOrganizeAll,
          });
        })()
    )
  );
}

// ---------------------------------------------------------------------------
// Wi-Fi Send to Phone (Opt-In Ephemeral LAN QR Transfer Modal)
// ---------------------------------------------------------------------------
function QrTransferModal({ tracks, label, onClose }) {
  const React = getReact();
  const h = React.createElement;
  const [session, setSession] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [remaining, setRemaining] = React.useState(0);
  const tokenRef = React.useRef(null);

  React.useEffect(() => {
    let disposed = false;
    setLoading(true);
    setError("");
    api("/api/transfer/create", {
      method: "POST",
      body: JSON.stringify({
        track_ids: (tracks || []).map((t) => t.id),
        label: label || (tracks?.[0]?.title || "SpotiVault"),
        ttl_seconds: 300,
      }),
    })
      .then((res) => {
        if (disposed) {
          if (res.token) api(`/api/transfer/${encodeURIComponent(res.token)}`, { method: "DELETE" }).catch(() => {});
          return;
        }
        tokenRef.current = res.token;
        setSession(res);
        setRemaining(Number(res.expires_in) || 300);
      })
      .catch((err) => {
        if (!disposed) setError(err.message || "Could not start Wi-Fi transfer");
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });

    return () => {
      disposed = true;
      if (tokenRef.current) {
        api(`/api/transfer/${encodeURIComponent(tokenRef.current)}`, { method: "DELETE" }).catch(() => {});
        tokenRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {
      setRemaining((r) => (r > 0 ? r - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [session]);

  const qrDataUri = React.useMemo(() => {
    if (!session?.qr_svg) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(session.qr_svg)}`;
  }, [session?.qr_svg]);

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal", style: { width: "min(440px, 94vw)" } },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 } },
          h("h2", { style: { margin: 0, fontSize: 18, display: "flex", alignItems: "center", gap: 8 } }, h(Icon, { name: "qr", size: 17 }), "Send to Phone (Wi-Fi)"),
          h("button", { type: "button", className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),
        loading && h("div", { style: { padding: "36px 0", textAlign: "center", fontSize: 13, color: "var(--lv-subtext)" } }, "Preparing ephemeral transfer link…"),
        error && h("div", { style: { padding: "16px", borderRadius: 10, background: "rgba(255,69,58,0.14)", color: "var(--lv-danger)", fontSize: 13 } }, error),
        session &&
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" } },
            qrDataUri &&
              h(
                "div",
                { className: "lv-qr-box" },
                h("img", { src: qrDataUri, alt: "QR code for local Wi-Fi transfer", style: { width: 208, height: 208, display: "block" } })
              ),
            h("div", { className: "lv-truncate", style: { fontWeight: 600, fontSize: 14, maxWidth: "100%" } }, session.filename),
            h(
              "div",
              { style: { fontSize: 12, color: "var(--lv-subtext)" } },
              `${plural(session.track_count, "track")} · ${formatSize(session.total_size)} · ${remaining > 0 ? `Expires in ${formatDuration(remaining)}` : "Expired"}`
            ),
            h(
              "div",
              { style: { display: "flex", gap: 6, width: "100%", alignItems: "center" } },
              h("input", { className: "lv-input", readOnly: true, value: session.url, style: { fontSize: 11.5 } }),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-btn lv-btn-sm",
                  onClick: () => {
                    navigator.clipboard?.writeText?.(session.url).catch(() => {});
                    notify("Transfer URL copied");
                  },
                },
                "Copy"
              )
            ),
            h(
              "div",
              { style: { fontSize: 11.5, color: "var(--lv-subtext)", lineHeight: 1.4 } },
              "Scan with your phone on the same Wi-Fi network. Link closes automatically after download or when you close this dialog."
            )
          ),
        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", marginTop: 16 } },
          h("button", { type: "button", className: "lv-btn lv-btn-primary", onClick: onClose }, "Close & Stop Sharing")
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Synced Lyrics (.lrc) Modal (LRCLIB Fetch + Local Sidecar Editor/Upload)
// ---------------------------------------------------------------------------
function LyricsModal({ track, onSaved, onClose }) {
  const React = getReact();
  const h = React.createElement;
  const [loading, setLoading] = React.useState(true);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [fetching, setFetching] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [text, setText] = React.useState("");
  const [hasSidecar, setHasSidecar] = React.useState(false);
  const [sidecarPath, setSidecarPath] = React.useState("");
  const [statusMsg, setStatusMsg] = React.useState("");
  const fileRef = React.useRef(null);

  React.useEffect(() => {
    let disposed = false;
    api(`/api/tracks/${encodeURIComponent(track.id)}/lyrics`)
      .then((res) => {
        if (disposed) return;
        setLoadFailed(false);
        setHasSidecar(Boolean(res.has_sidecar));
        setSidecarPath(res.sidecar_path || "");
        setText(res.synced_lyrics || res.plain_lyrics || "");
      })
      .catch((err) => {
        if (!disposed) {
          setLoadFailed(true);
          setStatusMsg(`Error: ${err.message}`);
        }
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [track.id]);

  async function handleFetchLrclib() {
    setFetching(true);
    setStatusMsg("");
    try {
      const res = await api(`/api/tracks/${encodeURIComponent(track.id)}/lyrics/fetch`, {
        method: "POST",
        body: JSON.stringify({ save: false }),
      });
      const srcLabel =
        res.source === "netease" ? "NetEase" : res.source === "lyrics.ovh" ? "lyrics.ovh" : "LRCLIB";
      if (!res.found) {
        setStatusMsg("No match across LRCLIB, NetEase, or lyrics.ovh — search Genius or paste/attach a local .lrc file.");
      } else {
        setText(res.synced_lyrics || res.plain_lyrics || "");
        setStatusMsg(
          res.synced_lyrics
            ? `Loaded synced .lrc lyrics from ${srcLabel} (click Save Sidecar to keep).`
            : `Loaded plain lyrics from ${srcLabel} (click Save Sidecar to keep).`
        );
      }
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setFetching(false);
    }
  }

  const geniusSearchUrl = `https://genius.com/search?q=${encodeURIComponent(
    `${track.primary_artist || track.artist || ""} ${track.title || ""}`.trim()
  )}`;

  async function handleSave() {
    setSaving(true);
    setStatusMsg("");
    try {
      const res = await api(`/api/tracks/${encodeURIComponent(track.id)}/lyrics`, {
        method: "POST",
        body: JSON.stringify({ lyrics: text, delete_if_empty: true }),
      });
      setHasSidecar(Boolean(res.has_sidecar));
      setStatusMsg(res.has_sidecar ? "Saved .lrc sidecar file next to audio." : "Removed empty .lrc sidecar.");
      notify(res.has_sidecar ? "Lyrics .lrc saved" : "Lyrics .lrc removed");
      if (window.__LV_LYRICS_CACHE__ instanceof Map) {
        window.__LV_LYRICS_CACHE__.delete(`id:${track.id}`);
        window.__LV_LYRICS_CACHE__.delete(`${String(track.artist || "").trim().toLowerCase()}::${String(track.title || "").trim().toLowerCase()}`);
      }
      onSaved?.();
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  function handleUploadFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setText(String(reader.result || ""));
      setStatusMsg(`Loaded ${file.name} — click Save .lrc Sidecar to store next to track.`);
    };
    reader.readAsText(file);
  }

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal" },
        h("input", { ref: fileRef, type: "file", accept: ".lrc,.txt,text/plain", style: { display: "none" }, onChange: handleUploadFile }),
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 } },
          h(
            "div",
            { style: { minWidth: 0 } },
            h("h2", { style: { margin: 0, fontSize: 18, display: "flex", alignItems: "center", gap: 8 } }, h(Icon, { name: "lyrics", size: 17 }), "Lyrics (.lrc)"),
            h("div", { className: "lv-truncate", style: { fontSize: 12.5, color: "var(--lv-subtext)", marginTop: 2 } }, `${track.title} — ${track.artist}`)
          ),
          h("button", { type: "button", className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),
        h(
          "div",
          { style: { display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10, alignItems: "center" } },
          h(
            "button",
            { type: "button", className: "lv-btn lv-btn-sm lv-btn-soft", disabled: fetching, onClick: handleFetchLrclib },
            h(Icon, { name: "search", size: 13 }),
            fetching ? "Searching sources…" : "Auto-Fetch Lyrics"
          ),
          h(
            "button",
            { type: "button", className: "lv-btn lv-btn-sm", onClick: () => fileRef.current?.click() },
            h(Icon, { name: "upload", size: 13 }),
            "Attach Local .lrc…"
          ),
          h(
            "a",
            {
              href: geniusSearchUrl,
              target: "_blank",
              rel: "noopener noreferrer",
              className: "lv-btn lv-btn-sm lv-btn-ghost",
              style: { textDecoration: "none" },
            },
            "Search Genius ↗"
          ),
          hasSidecar && h("span", { className: "lv-ready-pill ready" }, "Sidecar .lrc Saved")
        ),
        loading
          ? h("div", { style: { padding: "24px 0", textAlign: "center", fontSize: 13, color: "var(--lv-subtext)" } }, "Loading lyrics…")
          : h("textarea", {
              className: "lv-input lv-lrc-editor",
              placeholder: "[00:12.40] Paste synced LRC timestamps or plain lyrics here…",
              value: text,
              onChange: (e) => setText(e.target.value),
            }),
        sidecarPath && h("div", { className: "lv-truncate", style: { fontSize: 11, color: "var(--lv-subtext)", marginTop: 6 } }, sidecarPath),
        statusMsg &&
          h(
            "div",
            { style: { fontSize: 12, marginTop: 6, color: statusMsg.startsWith("Error") ? "var(--lv-danger)" : "var(--lv-subtext)" } },
            statusMsg
          ),
        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 } },
          h("button", { type: "button", className: "lv-btn lv-btn-ghost", onClick: onClose }, "Close"),
          h("button", { type: "button", className: "lv-btn lv-btn-primary", disabled: saving || loading || (loadFailed && !text.trim()), onClick: handleSave }, saving ? "Saving…" : "Save .lrc Sidecar")
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Track Technical Inspector Drawer (Codec, Bit Depth, Path, Cover, Spotify Match)
// ---------------------------------------------------------------------------
function TrackInspectorModal({ track, spItem, osLabels, onOpenLyrics, onReveal, onConvert, onClose }) {
  const React = getReact();
  const h = React.createElement;
  const [data, setData] = React.useState(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let disposed = false;
    api(`/api/tracks/${encodeURIComponent(track.id)}/inspect`)
      .then((res) => {
        if (!disposed) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [track.id]);

  const tech = data?.technical || {};
  const paired = data?.paired_track || null;
  const rows = [
    ["Container / Format", `${String(track.ext || "").toUpperCase()}${tech.container ? ` (${tech.container})` : ""}`],
    ["Audio Codec", tech.codec_long_name || track.codec || "Unknown"],
    ["Bitrate", track.bitrate ? `${track.bitrate} kbps` : "Variable / Unknown"],
    ["Sample Rate", track.sample_rate ? `${(track.sample_rate / 1000).toFixed(1)} kHz (${track.sample_rate} Hz)` : "Unknown"],
    ["Bit Depth / Format", tech.bit_depth ? `${tech.bit_depth}-bit${tech.sample_fmt ? ` (${tech.sample_fmt})` : ""}` : tech.sample_fmt || "Lossy / N/A"],
    ["Channels", track.channels ? `${track.channels} ch` : "Unknown"],
    ["Duration & Size", `${formatDuration(track.duration)} · ${formatSize(track.size)}`],
    ["Cover Art", tech.artwork_width ? `${tech.artwork_width} × ${tech.artwork_height} px (${tech.artwork_codec || "Embedded"})` : track.has_artwork ? "Embedded" : "None"],
    ["Sidecar Lyrics", data?.lyrics?.has_sidecar ? "Found (.lrc)" : "None"],
  ];

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal lv-inspector-modal" },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 } },
          h("h2", { style: { margin: 0, fontSize: 17, display: "flex", alignItems: "center", gap: 7 } }, h(Icon, { name: "info", size: 16 }), "Track Inspector"),
          h("button", { type: "button", className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
        ),
        h(
          "div",
          { style: { display: "flex", gap: 12, alignItems: "center", marginBottom: 16 } },
          h("div", { className: "lv-track-thumb", style: { width: 56, height: 56, flexShrink: 0 } }, h(SafeArt, { src: track.artwork_url ? `${API_BASE}${track.artwork_url}` : null, iconSize: 22 })),
          h(
            "div",
            { style: { minWidth: 0, flex: 1 } },
            h("div", { className: "lv-truncate", style: { fontWeight: 700, fontSize: 15 } }, track.title),
            h("div", { className: "lv-truncate", style: { fontSize: 12.5, color: "var(--lv-subtext)" } }, `${track.artist} · ${track.album || "Single"}`)
          )
        ),
        loading
          ? h("div", { style: { fontSize: 12.5, color: "var(--lv-subtext)", padding: "12px 0" } }, "Inspecting stream headers…")
          : h(
              "div",
              { className: "lv-inspector-grid" },
              rows.map(([k, v]) =>
                h(
                  "div",
                  { key: k, className: "lv-inspector-row" },
                  h("span", { className: "lv-inspector-key" }, k),
                  h("span", { className: "lv-inspector-val" }, v)
                )
              )
            ),
        h(
          "div",
          { className: "lv-inspector-section" },
          h("div", { className: "lv-inspector-sec-title" }, "File Path"),
          h("code", { className: "lv-code", style: { display: "block", wordBreak: "break-all", fontSize: 11.5 } }, track.path),
          h(
            "div",
            { style: { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" } },
            h(
              "button",
              {
                type: "button",
                className: "lv-btn lv-btn-sm",
                onClick: () => {
                  navigator.clipboard?.writeText?.(track.path).catch(() => {});
                  notify("File path copied");
                },
              },
              "Copy Path"
            ),
            h("button", { type: "button", className: "lv-btn lv-btn-sm", onClick: () => onReveal?.(track) }, osLabels?.revealLabel || "Show in File Manager"),
            h("button", { type: "button", className: "lv-btn lv-btn-sm", onClick: () => { onClose(); onOpenLyrics?.(track); } }, h(Icon, { name: "lyrics", size: 12 }), "Lyrics")
          )
        ),
        paired &&
          h(
            "div",
            { className: "lv-inspector-section" },
            h("div", { className: "lv-inspector-sec-title" }, "Paired Lossless Archive"),
            h("div", { style: { fontSize: 12, color: "var(--lv-subtext)", marginBottom: 4 } }, `${String(paired.ext || "").toUpperCase()} · ${paired.bitrate || 0} kbps · ${formatSize(paired.size)}`),
            h("code", { className: "lv-code", style: { display: "block", wordBreak: "break-all", fontSize: 11 } }, paired.path)
          ),
        h(
          "div",
          { className: "lv-inspector-section" },
          h("div", { className: "lv-inspector-sec-title" }, "Spotify Match Diagnostics"),
          spItem
            ? h(
                "div",
                { style: { fontSize: 12, display: "flex", flexDirection: "column", gap: 4 } },
                h("span", { className: "lv-ready-pill ready", style: { alignSelf: "flex-start" } }, spItem.isImported ? "Matched (Cloud Imported)" : `Matched (${spItem.source || "local"})`),
                h("code", { className: "lv-code", style: { display: "block", wordBreak: "break-all", fontSize: 11 } }, spItem.uri)
              )
            : h(
                "div",
                { style: { fontSize: 12, color: "var(--lv-subtext)", display: "flex", flexDirection: "column", gap: 6 } },
                h(
                  "div",
                  null,
                  !track.spotify_compatible
                    ? `Format .${track.ext} is not natively supported by Spotify Desktop (MP3/M4A/MP4 only).`
                    : "Not matched in Spotify's LocalFilesAPI yet — make sure this folder is enabled in Spotify Settings → Local Files."
                ),
                !track.spotify_compatible &&
                  onConvert &&
                  h(
                    "button",
                    { type: "button", className: "lv-btn lv-btn-sm lv-btn-primary", style: { alignSelf: "flex-start" }, onClick: () => { onConvert(track); onClose(); } },
                    h(Icon, { name: "convert", size: 12 }),
                    "Convert to Spotify M4A"
                  )
              )
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Side-by-Side Duplicate Resolver Modal
// ---------------------------------------------------------------------------
function DuplicateResolverModal({ library, resolvedByTrackId, osLabels, onTrashTrack, onTrashAllRedundant, onClose }) {
  const React = getReact();
  const h = React.createElement;
  const groups = library?.duplicates?.groups || [];
  const tracksById = React.useMemo(() => {
    const m = new Map();
    for (const t of library?.tracks || []) m.set(t.id, t);
    return m;
  }, [library?.tracks]);

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onClose() },
      h(
        "div",
        { className: "lv-sheet lv-modal lv-modal-wide" },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, gap: 10, flexWrap: "wrap" } },
          h(
            "div",
            null,
            h("h2", { style: { margin: 0, fontSize: 19 } }, "Duplicate Resolver"),
            h("div", { style: { fontSize: 12.5, color: "var(--lv-subtext)", marginTop: 2 } }, `${plural(groups.length, "duplicate group")} found across folders & formats`)
          ),
          h(
            "div",
            { style: { display: "flex", gap: 8, alignItems: "center" } },
            (library?.stats?.redundant_duplicate_count || 0) > 0 &&
              h(
                "button",
                { type: "button", className: "lv-btn lv-btn-sm lv-btn-danger", onClick: onTrashAllRedundant },
                h(Icon, { name: "trash", size: 13 }),
                `${osLabels?.trashShort || "Trash"} ${library.stats.redundant_duplicate_count} Recommended`
              ),
            h("button", { type: "button", className: "lv-btn lv-btn-icon", onClick: onClose }, h(Icon, { name: "close" }))
          )
        ),
        groups.length === 0
          ? h("div", { className: "lv-empty", style: { padding: "32px 12px" } }, "No duplicate tracks left!")
          : h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: 14 } },
              groups.map((grp, idx) => {
                const items = (grp.track_ids || []).map((id) => tracksById.get(id)).filter(Boolean);
                if (items.length < 2) return null;
                return h(
                  "div",
                  { key: `${grp.recommended_keep_id}-${idx}`, className: "lv-dup-group" },
                  h(
                    "div",
                    { style: { fontSize: 13, fontWeight: 600, marginBottom: 8 } },
                    `${items[0].title} — ${items[0].primary_artist || items[0].artist}`
                  ),
                  h(
                    "div",
                    { className: "lv-dup-grid" },
                    items.map((tr) => {
                      const isRec = tr.id === grp.recommended_keep_id;
                      const spReady = Boolean(resolvedByTrackId?.get?.(tr.id));
                      return h(
                        "div",
                        { key: tr.id, className: `lv-dup-card ${isRec ? "recommended" : ""}` },
                        h(
                          "div",
                          { style: { display: "flex", alignItems: "center", gap: 9, marginBottom: 8 } },
                          h("div", { className: "lv-track-thumb", style: { width: 38, height: 38, flexShrink: 0 } }, h(SafeArt, { src: tr.artwork_url ? `${API_BASE}${tr.artwork_url}` : null, iconSize: 14 })),
                          h(
                            "div",
                            { style: { flex: 1, minWidth: 0 } },
                            h("div", { style: { display: "flex", alignItems: "center", gap: 5 } }, h("strong", { style: { fontSize: 12.5 } }, `${String(tr.ext || "").toUpperCase()} · ${tr.bitrate || 0}k`), isRec && h("span", { className: "lv-badge lv-badge-keep" }, "Keep")),
                            h("div", { className: "lv-truncate", style: { fontSize: 11.5, color: "var(--lv-subtext)" } }, `${formatSize(tr.size)} · ${formatDuration(tr.duration)}${spReady ? " · In Spotify" : ""}`)
                          )
                        ),
                        h("div", { className: "lv-truncate", title: tr.path, style: { fontSize: 11, color: "var(--lv-subtext)", marginBottom: 8 } }, tr.folder),
                        h(
                          "button",
                          {
                            type: "button",
                            className: `lv-btn lv-btn-sm ${isRec ? "lv-btn-ghost" : "lv-btn-danger"}`,
                            style: { width: "100%" },
                            onClick: () => onTrashTrack([tr]),
                          },
                          h(Icon, { name: "trash", size: 12 }),
                          `Move to ${osLabels?.trashShort || "Trash"}`
                        )
                      );
                    })
                  )
                );
              })
            )
      )
    )
  );
}
