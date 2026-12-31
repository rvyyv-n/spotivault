/* SpotiVault — Core UI Primitives, Menus, Comboboxes & Memoized TrackRow */

function Portal({ children }) {
  const React = getReact();
  const h = React.createElement;
  if (!children) return null;
  if (Spicetify.ReactDOM?.createPortal) {
    return Spicetify.ReactDOM.createPortal(h("div", { className: "lv-portal" }, children), document.body);
  }
  return children;
}

// ---------------------------------------------------------------------------
// Minimal Stroke Icons
// ---------------------------------------------------------------------------
const ICON_SVG_STYLE = { flexShrink: 0 };
let _ICON_PATHS_CACHE = null;

function getIconPathsMap() {
  if (_ICON_PATHS_CACHE) return _ICON_PATHS_CACHE;
  const h = getReact().createElement;
  _ICON_PATHS_CACHE = {
    download: [
      h("path", { key: 1, d: "M12 3v12" }),
      h("path", { key: 2, d: "m7 10 5 5 5-5" }),
      h("path", { key: 3, d: "M5 20h14" }),
    ],
    play: [h("polygon", { key: 1, points: "6,4 20,12 6,20", fill: "currentColor", stroke: "none" })],
    pause: [
      h("rect", { key: 1, x: "6", y: "4", width: "4", height: "16", rx: "1", fill: "currentColor", stroke: "none" }),
      h("rect", { key: 2, x: "14", y: "4", width: "4", height: "16", rx: "1", fill: "currentColor", stroke: "none" }),
    ],
    queue: [
      h("path", { key: 1, d: "M4 6h16M4 12h10M4 18h10" }),
      h("path", { key: 2, d: "M18 14v6M15 17h6" }),
    ],
    playlistAdd: [
      h("path", { key: 1, d: "M3 6h13M3 12h9M3 18h9" }),
      h("path", { key: 2, d: "M18 12v8M14 16h8" }),
    ],
    edit: [
      h("path", { key: 1, d: "M12 20h9" }),
      h("path", { key: 2, d: "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" }),
    ],
    more: [
      h("circle", { key: 1, cx: "5", cy: "12", r: "1.6", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 2, cx: "12", cy: "12", r: "1.6", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 3, cx: "19", cy: "12", r: "1.6", fill: "currentColor", stroke: "none" }),
    ],
    folder: [
      h("path", { key: 1, d: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" }),
    ],
    trash: [
      h("path", { key: 1, d: "M3 6h18" }),
      h("path", { key: 2, d: "M8 6V4h8v2" }),
      h("path", { key: 3, d: "M6 6l1 14h10l1-14" }),
    ],
    refresh: [
      h("path", { key: 1, d: "M21 12a9 9 0 1 1-2.64-6.36" }),
      h("path", { key: 2, d: "M21 3v6h-6" }),
    ],
    settings: [
      h("circle", { key: 1, cx: "12", cy: "12", r: "3" }),
      h("path", {
        key: 2,
        d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
      }),
    ],
    search: [
      h("circle", { key: 1, cx: "11", cy: "11", r: "7" }),
      h("path", { key: 2, d: "m20 20-3.5-3.5" }),
    ],
    music: [
      h("path", { key: 1, d: "M9 18V5l12-2v13" }),
      h("circle", { key: 2, cx: "6", cy: "18", r: "3" }),
      h("circle", { key: 3, cx: "18", cy: "16", r: "3" }),
    ],
    artist: [
      h("circle", { key: 1, cx: "12", cy: "8", r: "4" }),
      h("path", { key: 2, d: "M4 20c0-4 3.6-7 8-7s8 3 8 7" }),
    ],
    album: [
      h("circle", { key: 1, cx: "12", cy: "12", r: "9" }),
      h("circle", { key: 2, cx: "12", cy: "12", r: "2.5" }),
    ],
    back: [h("path", { key: 1, d: "m15 18-6-6 6-6" })],
    close: [h("path", { key: 1, d: "M18 6 6 18M6 6l12 12" })],
    chevronDown: [h("path", { key: 1, d: "m6 9 6 6 6-6" })],
    chevronUp: [h("path", { key: 1, d: "m18 15-6-6-6 6" })],
    chevronRight: [h("path", { key: 1, d: "m9 6 6 6-6 6" })],
    check: [h("path", { key: 1, d: "M20 6 9 17l-5-5" })],
    plus: [h("path", { key: 1, d: "M12 5v14M5 12h14" })],
    sparkles: [
      h("path", { key: 1, d: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z" }),
      h("path", { key: 2, d: "M19 3v4M17 5h4M5 17v4M3 19h4" }),
    ],
    merge: [
      h("circle", { key: 1, cx: "6", cy: "6", r: "2.5" }),
      h("circle", { key: 2, cx: "6", cy: "18", r: "2.5" }),
      h("circle", { key: 3, cx: "18", cy: "12", r: "2.5" }),
      h("path", { key: 4, d: "M8.5 7.5 15.5 11M8.5 16.5 15.5 13" }),
    ],
    image: [
      h("rect", { key: 1, x: "3", y: "3", width: "18", height: "18", rx: "3" }),
      h("circle", { key: 2, cx: "8.5", cy: "8.5", r: "1.5" }),
      h("path", { key: 3, d: "m21 15-5-5L5 21" }),
    ],
    checklist: [
      h("path", { key: 1, d: "m3 7 2 2 4-4M13 7h8M3 17l2 2 4-4M13 17h8" }),
    ],
    convert: [
      h("path", { key: 1, d: "M17 2l4 4-4 4" }),
      h("path", { key: 2, d: "M3 11V9a4 4 0 0 1 4-4h14" }),
      h("path", { key: 3, d: "M7 22l-4-4 4-4" }),
      h("path", { key: 4, d: "M21 13v2a4 4 0 0 1-4 4H3" }),
    ],
    clock: [
      h("circle", { key: 1, cx: "12", cy: "12", r: "9" }),
      h("path", { key: 2, d: "M12 7v5l3 2" }),
    ],
    upload: [
      h("path", { key: 1, d: "M12 16V4" }),
      h("path", { key: 2, d: "m7 9 5-5 5 5" }),
      h("path", { key: 3, d: "M4 17a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3" }),
    ],
    filter: [
      h("path", { key: 1, d: "M4 6h16M7 12h10M10 18h4" }),
    ],
    cloudCheck: [
      h("path", { key: 1, d: "M18 10h-1.26A6 6 0 1 0 7 16h11a4 4 0 0 0 0-8Z" }),
      h("path", { key: 2, d: "m9.5 13.2 1.8 1.8 3.7-3.8" }),
    ],
    cloudUpload: [
      h("path", { key: 1, d: "M16 16h2a4 4 0 0 0 .5-7.97A6 6 0 0 0 7 9.5a4.5 4.5 0 0 0 .5 8.97" }),
      h("path", { key: 2, d: "M12 19v-7m0 0-2.5 2.5M12 12l2.5 2.5" }),
    ],
    prev: [
      h("polygon", { key: 1, points: "19,20 9,12 19,4", fill: "currentColor", stroke: "none" }),
      h("line", { key: 2, x1: "5", y1: "5", x2: "5", y2: "19" }),
    ],
    next: [
      h("polygon", { key: 1, points: "5,4 15,12 5,20", fill: "currentColor", stroke: "none" }),
      h("line", { key: 2, x1: "19", y1: "5", x2: "19", y2: "19" }),
    ],
    volume: [
      h("polygon", { key: 1, points: "11,5 6,9 2,9 2,15 6,15 11,19", fill: "currentColor", stroke: "none" }),
      h("path", { key: 2, d: "M15.5 8.5a5 5 0 0 1 0 7" }),
      h("path", { key: 3, d: "M18.5 5.5a9 9 0 0 1 0 13" }),
    ],
    volumeMute: [
      h("polygon", { key: 1, points: "11,5 6,9 2,9 2,15 6,15 11,19", fill: "currentColor", stroke: "none" }),
      h("path", { key: 2, d: "m22 9-6 6M16 9l6 6" }),
    ],
    shuffle: [
      h("path", { key: 1, d: "M16 3h5v5" }),
      h("path", { key: 2, d: "M4 20 21 3" }),
      h("path", { key: 3, d: "M21 16v5h-5" }),
      h("path", { key: 4, d: "M15 15l6 6" }),
      h("path", { key: 5, d: "M4 4l5 5" }),
    ],
    link: [
      h("path", { key: 1, d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" }),
      h("path", { key: 2, d: "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" }),
    ],
    qr: [
      h("rect", { key: 1, x: "3", y: "3", width: "7", height: "7", rx: "1" }),
      h("rect", { key: 2, x: "14", y: "3", width: "7", height: "7", rx: "1" }),
      h("rect", { key: 3, x: "3", y: "14", width: "7", height: "7", rx: "1" }),
      h("path", { key: 4, d: "M14 14h3v3h-3zM19 14h2v2h-2zM14 19h2v2h-2zM18 18h3v3h-3z" }),
    ],
    lyrics: [
      h("path", { key: 1, d: "M4 6h16M4 11h12M4 16h9" }),
      h("circle", { key: 2, cx: "18", cy: "17", r: "2.5" }),
      h("path", { key: 3, d: "M20.5 17v-5.5" }),
    ],
    info: [
      h("circle", { key: 1, cx: "12", cy: "12", r: "9" }),
      h("path", { key: 2, d: "M12 16v-4M12 8h.01" }),
    ],
    grip: [
      h("circle", { key: 1, cx: "9", cy: "6", r: "1.2", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 2, cx: "15", cy: "6", r: "1.2", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 3, cx: "9", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 4, cx: "15", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 5, cx: "9", cy: "18", r: "1.2", fill: "currentColor", stroke: "none" }),
      h("circle", { key: 6, cx: "15", cy: "18", r: "1.2", fill: "currentColor", stroke: "none" }),
    ],
  };
  return _ICON_PATHS_CACHE;
}

function Icon({ name, size = 15 }) {
  const h = getReact().createElement;
  const paths = getIconPathsMap();
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.85,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      style: ICON_SVG_STYLE,
    },
    paths[name] || paths.music
  );
}

function SafeArt({ src, fallbackSrc = null, iconName = "music", iconSize = 24, className = "lv-cover-img" }) {
  const React = getReact();
  const h = React.createElement;
  const curKey = `${src || ""}\0${fallbackSrc || ""}`;
  const [errState, setErrState] = React.useState({ key: "", stage: 0 });
  const stage = errState.key === curKey ? errState.stage : 0; // 0=src, 1=fallbackSrc, 2=icon

  const activeSrc = stage === 0 ? src || fallbackSrc : stage === 1 && src && fallbackSrc && fallbackSrc !== src ? fallbackSrc : null;
  if (!activeSrc || stage >= 2) {
    return h(Icon, { name: iconName, size: iconSize });
  }
  return h("img", {
    className,
    src: activeSrc,
    alt: "",
    loading: "lazy",
    decoding: "async",
    onError: () => {
      const nextStage = stage === 0 && src && fallbackSrc && fallbackSrc !== src ? 1 : 2;
      setErrState({ key: curKey, stage: nextStage });
    },
  });
}

function CoverArt({ artworkUrl, fallbackArtworkUrl = null, round = false, fallbackIconSize = 32, onPlay }) {
  const h = getReact().createElement;
  const src = artworkUrl ? `${API_BASE}${artworkUrl}` : null;
  const fallbackSrc = fallbackArtworkUrl ? `${API_BASE}${fallbackArtworkUrl}` : null;
  return h(
    "div",
    { className: `lv-cover-wrap ${round ? "round" : ""}` },
    h(
      "div",
      { className: `lv-cover-media ${round ? "round" : ""}` },
      h(SafeArt, { src, fallbackSrc, iconName: round ? "artist" : "music", iconSize: fallbackIconSize })
    ),
    onPlay &&
      h(
        "button",
        {
          className: "lv-cover-play",
          title: "Play",
          onClick: (e) => {
            e.stopPropagation();
            onPlay();
          },
        },
        h(Icon, { name: "play", size: 16 })
      )
  );
}

// ---------------------------------------------------------------------------
// Custom Portal Glass Select (replaces ALL flaky native <select> elements)
// ---------------------------------------------------------------------------
function GlassSelect({
  value,
  options,
  onChange,
  pill = false,
  ghost = false,
  sortDir = null,
  onToggleDir = null,
  style = {},
}) {
  const React = getReact();
  const h = React.createElement;
  const btnRef = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const [pos, setPos] = React.useState({ left: 0, top: 0, width: 200 });

  const current = options.find((o) => o.value === value) || options[0] || { label: "" };
  const hasSubtitles = options.some((o) => o.sub);

  function openMenu() {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const alignRight = pill || ghost;
      const minW = hasSubtitles ? 290 : alignRight ? 192 : r.width;
      const menuW = Math.min(window.innerWidth - 20, Math.max(minW, r.width, 180));
      const estH = Math.min(340, options.length * (hasSubtitles ? 52 : 36) + 16);
      const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, alignRight ? r.right - menuW : r.left));
      const spaceBelow = window.innerHeight - r.bottom - 12;
      const top = spaceBelow >= estH ? r.bottom + 6 : Math.max(10, r.top - estH - 6);
      setPos({ left, top, width: menuW });
    }
    setOpen((prev) => !prev);
  }

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  return h(
    React.Fragment,
    null,
    h(
      "button",
      {
        ref: btnRef,
        type: "button",
        className: `lv-select-btn ${pill ? "pill" : ""} ${ghost ? "ghost" : ""} ${open ? "open" : ""}`,
        style,
        onClick: openMenu,
      },
      h("span", { className: "lv-truncate" }, current.label),
      h(
        "span",
        { style: { display: "inline-flex", alignItems: "center", gap: 3, color: "var(--lv-subtext)" } },
        sortDir && h(Icon, { name: sortDir === "asc" ? "chevronUp" : "chevronDown", size: 13 }),
        !sortDir && h(Icon, { name: "chevronDown", size: 13 })
      )
    ),
    open &&
      h(
        Portal,
        null,
        h("div", { className: "lv-menu-backdrop", onClick: () => setOpen(false) }),
        h(
          "div",
          {
            className: "lv-sheet lv-menu",
            style: { left: pos.left, top: pos.top, minWidth: pos.width, maxWidth: Math.max(pos.width, 320) },
          },
          options.map((opt) => {
            const active = opt.value === value;
            return h(
              "button",
              {
                key: opt.value,
                type: "button",
                className: `lv-menu-item ${active ? "active" : ""}`,
                style: opt.sub ? { alignItems: "flex-start" } : null,
                onClick: () => {
                  if (active && onToggleDir) {
                    onToggleDir();
                  } else {
                    onChange(opt.value);
                  }
                  setOpen(false);
                },
              },
              h(
                "div",
                { style: { flex: 1, minWidth: 0 } },
                h("div", { className: "lv-truncate" }, opt.label),
                opt.sub && h("div", { className: "lv-menu-sub" }, opt.sub)
              ),
              active &&
                h(
                  "span",
                  { style: { display: "inline-flex", alignItems: "center", gap: 4, color: "var(--lv-accent)", fontSize: 11, marginTop: opt.sub ? 2 : 0 } },
                  sortDir ? (sortDir === "asc" ? "↑" : "↓") : null,
                  h(Icon, { name: "check", size: 14 })
                )
            );
          })
        )
      )
  );
}

// ---------------------------------------------------------------------------
// Portaled Liquid Glass Overflow / Filter Menu Button
// ---------------------------------------------------------------------------
function OverflowMenu({
  items = [],
  triggerClassName = "lv-glass-icon-btn",
  triggerTitle = "More options",
  triggerContent = null,
  align = "right",
  disabled = false,
}) {
  const React = getReact();
  const h = React.createElement;
  const btnRef = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const [pos, setPos] = React.useState({ left: 0, top: 0, width: 224 });

  const visibleItems = items.filter(Boolean);

  function toggle() {
    if (disabled) return;
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const menuW = 228;
      const estH = Math.min(380, visibleItems.length * 36 + 18);
      const rawLeft = align === "left" ? r.left : r.right - menuW;
      const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, rawLeft));
      const spaceBelow = window.innerHeight - r.bottom - 12;
      const top = spaceBelow >= estH ? r.bottom + 6 : Math.max(10, r.top - estH - 6);
      setPos({ left, top, width: menuW });
    }
    setOpen((prev) => !prev);
  }

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  return h(
    React.Fragment,
    null,
    h(
      "button",
      {
        ref: btnRef,
        type: "button",
        className: triggerClassName,
        title: triggerTitle,
        "aria-label": triggerTitle,
        "aria-expanded": open ? "true" : "false",
        disabled,
        onClick: toggle,
      },
      triggerContent || h(Icon, { name: "more", size: 16 })
    ),
    open &&
      h(
        Portal,
        null,
        h("div", { className: "lv-menu-backdrop", onClick: () => setOpen(false) }),
        h(
          "div",
          { className: "lv-sheet lv-menu", style: { left: pos.left, top: pos.top, width: pos.width } },
          visibleItems.map((it, idx) => {
            if (it.type === "sep") {
              return h("div", { key: `sep-${idx}`, className: "lv-menu-sep" });
            }
            return h(
              "button",
              {
                key: it.key || it.label || idx,
                type: "button",
                className: `lv-menu-item ${it.active ? "active" : ""} ${it.danger ? "danger" : ""}`,
                disabled: Boolean(it.disabled),
                onClick: () => {
                  setOpen(false);
                  it.onClick?.();
                },
              },
              it.icon && h(Icon, { name: it.icon, size: 14 }),
              h("span", { className: "lv-truncate", style: { flex: 1 } }, it.label),
              it.badge !== undefined && it.badge !== null && it.badge !== "" &&
                h("span", { className: "lv-menu-badge" }, it.badge),
              it.active && h(Icon, { name: "check", size: 14 })
            );
          })
        )
      )
  );
}

// ---------------------------------------------------------------------------
// Searchable Combobox Dropdown (Artist / Album / Album Artist / Genre picker)
// ---------------------------------------------------------------------------
function SearchableCombobox({
  value,
  onChange,
  options = [],
  placeholder = "",
  roundAvatar = false,
  iconName = "artist",
}) {
  const React = getReact();
  const h = React.createElement;
  const wrapRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const [open, setOpen] = React.useState(false);
  const [hiIdx, setHiIdx] = React.useState(0);
  const [pos, setPos] = React.useState({ left: 0, top: 0, width: 240 });

  const q = (value || "").trim().toLowerCase();
  const filtered = React.useMemo(() => {
    const list = options.filter((o) => o && o.value);
    if (!q || q === "unknown artist" || q === "unknown album") return list.slice(0, 60);
    const starts = [];
    const contains = [];
    for (const o of list) {
      const low = o.value.toLowerCase();
      if (low.startsWith(q)) starts.push(o);
      else if (low.includes(q) || (o.sub || "").toLowerCase().includes(q)) contains.push(o);
    }
    return [...starts, ...contains].slice(0, 60);
  }, [options, q]);

  const exactExists = options.some((o) => o.value.toLowerCase() === q);
  const isGenericDraft = q === "unknown album" || q === "unknown artist";

  function syncPosition() {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    const spaceBelow = window.innerHeight - r.bottom - 14;
    const top = spaceBelow >= 180 ? r.bottom + 5 : Math.max(12, r.top - 245);
    setPos({ left: r.left, top, width: Math.max(r.width, 230) });
  }

  function openDrop() {
    syncPosition();
    setOpen(true);
    setHiIdx(0);
  }

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (e.target?.closest?.(".lv-combo-dropdown")) return;
      setOpen(false);
    };
    const onScroll = () => syncPosition();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  function pickOption(val) {
    onChange(val);
    setOpen(false);
  }

  return h(
    "div",
    { ref: wrapRef, className: "lv-combo-wrap" },
    h("input", {
      ref: inputRef,
      className: "lv-input",
      placeholder,
      value,
      onFocus: openDrop,
      onChange: (e) => {
        onChange(e.target.value);
        if (!open) openDrop();
        setHiIdx(0);
      },
      onKeyDown: (e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          if (!open) openDrop();
          else setHiIdx((i) => Math.min(filtered.length - 1, i + 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setHiIdx((i) => Math.max(0, i - 1));
        } else if (e.key === "Enter" && open && filtered[hiIdx]) {
          e.preventDefault();
          pickOption(filtered[hiIdx].value);
        } else if (e.key === "Escape") {
          setOpen(false);
        }
      },
    }),
    h(
      "button",
      {
        type: "button",
        tabIndex: -1,
        className: "lv-combo-toggle",
        title: "Choose from library",
        onMouseDown: (e) => {
          e.preventDefault();
          if (open) setOpen(false);
          else {
            inputRef.current?.focus();
            openDrop();
          }
        },
      },
      h(Icon, { name: open ? "chevronUp" : "chevronDown", size: 13 })
    ),
    open &&
      h(
        Portal,
        null,
        h(
          "div",
          {
            className: "lv-sheet lv-combo-dropdown",
            style: { left: pos.left, top: pos.top, width: pos.width },
            onMouseDown: (e) => e.preventDefault(),
          },
          filtered.length === 0 &&
            !q &&
            h("div", { style: { padding: "10px 12px", fontSize: 12, color: "var(--lv-subtext)" } }, "No existing entries yet — type a new name."),
          filtered.map((opt, idx) =>
            h(
              "button",
              {
                key: opt.value,
                type: "button",
                className: `lv-combo-opt ${opt.value.toLowerCase() === q ? "selected" : ""} ${idx === hiIdx ? "highlighted" : ""}`,
                onMouseEnter: () => setHiIdx(idx),
                onClick: () => pickOption(opt.value),
              },
              h(
                "div",
                { className: `lv-combo-avatar ${roundAvatar ? "round" : ""}` },
                h(SafeArt, {
                  src: opt.artworkUrl ? `${API_BASE}${opt.artworkUrl}` : null,
                  iconName,
                  iconSize: 13,
                })
              ),
              h(
                "div",
                { style: { minWidth: 0, flex: 1 } },
                h("div", { className: "lv-truncate" }, opt.value),
                opt.sub && h("div", { className: "lv-truncate", style: { fontSize: 11, color: "var(--lv-subtext)" } }, opt.sub)
              ),
              opt.meta && h("span", { className: "lv-combo-meta" }, opt.meta)
            )
          ),
          q &&
            !exactExists &&
            !isGenericDraft &&
            h(
              "button",
              {
                type: "button",
                className: "lv-combo-opt",
                style: { borderTop: filtered.length ? "1px solid var(--lv-hairline)" : "none", marginTop: filtered.length ? 3 : 0, color: "var(--lv-accent)" },
                onClick: () => pickOption(value.trim()),
              },
              h(Icon, { name: "plus", size: 13 }),
              h("span", { className: "lv-truncate" }, `Use "${value.trim()}"`)
            )
        )
      )
  );
}

// ---------------------------------------------------------------------------
// Multi-Artist Tag / Chip Combobox (supports multiple separate artists per track!)
// ---------------------------------------------------------------------------
function MultiArtistCombobox({
  value,
  onChange,
  options = [],
  placeholder = "Add artists (pick from library or type)…",
}) {
  const React = getReact();
  const h = React.createElement;
  const wrapRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const [draft, setDraft] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [hiIdx, setHiIdx] = React.useState(0);
  const [pos, setPos] = React.useState({ left: 0, top: 0, width: 260 });

  const selectedList = React.useMemo(() => splitArtistString(value), [value]);
  const selectedLower = React.useMemo(() => new Set(selectedList.map((a) => a.toLowerCase())), [selectedList]);

  const q = draft.trim().toLowerCase();
  const filtered = React.useMemo(() => {
    const list = options.filter((o) => o && o.value);
    if (!q) return list.slice(0, 60);
    const starts = [];
    const contains = [];
    for (const o of list) {
      const low = o.value.toLowerCase();
      if (low.startsWith(q)) starts.push(o);
      else if (low.includes(q)) contains.push(o);
    }
    return [...starts, ...contains].slice(0, 60);
  }, [options, q]);

  const exactExists = options.some((o) => o.value.toLowerCase() === q) || selectedLower.has(q);
  const isGenericDraft = q === "unknown album" || q === "unknown artist";

  function syncPosition() {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    const spaceBelow = window.innerHeight - r.bottom - 14;
    const top = spaceBelow >= 180 ? r.bottom + 5 : Math.max(12, r.top - 245);
    setPos({ left: r.left, top, width: Math.max(r.width, 250) });
  }

  function openDrop() {
    syncPosition();
    setOpen(true);
    setHiIdx(0);
  }

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (e.target?.closest?.(".lv-combo-dropdown")) return;
      setOpen(false);
    };
    const onResize = () => syncPosition();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  function commitList(nextList) {
    onChange(nextList.join(", "));
    setTimeout(syncPosition, 0);
  }

  function toggleArtist(name) {
    const clean = String(name || "").trim();
    if (!clean) return;
    const lk = clean.toLowerCase();
    if (selectedLower.has(lk)) {
      commitList(selectedList.filter((a) => a.toLowerCase() !== lk));
    } else {
      commitList([...selectedList, clean]);
    }
    setDraft("");
    setHiIdx(0);
    inputRef.current?.focus();
  }

  function addRawText(raw) {
    const additions = splitArtistString(raw);
    if (!additions.length) return;
    const next = [...selectedList];
    const seen = new Set(selectedLower);
    for (const a of additions) {
      const lk = a.toLowerCase();
      if (!seen.has(lk)) {
        seen.add(lk);
        next.push(a);
      }
    }
    commitList(next);
    setDraft("");
    setHiIdx(0);
  }

  function removeArtist(name) {
    const lk = name.toLowerCase();
    commitList(selectedList.filter((a) => a.toLowerCase() !== lk));
  }

  return h(
    "div",
    {
      ref: wrapRef,
      className: `lv-multi-combo ${open ? "focused" : ""}`,
      onClick: () => {
        inputRef.current?.focus();
        if (!open) openDrop();
      },
    },
    h(
      "div",
      { className: "lv-multi-chips" },
      selectedList.map((name) =>
        h(
          "span",
          { key: name.toLowerCase(), className: "lv-artist-chip" },
          h("span", { className: "lv-truncate", style: { maxWidth: 160 } }, name),
          h(
            "button",
            {
              type: "button",
              className: "lv-artist-chip-x",
              title: `Remove ${name}`,
              onMouseDown: (e) => e.preventDefault(),
              onClick: (e) => {
                e.stopPropagation();
                removeArtist(name);
              },
            },
            h(Icon, { name: "close", size: 10 })
          )
        )
      ),
      h("input", {
        ref: inputRef,
        className: "lv-multi-input",
        placeholder: selectedList.length ? "Add another artist…" : placeholder,
        value: draft,
        onFocus: openDrop,
        onBlur: () => {
          if (draft.trim()) addRawText(draft);
        },
        onChange: (e) => {
          const v = e.target.value;
          if (v.includes(",")) {
            const parts = v.split(",");
            const tail = parts.pop() || "";
            const head = parts.join(",");
            if (head.trim()) addRawText(head);
            setDraft(tail);
          } else {
            setDraft(v);
          }
          if (!open) openDrop();
          setHiIdx(0);
        },
        onKeyDown: (e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) openDrop();
            else setHiIdx((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHiIdx((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (draft.trim()) {
              if (open && filtered[hiIdx] && filtered[hiIdx].value.toLowerCase().includes(q)) {
                toggleArtist(filtered[hiIdx].value);
              } else {
                addRawText(draft);
              }
            } else if (open && filtered[hiIdx]) {
              toggleArtist(filtered[hiIdx].value);
            }
          } else if (e.key === "Backspace" && !draft && selectedList.length) {
            removeArtist(selectedList[selectedList.length - 1]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        },
      })
    ),
    h(
      "button",
      {
        type: "button",
        tabIndex: -1,
        className: "lv-combo-toggle",
        title: "Pick artists from library",
        onMouseDown: (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) setOpen(false);
          else {
            inputRef.current?.focus();
            openDrop();
          }
        },
      },
      h(Icon, { name: open ? "chevronUp" : "chevronDown", size: 13 })
    ),
    open &&
      h(
        Portal,
        null,
        h(
          "div",
          {
            className: "lv-sheet lv-combo-dropdown",
            style: { left: pos.left, top: pos.top, width: pos.width },
            onMouseDown: (e) => e.preventDefault(),
          },
          filtered.length === 0 &&
            !q &&
            h("div", { style: { padding: "10px 12px", fontSize: 12, color: "var(--lv-subtext)" } }, "Type an artist name and press Enter."),
          filtered.map((opt, idx) => {
            const isPicked = selectedLower.has(opt.value.toLowerCase());
            return h(
              "button",
              {
                key: opt.value,
                type: "button",
                className: `lv-combo-opt ${isPicked ? "selected" : ""} ${idx === hiIdx ? "highlighted" : ""}`,
                onMouseEnter: () => setHiIdx(idx),
                onClick: () => toggleArtist(opt.value),
              },
              h(
                "div",
                { className: "lv-combo-avatar round" },
                h(SafeArt, {
                  src: opt.artworkUrl ? `${API_BASE}${opt.artworkUrl}` : null,
                  iconName: "artist",
                  iconSize: 13,
                })
              ),
              h("div", { className: "lv-truncate", style: { flex: 1 } }, opt.value),
              isPicked
                ? h(Icon, { name: "check", size: 14 })
                : opt.meta && h("span", { className: "lv-combo-meta" }, opt.meta)
            );
          }),
          q &&
            !exactExists &&
            !isGenericDraft &&
            h(
              "button",
              {
                type: "button",
                className: "lv-combo-opt",
                style: { borderTop: filtered.length ? "1px solid var(--lv-hairline)" : "none", marginTop: filtered.length ? 3 : 0, color: "var(--lv-accent)" },
                onClick: () => addRawText(draft),
              },
              h(Icon, { name: "plus", size: 13 }),
              h("span", { className: "lv-truncate" }, `Add "${draft.trim()}"`)
            )
        )
      )
  );
}

// ---------------------------------------------------------------------------
// Portaled Native Spotify-Style Context Menu + Searchable Add-to-Playlist Submenu
// ---------------------------------------------------------------------------
function TrackContextMenu({
  state,
  spotifyIndex,
  nowPlaying,
  osLabels,
  onClose,
  onPlay,
  onQueue,
  onUploadSpotify,
  onGoArtist,
  onGoAlbum,
  onMarkSingle,
  onAiTag,
  onConvert,
  onConvertBatch,
  onSendQr,
  onLyrics,
  onInspect,
  onEdit,
  onReveal,
  onDelete,
}) {
  const React = getReact();
  const h = React.createElement;
  const [showPlaylists, setShowPlaylists] = React.useState(false);
  const [playlists, setPlaylists] = React.useState([]);
  const [loadingPl, setLoadingPl] = React.useState(false);
  const [plQuery, setPlQuery] = React.useState("");
  const [newPlName, setNewPlName] = React.useState("");
  const [creatingPl, setCreatingPl] = React.useState(false);

  React.useEffect(() => {
    if (!state) {
      setShowPlaylists(false);
      setPlQuery("");
      setNewPlName("");
      return;
    }
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [state, onClose]);

  React.useEffect(() => {
    if (!showPlaylists) return;
    setLoadingPl(true);
    loadWritablePlaylists()
      .then((list) => setPlaylists(list))
      .finally(() => setLoadingPl(false));
  }, [showPlaylists]);

  if (!state) return null;
  const { tracks, x, y, contextTracks } = state;
  const isMulti = tracks.length > 1;
  const track = tracks[0];
  const resolvedItems = tracks.map((t) => resolveSpotifyItem(t, spotifyIndex)).filter(Boolean);
  const uris = resolvedItems.map((it) => it.uri);
  const spItem = !isMulti ? resolvedItems[0] || null : null;
  const isThisPlaying = Boolean(
    spItem &&
      nowPlaying.isPlaying &&
      (nowPlaying.uri === spItem.uri ||
        (spItem.altSynced && nowPlaying.uri === spItem.altSynced.uri) ||
        (spItem.importedItem && (nowPlaying.uri === spItem.importedItem.uri || nowPlaying.uri === spItem.importedItem.episodeUri)))
  );
  const unimportedTracks = tracks.filter((t) => !resolveSpotifyItem(t, spotifyIndex)?.isImported);

  const menuW = 236;
  const estH = isMulti ? 260 : 350;
  const left = Math.max(12, Math.min(window.innerWidth - menuW - 12, x));
  const top = Math.max(12, Math.min(window.innerHeight - estH - 12, y));

  // Submenu pops to the right if room, otherwise to the left
  const subW = 268;
  const subLeft = left + menuW + subW + 14 < window.innerWidth ? left + menuW + 6 : Math.max(12, left - subW - 6);
  const subTop = Math.max(12, Math.min(window.innerHeight - 370, top));

  const filteredPl = playlists.filter((p) => !plQuery.trim() || p.name.toLowerCase().includes(plQuery.trim().toLowerCase()));

  return h(
    Portal,
    null,
    h("div", { className: "lv-menu-backdrop", onClick: onClose, onContextMenu: (e) => { e.preventDefault(); onClose(); } }),
    h(
      "div",
      { className: "lv-sheet lv-menu", style: { left, top, width: menuW } },
      !isMulti &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onPlay(track, contextTracks);
            },
          },
          h(Icon, { name: isThisPlaying ? "pause" : "play", size: 14 }),
          isThisPlaying ? "Pause" : spItem ? "Play in Spotify" : "Play Preview"
        ),
      uris.length > 0 &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onQueue(tracks);
            },
          },
          h(Icon, { name: "queue", size: 14 }),
          isMulti ? `Add ${tracks.length} to Queue` : "Add to Queue"
        ),
      h(
        "button",
        {
          className: `lv-menu-item ${showPlaylists ? "active" : ""}`,
          disabled: uris.length === 0,
          title: uris.length === 0 ? "Only tracks indexed in Spotify Local Files can be added to playlists" : "",
          onMouseEnter: () => uris.length > 0 && setShowPlaylists(true),
          onClick: () => uris.length > 0 && setShowPlaylists((v) => !v),
        },
        h(Icon, { name: "playlistAdd", size: 14 }),
        h("span", { style: { flex: 1 } }, isMulti ? `Add ${uris.length} to Playlist` : "Add to Playlist"),
        h(Icon, { name: "chevronRight", size: 13 })
      ),
      unimportedTracks.length > 0 &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onUploadSpotify?.(unimportedTracks);
            },
          },
          h(Icon, { name: "cloudUpload", size: 14 }),
          isMulti ? `Upload ${unimportedTracks.length} to Spotify` : "Upload to Spotify Library"
        ),
      !isMulti && h("div", { className: "lv-menu-sep" }),
      !isMulti &&
        (() => {
          const artList = getTrackArtistsList(track);
          const targets = artList.length
            ? artList.slice(0, 4)
            : track.primary_artist && track.primary_artist !== "Unknown Artist"
            ? [track.primary_artist]
            : [];
          return targets.map((artName) =>
            h(
              "button",
              {
                key: `go-art-${artName}`,
                className: "lv-menu-item",
                onClick: () => {
                  onClose();
                  onGoArtist(artName);
                },
              },
              h(Icon, { name: "artist", size: 14 }),
              h("span", { className: "lv-truncate" }, targets.length > 1 ? `Go to ${artName}` : "Go to Artist")
            )
          );
        })(),
      !isMulti &&
        track.album &&
        !["unknown album", "singles", "single"].includes(track.album.trim().toLowerCase()) &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onGoAlbum(track.album, track.primary_artist);
            },
          },
          h(Icon, { name: "album", size: 14 }),
          "Go to Album"
        ),
      h("div", { className: "lv-menu-sep" }),
      h(
        "button",
        {
          className: "lv-menu-item",
          onClick: () => {
            onClose();
            onEdit(tracks);
          },
        },
        h(Icon, { name: "edit", size: 14 }),
        isMulti ? `Edit ${tracks.length} Tracks` : "Edit Tags & Artwork"
      ),
      tracks.some((tr) => !["single", "singles"].includes((tr.album || "").trim().toLowerCase())) &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onMarkSingle(tracks);
            },
          },
          h(Icon, { name: "music", size: 14 }),
          isMulti ? `Mark ${tracks.length} as Single` : "Mark as Single"
        ),
      h(
        "button",
        {
          className: "lv-menu-item",
          onClick: () => {
            onClose();
            onAiTag(tracks);
          },
        },
        h(Icon, { name: "sparkles", size: 14 }),
        isMulti ? `AI Auto-Tag (${tracks.length})` : "AI Auto-Tag"
      ),
      !isMulti &&
        (!track.spotify_compatible || !spItem) &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onConvert(track);
            },
          },
          h(Icon, { name: "convert", size: 14 }),
          "Create Spotify M4A Copy"
        ),
      isMulti &&
        onConvertBatch &&
        tracks.some((tr) => !tr.spotify_compatible) &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onConvertBatch(tracks.filter((tr) => !tr.spotify_compatible), "m4a");
            },
          },
          h(Icon, { name: "convert", size: 14 }),
          `Convert ${tracks.filter((tr) => !tr.spotify_compatible).length} Non-Spotify to M4A`
        ),
      isMulti &&
        onConvertBatch &&
        tracks.some((tr) => !tr.spotify_compatible) &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onConvertBatch(tracks.filter((tr) => !tr.spotify_compatible), "mp3");
            },
          },
          h(Icon, { name: "convert", size: 14 }),
          `Convert ${tracks.filter((tr) => !tr.spotify_compatible).length} Non-Spotify to MP3`
        ),
      onSendQr &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onSendQr(tracks);
            },
          },
          h(Icon, { name: "qr", size: 14 }),
          isMulti ? `Send ${tracks.length} to Phone (QR)` : "Send to Phone (QR)"
        ),
      !isMulti &&
        onLyrics &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onLyrics(track);
            },
          },
          h(Icon, { name: "lyrics", size: 14 }),
          "Lyrics (.lrc)…"
        ),
      !isMulti &&
        onInspect &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onInspect(track);
            },
          },
          h(Icon, { name: "info", size: 14 }),
          "Track Details & Inspector"
        ),
      !isMulti &&
        h(
          "button",
          {
            className: "lv-menu-item",
            onClick: () => {
              onClose();
              onReveal(track);
            },
          },
          h(Icon, { name: "folder", size: 14 }),
          osLabels?.revealLabel || "Show in File Manager"
        ),
      h("div", { className: "lv-menu-sep" }),
      h(
        "button",
        {
          className: "lv-menu-item danger",
          onClick: () => {
            onClose();
            onDelete(tracks);
          },
        },
        h(Icon, { name: "trash", size: 14 }),
        isMulti
          ? `Move ${tracks.length} to ${osLabels?.trashNoun || "Trash"}`
          : `Move to ${osLabels?.trashNoun || "Trash"}`
      )
    ),
    showPlaylists &&
      uris.length > 0 &&
      h(
        "div",
        { className: "lv-sheet lv-submenu", style: { left: subLeft, top: subTop } },
        h("input", {
          className: "lv-input",
          style: { height: 32, fontSize: 12.5, borderRadius: 8 },
          placeholder: "Find a playlist…",
          autoFocus: true,
          value: plQuery,
          onChange: (e) => setPlQuery(e.target.value),
        }),
        h(
          "div",
          { style: { display: "flex", gap: 5 } },
          h("input", {
            className: "lv-input",
            style: { height: 30, fontSize: 12, borderRadius: 8, flex: 1 },
            placeholder: "New playlist name…",
            value: newPlName,
            onChange: (e) => setNewPlName(e.target.value),
            onKeyDown: async (e) => {
              if (e.key === "Enter" && newPlName.trim() && !creatingPl) {
                setCreatingPl(true);
                try {
                  await createPlaylistAndAdd(newPlName, uris);
                  onClose();
                } finally {
                  setCreatingPl(false);
                }
              }
            },
          }),
          h(
            "button",
            {
              className: "lv-btn lv-btn-primary lv-btn-sm",
              style: { height: 30, padding: "0 10px" },
              disabled: !newPlName.trim() || creatingPl,
              onClick: async () => {
                setCreatingPl(true);
                try {
                  await createPlaylistAndAdd(newPlName, uris);
                  onClose();
                } finally {
                  setCreatingPl(false);
                }
              },
            },
            h(Icon, { name: "plus", size: 13 })
          )
        ),
        h("div", { className: "lv-menu-sep" }),
        h(
          "div",
          { className: "lv-submenu-list" },
          loadingPl && h("div", { style: { padding: "12px", fontSize: 12, color: "var(--lv-subtext)" } }, "Loading playlists…"),
          !loadingPl &&
            filteredPl.length === 0 &&
            h("div", { style: { padding: "12px", fontSize: 12, color: "var(--lv-subtext)" } }, "No matching playlists."),
          filteredPl.map((pl) =>
            h(
              "button",
              {
                key: pl.uri,
                className: "lv-menu-item",
                onClick: async () => {
                  onClose();
                  try {
                    await addUrisToPlaylist(pl.uri, pl.name, uris);
                  } catch (err) {
                    notify(`Could not add to playlist: ${err.message}`, true);
                  }
                },
              },
              h(
                "div",
                { className: "lv-combo-avatar" },
                h(SafeArt, { src: pl.image || null, iconName: "music", iconSize: 12 })
              ),
              h("span", { className: "lv-truncate", style: { flex: 1 } }, pl.name),
              pl.trackCount !== null && h("span", { className: "lv-combo-meta" }, pl.trackCount)
            )
          )
        )
      )
  );
}

// Lazy-memoized TrackRow so selecting/hovering/playing only re-renders affected rows
let _MemoTrackRow = null;
function getTrackRowComponent() {
  if (_MemoTrackRow) return _MemoTrackRow;
  const React = getReact();
  const h = React.createElement;
  function TrackRowImpl({
    t,
    index,
    displayIndex = null,
    spReady,
    isImported,
    cloudImportAvailable = true,
    folderMissingInSpotify = false,
    hideAlbumColumn = false,
    reorderable = false,
    isDragTarget = false,
    uploadJob,
    isCurrent,
    isPlayingThis,
    isSelected,
    menuOpen,
    showCheck,
    showDupBadge,
    selectMode,
    actionsRef,
    tracksListRef,
  }) {
    const isLossless = t.ext === "flac" || t.ext === "wav" || t.ext === "aiff" || t.ext === "aif";
    const pairExt = t.has_lossless_pair && t.paired_lossless_ext ? String(t.paired_lossless_ext).toUpperCase() : "";
    return h(
      "div",
      {
        className: `lv-track-row ${isSelected ? "selected" : ""} ${menuOpen ? "menu-open" : ""} ${isCurrent ? "playing" : ""} ${isDragTarget ? "lv-drag-over-row" : ""}`,
        draggable: Boolean(reorderable),
        onDragStart: reorderable ? (e) => actionsRef.current.onDragStartRow?.(e, t.id) : undefined,
        onDragOver: reorderable ? (e) => actionsRef.current.onDragOverRow?.(e, t.id) : undefined,
        onDrop: reorderable ? (e) => actionsRef.current.onDropRow?.(e, t.id) : undefined,
        onDragEnd: reorderable ? () => actionsRef.current.onDragEndRow?.() : undefined,
        onClick: (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || selectMode) {
            e.preventDefault();
            actionsRef.current.toggleSelect(t.id, e.shiftKey, tracksListRef.current);
          }
        },
        onDoubleClick: () => actionsRef.current.play(t, tracksListRef.current),
        onContextMenu: (e) => {
          e.preventDefault();
          actionsRef.current.openMenu(t, isSelected, e.clientX, e.clientY, tracksListRef.current);
        },
      },
      // Column 1: # / Equalizer / Play-Pause on hover / Select checkbox / Reorder grip
      h(
        "div",
        { className: "lv-idx-cell" },
        reorderable
          ? h("span", { className: "lv-drag-grip", title: "Drag to reorder" }, h(Icon, { name: "grip", size: 14 }))
          : showCheck
          ? h("input", {
              type: "checkbox",
              checked: isSelected,
              onClick: (e) => e.stopPropagation(),
              onChange: (e) => actionsRef.current.toggleSelect(t.id, e.nativeEvent?.shiftKey, tracksListRef.current),
            })
          : h(
              React.Fragment,
              null,
              isPlayingThis
                ? h("span", { className: "lv-eq", "aria-label": "Playing" }, h("span"), h("span"), h("span"))
                : h("span", { className: "lv-idx-num", style: isCurrent ? { color: "var(--lv-accent)", fontWeight: 600 } : null }, displayIndex != null ? displayIndex : index + 1),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-idx-play",
                  title: isPlayingThis ? "Pause" : spReady ? "Play in Spotify" : "Play preview",
                  onClick: (e) => {
                    e.stopPropagation();
                    actionsRef.current.play(t, tracksListRef.current);
                  },
                },
                h(Icon, { name: isPlayingThis ? "pause" : "play", size: 13 })
              )
            )
      ),

      // Column 2: Cover Art + Title + Clickable Artist
      h(
        "div",
        { className: "lv-title-cell" },
        h(
          "div",
          { className: "lv-track-thumb" },
          h(SafeArt, { src: t.artwork_url ? `${API_BASE}${t.artwork_url}` : null, iconSize: 16 })
        ),
        h(
          "div",
          { style: { minWidth: 0, flex: 1 } },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } },
            h("span", { className: "lv-track-title lv-truncate" }, t.title),
            showDupBadge &&
              (t.is_recommended_keep
                ? h("span", { className: "lv-badge lv-badge-keep" }, "Keep")
                : h("span", { className: "lv-badge lv-badge-dup" }, "Duplicate"))
          ),
          h(
            "div",
            { className: "lv-track-sub lv-truncate" },
            (() => {
              const artList = getTrackArtistsList(t);
              if (!artList.length) {
                return h("span", { className: "lv-truncate" }, "Unknown Artist");
              }
              return artList.map((artName, aIdx) =>
                h(
                  React.Fragment,
                  { key: `${artName}-${aIdx}` },
                  aIdx > 0 ? ", " : null,
                  h(
                    "button",
                    {
                      type: "button",
                      className: "lv-link-btn",
                      onClick: (e) => {
                        e.stopPropagation();
                        actionsRef.current.goArtist(artName);
                      },
                    },
                    artName
                  )
                )
              );
            })()
          )
        )
      ),

      // Column 3: Clickable Album (hidden inside album detail views)
      !hideAlbumColumn &&
        h(
          "div",
          { className: "lv-col-album lv-truncate", style: { fontSize: 13, color: "var(--lv-subtext)" } },
          t.album && !["unknown album", "singles", "single"].includes(t.album.trim().toLowerCase())
            ? h(
                "button",
                {
                  type: "button",
                  className: "lv-link-btn",
                  onClick: (e) => {
                    e.stopPropagation();
                    actionsRef.current.goAlbum(t.album, t.primary_artist);
                  },
                },
                t.album
              )
            : t.album && ["singles", "single"].includes(t.album.trim().toLowerCase())
            ? "Single"
            : "Unknown Album"
        ),

      // Column 4: Spotify Cloud Imported Library status OR Smart Playback Readiness fallback
      h(
        "div",
        { className: "lv-col-spotify" },
        cloudImportAvailable !== false && uploadJob && uploadJob.status !== "error"
          ? h(
              "span",
              { className: "lv-imported-pill uploading", title: "Uploading to Spotify's Imported Library" },
              h(Icon, { name: "cloudUpload", size: 12 }),
              uploadJob.status === "finalizing"
                ? "Processing…"
                : uploadJob.uploadProgress > 0
                ? `${Math.round(uploadJob.uploadProgress * 100)}%`
                : "Uploading…"
            )
          : cloudImportAvailable !== false && uploadJob && uploadJob.status === "error"
          ? h(
              "button",
              {
                type: "button",
                className: "lv-imported-pill error",
                style: { border: 0, cursor: "pointer" },
                title: uploadJob.errorKind
                  ? `Upload failed (${uploadJob.errorKind}) — click to retry`
                  : "Upload failed — click to retry in Spotify Import",
                onClick: (e) => {
                  e.stopPropagation();
                  actionsRef.current.uploadSpotify([t]);
                },
              },
              "Retry"
            )
          : isImported
          ? h(
              "span",
              { className: "lv-imported-pill", title: "Imported to Spotify's cloud Local Files library" },
              h(Icon, { name: "cloudCheck", size: 12 }),
              "Imported"
            )
          : cloudImportAvailable === false
          ? spReady
            ? h(
                "span",
                { className: "lv-ready-text ready", title: "Ready in Spotify — plays natively & adds to playlists" },
                "Ready"
              )
            : !t.spotify_compatible
            ? h(
                "button",
                {
                  type: "button",
                  className: "lv-ready-text warn clickable",
                  title: "Non-Spotify format — click to create a Spotify-ready M4A copy",
                  onClick: (e) => {
                    e.stopPropagation();
                    actionsRef.current.convertTrack?.(t);
                  },
                },
                "Needs M4A"
              )
            : folderMissingInSpotify
            ? h(
                "button",
                {
                  type: "button",
                  className: "lv-ready-text muted clickable",
                  title: `Folder not added in Spotify Settings > Local Files (${t.folder}) — click to copy path`,
                  onClick: (e) => {
                    e.stopPropagation();
                    actionsRef.current.copyFolderPath?.(t.folder);
                  },
                },
                "Not in Spotify"
              )
            : h(
                "span",
                { className: "lv-ready-text muted", title: "In a synced folder — waiting for Spotify to index this track" },
                "Not indexed"
              )
          : h(
              React.Fragment,
              null,
              h("span", { className: "lv-upload-row-idle", title: "Stored on this device only" }, "Local"),
              h(
                "button",
                {
                  type: "button",
                  className: "lv-upload-row-btn",
                  title: "Upload to Spotify's Imported Library",
                  onClick: (e) => {
                    e.stopPropagation();
                    actionsRef.current.uploadSpotify([t]);
                  },
                },
                h(Icon, { name: "cloudUpload", size: 12 }),
                "Upload"
              )
            )
      ),

      // Column 5: Format & subtle indicator (quiet when ready; dot only when attention needed)
      h(
        "div",
        {
          className: "lv-fmt-label",
          title: t.has_lossless_pair
            ? `Paired with lossless archive (${pairExt}${t.paired_lossless_bitrate ? ` · ${t.paired_lossless_bitrate}k` : ""}): ${t.paired_lossless_path || ""}\nTag & cover edits sync to both files.`
            : isImported
            ? "Imported to Spotify cloud library"
            : spReady
            ? "Ready to play in Spotify & add to playlists"
            : t.spotify_compatible
            ? "Compatible format — enable this folder in Spotify Settings > Local Files"
            : "Lossless / non-native format — convert to M4A to play in Spotify",
        },
        !spReady && h("span", { className: `lv-fmt-dot ${isLossless ? "lossless" : ""}` }),
        t.has_lossless_pair
          ? h(
              React.Fragment,
              null,
              `${t.ext.toUpperCase()}`,
              h("span", { className: "lv-pair-tag" }, `+${pairExt}`)
            )
          : `${t.ext.toUpperCase()}${t.bitrate ? ` · ${t.bitrate}k` : ""}`
      ),

      // Column 5: Duration
      h("div", { className: "lv-col-dur" }, formatDuration(t.duration)),

      // Column 6: Native More (...) action
      h(
        "div",
        { className: "lv-row-actions" },
        h(
          "button",
          {
            type: "button",
            className: "lv-btn lv-btn-icon",
            title: "More options",
            onClick: (e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              actionsRef.current.openMenu(t, isSelected, r.right - 220, r.bottom + 6, tracksListRef.current);
            },
          },
          h(Icon, { name: "more", size: 15 })
        )
      )
    );
  }
  _MemoTrackRow = typeof React.memo === "function" ? React.memo(TrackRowImpl) : TrackRowImpl;
  return _MemoTrackRow;
}

// ---------------------------------------------------------------------------
// Custom Liquid Glass Local Preview Mini-Player (replaces raw <audio controls>)
// ---------------------------------------------------------------------------
function PreviewMiniPlayer({
  track,
  audioRef,
  spotifyIsPlaying,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onPlayingChange,
  onOpenLyrics,
  onConvert,
  onClose,
}) {
  const React = getReact();
  const h = React.createElement;
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(() => Number(track?.duration) || 0);
  const [volume, setVolume] = React.useState(() => {
    try {
      const saved = parseFloat(sessionStorage.getItem("lv-preview-vol") || "0.85");
      return Number.isFinite(saved) ? Math.min(1, Math.max(0, saved)) : 0.85;
    } catch {
      return 0.85;
    }
  });
  const [muted, setMuted] = React.useState(false);
  const [scrubbing, setScrubbing] = React.useState(false);
  const scrubRef = React.useRef(null);
  const scrubCleanupRef = React.useRef(null);
  const prevVolRef = React.useRef(volume || 0.85);

  const pauseSpotifyMainPlayer = React.useCallback(() => {
    try {
      const state = Spicetify.Platform?.PlayerAPI?.getState?.();
      const spPlaying = state ? !state.isPaused : Boolean(Spicetify.Player?.isPlaying?.());
      if (spPlaying) {
        if (typeof Spicetify.Platform?.PlayerAPI?.pause === "function") {
          Spicetify.Platform.PlayerAPI.pause();
        } else if (typeof Spicetify.Player?.pause === "function") {
          Spicetify.Player.pause();
        }
      }
    } catch {}
  }, []);

  React.useEffect(() => {
    return () => {
      scrubCleanupRef.current?.();
      scrubCleanupRef.current = null;
    };
  }, []);

  // Mutual auto-pause: when Spotify's main player starts playing, pause local preview
  React.useEffect(() => {
    if (spotifyIsPlaying && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
  }, [spotifyIsPlaying, audioRef]);

  // Reset timeline & apply saved volume when switching preview track
  React.useEffect(() => {
    setCurrentTime(0);
    setDuration(Number(track?.duration) || 0);
    const el = audioRef.current;
    if (el) {
      el.volume = muted ? 0 : volume;
      const playPromise = el.play?.();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {});
      }
    }
  }, [track?.id]);

  React.useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
    try {
      sessionStorage.setItem("lv-preview-vol", String(volume));
    } catch {}
  }, [volume, muted, audioRef]);

  React.useEffect(() => {
    onPlayingChange?.(playing);
    return () => onPlayingChange?.(false);
  }, [playing, onPlayingChange]);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      pauseSpotifyMainPlayer();
      el.play?.().catch?.(() => {});
    } else {
      el.pause();
    }
  }

  function computeSeekTime(clientX) {
    const bar = scrubRef.current;
    const el = audioRef.current;
    if (!bar) return null;
    const rect = bar.getBoundingClientRect();
    const total = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    if (!rect.width || !total) return null;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * total;
  }

  function handleScrubPointerDown(e) {
    e.preventDefault();
    scrubCleanupRef.current?.();
    setScrubbing(true);
    let lastTime = computeSeekTime(e.clientX);
    if (lastTime !== null) setCurrentTime(lastTime);
    const onMove = (ev) => {
      const nextTime = computeSeekTime(ev.clientX);
      if (nextTime !== null) {
        lastTime = nextTime;
        setCurrentTime(nextTime);
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      scrubCleanupRef.current = null;
    };
    const onEnd = (ev) => {
      cleanup();
      const finalTime = ev.type === "pointercancel" ? lastTime : computeSeekTime(ev.clientX) ?? lastTime;
      if (finalTime !== null && audioRef.current) {
        audioRef.current.currentTime = finalTime;
        setCurrentTime(finalTime);
      }
      setScrubbing(false);
    };
    scrubCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  if (!track) return null;
  const effectiveDuration = duration > 0 ? duration : Number(track.duration) || 0;
  const pct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-sheet lv-preview-dock lv-preview-mini" },
      h("audio", {
        ref: audioRef,
        key: track.id,
        preload: "auto",
        src: `${API_BASE}/api/stream/${encodeURIComponent(track.id)}?preview=1`,
        onPlay: () => {
          pauseSpotifyMainPlayer();
          setPlaying(true);
        },
        onPause: () => setPlaying(false),
        onLoadedMetadata: (e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        },
        onTimeUpdate: (e) => {
          if (!scrubbing) setCurrentTime(e.currentTarget.currentTime || 0);
        },
        onEnded: () => {
          setPlaying(false);
          if (canNext) onNext?.();
        },
      }),
      h(
        "div",
        { className: "lv-preview-top" },
        h(
          "div",
          { className: "lv-track-thumb", style: { flexShrink: 0 } },
          h(SafeArt, { src: track.artwork_url ? `${API_BASE}${track.artwork_url}` : null, iconSize: 16 })
        ),
        h(
          "div",
          { style: { flex: 1, minWidth: 0 } },
          h("div", { className: "lv-truncate", style: { fontWeight: 600, fontSize: 13 } }, track.title),
          h(
            "div",
            { className: "lv-truncate", style: { fontSize: 11.5, color: "var(--lv-subtext)" } },
            `${track.artist} · ${String(track.ext || "").toUpperCase()} Preview`
          )
        ),
        onOpenLyrics &&
          h(
            "button",
            {
              type: "button",
              className: "lv-btn lv-btn-icon",
              title: "Synced Lyrics",
              onClick: () => onOpenLyrics(track),
            },
            h(Icon, { name: "lyrics", size: 13 })
          ),
        !track.spotify_compatible &&
          onConvert &&
          h(
            "button",
            {
              type: "button",
              className: "lv-btn lv-btn-sm lv-btn-soft",
              style: { height: 26, padding: "0 9px", fontSize: 11.5 },
              title: "Create Spotify-ready M4A copy (keeps original lossless file)",
              onClick: () => onConvert(track),
            },
            h(Icon, { name: "convert", size: 12 }),
            "M4A"
          ),
        h(
          "button",
          { type: "button", className: "lv-btn lv-btn-icon", title: "Close preview", onClick: onClose },
          h(Icon, { name: "close", size: 13 })
        )
      ),
      // Hover-swelling scrubber
      h(
        "div",
        { className: "lv-preview-scrub-row" },
        h("span", { className: "lv-preview-time" }, formatDuration(currentTime)),
        h(
          "div",
          {
            ref: scrubRef,
            className: `lv-preview-scrubber ${scrubbing ? "scrubbing" : ""}`,
            onPointerDown: handleScrubPointerDown,
          },
          h(
            "div",
            { className: "lv-preview-scrubber-track" },
            h("div", { className: "lv-preview-scrubber-fill", style: { width: `${pct}%` } }),
            h("div", { className: "lv-preview-scrubber-thumb", style: { left: `${pct}%` } })
          )
        ),
        h("span", { className: "lv-preview-time" }, formatDuration(effectiveDuration))
      ),
      // Transport & volume bar
      h(
        "div",
        { className: "lv-preview-controls" },
        h(
          "div",
          { className: "lv-preview-transport" },
          h(
            "button",
            { type: "button", className: "lv-btn lv-btn-icon", disabled: !canPrev, title: "Previous track", onClick: onPrev },
            h(Icon, { name: "prev", size: 14 })
          ),
          h(
            "button",
            {
              type: "button",
              className: "lv-preview-play-btn",
              title: playing ? "Pause" : "Play",
              onClick: togglePlay,
            },
            h(Icon, { name: playing ? "pause" : "play", size: 15 })
          ),
          h(
            "button",
            { type: "button", className: "lv-btn lv-btn-icon", disabled: !canNext, title: "Next track", onClick: onNext },
            h(Icon, { name: "next", size: 14 })
          )
        ),
        h(
          "div",
          { className: "lv-preview-volume" },
          h(
            "button",
            {
              type: "button",
              className: "lv-btn lv-btn-icon",
              style: { width: 26, height: 26 },
              title: muted || volume === 0 ? "Unmute" : "Mute",
              onClick: () => {
                if (muted || volume === 0) {
                  setMuted(false);
                  if (volume === 0) setVolume(prevVolRef.current || 0.85);
                } else {
                  prevVolRef.current = volume;
                  setMuted(true);
                }
              },
            },
            h(Icon, { name: muted || volume === 0 ? "volumeMute" : "volume", size: 13 })
          ),
          h("input", {
            type: "range",
            className: "lv-preview-vol-slider",
            min: 0,
            max: 1,
            step: 0.02,
            value: muted ? 0 : volume,
            onChange: (e) => {
              const v = parseFloat(e.target.value);
              setMuted(v === 0);
              setVolume(v);
            },
          })
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// In-App Confirmation Modal (replaces native browser confirm() dialogs)
// ---------------------------------------------------------------------------
function ConfirmModal({
  title = "Confirm",
  message = "",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
}) {
  const React = getReact();
  const h = React.createElement;
  const cancelBtnRef = React.useRef(null);
  const confirmBtnRef = React.useRef(null);

  React.useEffect(() => {
    // Focus Cancel by default on destructive actions so accidental Enter cannot delete files
    const target = danger ? cancelBtnRef.current : confirmBtnRef.current;
    target?.focus?.();
  }, [danger]);

  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCancel?.();
      } else if (e.key === "Enter" && !e.target?.closest?.("button")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onConfirm?.();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onConfirm, onCancel]);

  return h(
    Portal,
    null,
    h(
      "div",
      { className: "lv-modal-backdrop", onClick: (e) => e.target === e.currentTarget && onCancel?.() },
      h(
        "div",
        { className: "lv-sheet lv-modal", role: "alertdialog", "aria-modal": "true", style: { width: "min(440px, 92vw)" } },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 } },
          h("h2", { style: { margin: 0, fontSize: 17 } }, title),
          h("button", { type: "button", className: "lv-btn lv-btn-icon", onClick: onCancel }, h(Icon, { name: "close", size: 14 }))
        ),
        h("div", { style: { fontSize: 13.5, color: "var(--lv-subtext)", lineHeight: 1.5, marginBottom: 18, wordBreak: "break-word" } }, message),
        h(
          "div",
          { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
          h("button", { ref: cancelBtnRef, type: "button", className: "lv-btn lv-btn-ghost", onClick: onCancel }, cancelLabel),
          h(
            "button",
            {
              ref: confirmBtnRef,
              type: "button",
              className: `lv-btn ${danger ? "lv-btn-danger" : "lv-btn-primary"}`,
              onClick: onConfirm,
            },
            confirmLabel
          )
        )
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Spotify-Native Full-Page Live Synced Lyrics View (/local-vault/lyrics)
// ---------------------------------------------------------------------------
function LiveLyricsView({
  activeTrack,
  spotifyItem,
  previewTrack,
  previewAudioRef,
  lyricsRevision = 0,
  onEditLyrics,
  onGoBack,
}) {
  const React = getReact();
  const h = React.createElement;

  const isPreviewSource = Boolean(previewTrack && previewAudioRef?.current && (!spotifyItem || !activeTrack || previewTrack.id === activeTrack.id));
  const displayTitle = activeTrack?.title || spotifyItem?.name || parseLocalUriParts(spotifyItem?.uri || "")?.title || "";
  const displayArtist =
    activeTrack?.artist ||
    (spotifyItem?.artists || []).map((a) => a?.name).filter(Boolean).join(", ") ||
    parseLocalUriParts(spotifyItem?.uri || "")?.artist ||
    "";
  const displayAlbum = activeTrack?.album || spotifyItem?.album?.name || "";
  const displayDuration = Number(activeTrack?.duration) || (Number(spotifyItem?.duration?.milliseconds) || 0) / 1000;
  const coverUrl = activeTrack?.artwork_url ? `${API_BASE}${activeTrack.artwork_url}` : null;
  const trackKey = activeTrack?.id || spotifyItem?.uri || `${displayArtist}::${displayTitle}`;
  const textCacheKey = `${String(displayArtist || "").trim().toLowerCase()}::${String(displayTitle || "").trim().toLowerCase()}`;

  const readCachedLyrics = React.useCallback(() => {
    const cache = window.__LV_LYRICS_CACHE__;
    if (!(cache instanceof Map)) return null;
    if (activeTrack?.id && cache.has(`id:${activeTrack.id}`)) return cache.get(`id:${activeTrack.id}`);
    if (spotifyItem?.uri && cache.has(spotifyItem.uri)) return cache.get(spotifyItem.uri);
    if (displayTitle && cache.has(textCacheKey)) return cache.get(textCacheKey);
    return null;
  }, [activeTrack?.id, spotifyItem?.uri, displayTitle, textCacheKey]);

  const writeCachedLyrics = React.useCallback(
    (payload) => {
      if (!(window.__LV_LYRICS_CACHE__ instanceof Map)) window.__LV_LYRICS_CACHE__ = new Map();
      const cache = window.__LV_LYRICS_CACHE__;
      while (cache.size >= 40) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      if (activeTrack?.id) cache.set(`id:${activeTrack.id}`, payload);
      if (spotifyItem?.uri) cache.set(spotifyItem.uri, payload);
      if (displayTitle) cache.set(textCacheKey, payload);
    },
    [activeTrack?.id, spotifyItem?.uri, displayTitle, textCacheKey]
  );

  const [lyricsData, setLyricsData] = React.useState(() => readCachedLyrics()); // { synced, lines, source, has_sidecar }
  const [loading, setLoading] = React.useState(false);
  const [activeIdx, setActiveIdx] = React.useState(-1);
  const [offsetMs, setOffsetMs] = React.useState(0);
  const [savingOffset, setSavingOffset] = React.useState(false);
  const [refetching, setRefetching] = React.useState(false);
  const lineRefs = React.useRef([]);
  const userScrollPauseUntilRef = React.useRef(0);
  const lastActiveIdxRef = React.useRef(-1);
  const didInitialScrollRef = React.useRef(false);
  const prevRevisionRef = React.useRef(lyricsRevision);
  const reqIdRef = React.useRef(0);

  const loadLyrics = React.useCallback(
    async (force = false, bypassCache = false) => {
      const reqId = ++reqIdRef.current;
      if (!displayTitle && !activeTrack?.id) {
        setLyricsData(null);
        setLoading(false);
        return;
      }
      if (!force && !bypassCache) {
        const cached = readCachedLyrics();
        if (cached) {
          setLyricsData(cached);
          setLoading(false);
          return;
        }
      }
      // Delay loading indicator 200ms so fast local .lrc sidecar reads (~5ms) never flash a spinner
      let loadingTimer = null;
      if (force) {
        setRefetching(true);
      } else {
        loadingTimer = setTimeout(() => {
          if (reqId === reqIdRef.current) setLoading(true);
        }, 200);
      }
      try {
        let res;
        if (activeTrack?.id) {
          res = await api(
            `/api/tracks/${encodeURIComponent(activeTrack.id)}/lyrics?auto_fetch=1${force ? "&force=1" : ""}`
          );
        } else {
          const qs = new URLSearchParams({
            title: displayTitle,
            artist: displayArtist,
            album: displayAlbum,
            duration: String(Math.round(displayDuration || 0)),
            auto_fetch: "1",
            save: "1",
            ...(force ? { force: "1" } : {}),
          });
          res = await api(`/api/lyrics/lookup?${qs.toString()}`);
        }
        if (reqId !== reqIdRef.current) return;
        writeCachedLyrics(res);
        setLyricsData(res);
      } catch {
        if (reqId !== reqIdRef.current) return;
        setLyricsData({ synced: false, lines: [], source: "none", has_sidecar: false });
      } finally {
        clearTimeout(loadingTimer);
        if (reqId === reqIdRef.current) {
          setLoading(false);
          setRefetching(false);
        }
      }
    },
    [activeTrack?.id, displayTitle, displayArtist, displayAlbum, displayDuration, readCachedLyrics, writeCachedLyrics]
  );

  React.useEffect(() => {
    lastActiveIdxRef.current = -1;
    didInitialScrollRef.current = false;
    lineRefs.current = [];
    setOffsetMs(0);
    const revBumped = lyricsRevision !== prevRevisionRef.current;
    prevRevisionRef.current = lyricsRevision;
    const cached = !revBumped ? readCachedLyrics() : null;
    if (cached) {
      setLyricsData(cached);
      setLoading(false);
    } else {
      setLyricsData(null);
      loadLyrics(false, revBumped);
    }
  }, [trackKey, lyricsRevision, loadLyrics, readCachedLyrics]);

  const lines = lyricsData?.lines || [];
  const isSynced = Boolean(lyricsData?.synced && lines.length > 0);

  // Pause-aware, line-driven timestamp tracking: 0Hz while paused, ~0.3Hz React renders on line changes
  React.useEffect(() => {
    if (!isSynced) {
      setActiveIdx(-1);
      return;
    }
    let timerId = null;
    let disposed = false;

    const readPlayback = () => {
      if (isPreviewSource && previewAudioRef?.current) {
        const el = previewAudioRef.current;
        return {
          posMs: Math.max(0, (el.currentTime || 0) * 1000),
          paused: Boolean(el.paused),
          speed: Number(el.playbackRate) || 1,
        };
      }
      try {
        const st = Spicetify.Platform?.PlayerAPI?.getState?.();
        if (st) {
          const base = Number(st.positionAsOfTimestamp) || 0;
          const paused = Boolean(st.isPaused);
          const speed = Number(st.speed) || 1;
          if (paused) return { posMs: Math.max(0, base), paused: true, speed };
          const elapsed = Math.max(0, Date.now() - (Number(st.timestamp) || Date.now()));
          return { posMs: Math.max(0, base + elapsed * speed), paused: false, speed };
        }
      } catch {}
      try {
        if (typeof Spicetify.Player?.getProgress === "function") {
          const paused = typeof Spicetify.Player?.isPlaying === "function" ? !Spicetify.Player.isPlaying() : false;
          return { posMs: Math.max(0, Number(Spicetify.Player.getProgress()) || 0), paused, speed: 1 };
        }
      } catch {}
      return { posMs: 0, paused: true, speed: 1 };
    };

    const scheduleTick = () => {
      if (disposed) return;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      const pb = readPlayback();
      const targetMs = pb.posMs + 120;
      const nextIdx = findActiveLyricIndex(lines, targetMs, offsetMs);
      setActiveIdx((prev) => (prev === nextIdx ? prev : nextIdx));
      if (pb.paused) return;

      // Sleep directly until the next lyric line boundary (capped at 250ms so seeks feel snappy)
      let delay = 250;
      const upcoming = lines[nextIdx + 1];
      if (upcoming && typeof upcoming.time_ms === "number") {
        const shiftedNextMs = Math.max(0, upcoming.time_ms + offsetMs);
        const deltaMs = (shiftedNextMs - targetMs) / Math.max(0.25, pb.speed || 1);
        delay = Math.min(250, Math.max(40, Math.ceil(deltaMs)));
      }
      timerId = setTimeout(scheduleTick, delay);
    };

    scheduleTick();

    const cleanups = [];
    if (isPreviewSource && previewAudioRef?.current) {
      const el = previewAudioRef.current;
      for (const ev of ["play", "pause", "seeked", "ratechange"]) {
        el.addEventListener(ev, scheduleTick);
        cleanups.push(() => el.removeEventListener(ev, scheduleTick));
      }
    } else {
      try {
        const evs = Spicetify.Platform?.PlayerAPI?.getEvents?.();
        if (evs?.addListener) {
          evs.addListener("update", scheduleTick);
          cleanups.push(() => evs.removeListener?.("update", scheduleTick));
        }
      } catch {}
      try {
        Spicetify.Player?.addEventListener?.("onplaypause", scheduleTick);
        cleanups.push(() => Spicetify.Player?.removeEventListener?.("onplaypause", scheduleTick));
      } catch {}
    }

    return () => {
      disposed = true;
      if (timerId !== null) clearTimeout(timerId);
      for (const fn of cleanups) {
        try { fn(); } catch {}
      }
    };
  }, [trackKey, isPreviewSource, previewAudioRef, isSynced, lines, offsetMs]);

  // Snap straight to the active verse on initial open, then smoothly track subsequent lines
  React.useEffect(() => {
    if (!isSynced || activeIdx < 0 || activeIdx === lastActiveIdxRef.current) return;
    lastActiveIdxRef.current = activeIdx;
    if (Date.now() < userScrollPauseUntilRef.current) return;
    const node = lineRefs.current[activeIdx];
    if (node && typeof node.scrollIntoView === "function") {
      try {
        const isFirst = !didInitialScrollRef.current;
        didInitialScrollRef.current = true;
        node.scrollIntoView({ behavior: isFirst ? "auto" : "smooth", block: "center" });
      } catch {}
    }
  }, [activeIdx, isSynced]);

  function handleSeekLine(timeMs) {
    if (typeof timeMs !== "number") return;
    userScrollPauseUntilRef.current = 0;
    const effectiveMs = Math.max(0, timeMs + offsetMs);
    const seekIdx = findActiveLyricIndex(lines, effectiveMs + 120, offsetMs);
    if (isPreviewSource && previewAudioRef?.current) {
      previewAudioRef.current.currentTime = effectiveMs / 1000;
      setActiveIdx(seekIdx);
      return;
    }
    try {
      if (typeof Spicetify.Platform?.PlayerAPI?.seekTo === "function") {
        Spicetify.Platform.PlayerAPI.seekTo(effectiveMs);
      } else if (typeof Spicetify.Player?.seek === "function") {
        Spicetify.Player.seek(effectiveMs);
      }
      setActiveIdx(seekIdx);
    } catch {}
  }

  async function handleSaveOffset() {
    if (!activeTrack?.id || !offsetMs || savingOffset) return;
    setSavingOffset(true);
    try {
      const res = await api(`/api/tracks/${encodeURIComponent(activeTrack.id)}/lyrics/shift`, {
        method: "POST",
        body: JSON.stringify({
          offset_ms: offsetMs,
          lyrics: lyricsData?.synced_lyrics || "",
        }),
      });
      const labelSec = `${offsetMs > 0 ? "+" : ""}${(offsetMs / 1000).toFixed(1)}s`;
      setLyricsData(res);
      writeCachedLyrics(res);
      setOffsetMs(0);
      notify(`Saved ${labelSec} lyric timing shift to .lrc`);
    } catch (err) {
      notify(err.message || "Could not save lyric timing offset", true);
    } finally {
      setSavingOffset(false);
    }
  }

  // Pause auto-scroll briefly when user scrolls manually
  React.useEffect(() => {
    const pauseAuto = () => {
      userScrollPauseUntilRef.current = Date.now() + 4000;
    };
    window.addEventListener("wheel", pauseAuto, { passive: true });
    window.addEventListener("touchmove", pauseAuto, { passive: true });
    return () => {
      window.removeEventListener("wheel", pauseAuto);
      window.removeEventListener("touchmove", pauseAuto);
    };
  }, []);

  // Feed local track cover into --am-cover so Liquid Glass's full-bleed /lyrics backdrop works on local files
  React.useEffect(() => {
    if (!coverUrl) return;
    const prev = document.documentElement.style.getPropertyValue("--am-cover");
    document.documentElement.style.setProperty("--am-cover", `url("${coverUrl}")`);
    document.documentElement.classList.add("am-has-cover");
    return () => {
      if (prev) document.documentElement.style.setProperty("--am-cover", prev);
    };
  }, [coverUrl]);

  if (!displayTitle) {
    return h(
      "div",
      { className: "lv-lyrics-page" },
      h(
        "div",
        { className: "lv-lyrics-empty" },
        h("div", { style: { fontSize: 22, fontWeight: 700, marginBottom: 8 } }, "Play a local track to see lyrics"),
        h(
          "button",
          { type: "button", className: "lv-btn lv-btn-soft", onClick: onGoBack },
          h(Icon, { name: "back", size: 14 }),
          "Back to Local Vault"
        )
      )
    );
  }

  const showIntroDots =
    isSynced && activeIdx === -1 && typeof lines[0]?.time_ms === "number" && Math.max(0, lines[0].time_ms + offsetMs) > 1200;

  return h(
    "div",
    { className: "lv-lyrics-page" },
    coverUrl &&
      h("div", {
        className: "lv-lyrics-bg",
        style: {
          backgroundImage: `linear-gradient(rgba(var(--spice-rgb-main, 18, 18, 18), 0.72), rgba(var(--spice-rgb-main, 18, 18, 18), 0.72)), url("${coverUrl}")`,
        },
      }),
    h(
      "div",
      { className: "lv-lyrics-actions" },
      isSynced &&
        lines.length > 0 &&
        h(
          "div",
          { className: "lv-lyrics-offset-bar", title: "Nudge synced lyric timing (early/late leaks & edits)" },
          h(
            "button",
            {
              type: "button",
              className: "lv-offset-btn",
              title: "Shift timestamps -0.5s (earlier)",
              disabled: savingOffset,
              onClick: () => setOffsetMs((prev) => prev - 500),
            },
            "-0.5s"
          ),
          h(
            "button",
            {
              type: "button",
              className: `lv-offset-val ${offsetMs !== 0 ? "dirty" : ""}`,
              title: offsetMs !== 0 ? "Click to reset timing offset" : "Timing offset",
              disabled: offsetMs === 0 || savingOffset,
              onClick: () => setOffsetMs(0),
            },
            `${offsetMs > 0 ? "+" : ""}${(offsetMs / 1000).toFixed(1)}s`
          ),
          h(
            "button",
            {
              type: "button",
              className: "lv-offset-btn",
              title: "Shift timestamps +0.5s (later)",
              disabled: savingOffset,
              onClick: () => setOffsetMs((prev) => prev + 500),
            },
            "+0.5s"
          ),
          offsetMs !== 0 &&
            activeTrack &&
            h(
              "button",
              {
                type: "button",
                className: "lv-offset-save",
                title: "Persist shifted timestamps to .lrc sidecar",
                disabled: savingOffset,
                onClick: handleSaveOffset,
              },
              savingOffset ? "…" : "Save"
            )
        ),
      h(
        "button",
        {
          type: "button",
          className: "lv-btn lv-btn-icon",
          title: "Re-fetch lyrics from LRCLIB",
          disabled: refetching || loading,
          onClick: () => loadLyrics(true),
        },
        h(Icon, { name: "refresh", size: 14 })
      ),
      activeTrack &&
        onEditLyrics &&
        h(
          "button",
          {
            type: "button",
            className: "lv-btn lv-btn-icon",
            title: "Edit or attach .lrc lyrics",
            onClick: () => onEditLyrics(activeTrack),
          },
          h(Icon, { name: "edit", size: 14 })
        )
    ),

    h(
      "div",
      { className: "lv-lyrics-content" },
      loading &&
        h("div", { className: "lv-lyrics-empty" }, h("div", { style: { fontSize: 18, fontWeight: 600, color: "var(--lv-subtext)" } }, "Loading lyrics…")),
      !loading &&
        lyricsData !== null &&
        lines.length === 0 &&
        h(
          "div",
          { className: "lv-lyrics-empty" },
          h("div", { style: { fontSize: 24, fontWeight: 700, marginBottom: 8 } }, "No lyrics found for this track yet"),
          h(
            "div",
            { style: { fontSize: 14, color: "var(--lv-subtext)", maxWidth: 440, marginBottom: 18, lineHeight: 1.5 } },
            "No match found on LRCLIB, NetEase, or lyrics.ovh. For rare leaks or demos, grab them from Genius or paste a local .lrc file."
          ),
          h(
            "div",
            { style: { display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" } },
            activeTrack &&
              onEditLyrics &&
              h(
                "button",
                { type: "button", className: "lv-btn lv-btn-primary", onClick: () => onEditLyrics(activeTrack) },
                h(Icon, { name: "edit", size: 14 }),
                "Add / Paste Lyrics (.lrc)"
              ),
            h(
              "a",
              {
                href: `https://genius.com/search?q=${encodeURIComponent(`${displayArtist} ${displayTitle}`.trim())}`,
                target: "_blank",
                rel: "noopener noreferrer",
                className: "lv-btn",
                style: { textDecoration: "none" },
              },
              "Search Genius ↗"
            ),
            h(
              "button",
              { type: "button", className: "lv-btn", disabled: refetching, onClick: () => loadLyrics(true) },
              h(Icon, { name: "refresh", size: 14 }),
              refetching ? "Searching…" : "Retry Auto-Fetch"
            )
          )
        ),
      !loading &&
        lines.length > 0 &&
        h(
          "div",
          { className: "lv-lyrics-lines" },
          showIntroDots &&
            h(
              "div",
              { className: "lv-lyrics-intro-dots", "aria-hidden": "true" },
              h("span"),
              h("span"),
              h("span")
            ),
          lines.map((line, i) => {
            const text = line.text || "♪";
            let cls = "lv-lyric-line";
            if (!isSynced) {
              cls += " plain";
            } else if (i === activeIdx) {
              cls += " active";
            } else if (i < activeIdx) {
              cls += " passed";
            } else {
              cls += " upcoming";
            }
            return h(
              "div",
              {
                key: `${i}-${line.time_ms ?? "p"}`,
                ref: (el) => {
                  lineRefs.current[i] = el;
                },
                dir: "auto",
                className: cls,
                onClick: isSynced ? () => handleSeekLine(line.time_ms) : undefined,
              },
              text
            );
          }),
          h(
            "div",
            { className: "lv-lyrics-footer" },
            lyricsData?.source === "sidecar"
              ? "Loaded from local .lrc file"
              : lyricsData?.source === "netease"
                ? "Synced lyrics provided by NetEase"
                : lyricsData?.source === "lyrics.ovh"
                  ? "Plain lyrics provided by lyrics.ovh"
                  : "Synced lyrics provided by LRCLIB"
          )
        )
    )
  );
}

// ---------------------------------------------------------------------------
// Lyrics Binary Search + Windowed Track-List & Card-Grid Virtualization
// ---------------------------------------------------------------------------
function findActiveLyricIndex(lines, targetMs, offsetMs = 0) {
  if (!Array.isArray(lines) || !lines.length) return -1;
  const shift = Number(offsetMs) || 0;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const tm = lines[mid]?.time_ms;
    if (typeof tm === "number") {
      const effTm = Math.max(0, tm + shift);
      if (effTm <= targetMs) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    } else {
      // Un-timed fallback line inside a mixed array: step linearly left/right
      let found = -1;
      for (let i = 0; i < lines.length; i++) {
        const lm = lines[i]?.time_ms;
        if (typeof lm === "number") {
          const effLm = Math.max(0, lm + shift);
          if (effLm <= targetMs) found = i;
          else break;
        }
      }
      return found;
    }
  }
  return ans;
}

function computeVirtualWindow(totalCount, scrollTop, viewportHeight, itemHeight, overscan = 10) {
  const count = Math.max(0, Number(totalCount) || 0);
  const rowH = Math.max(1, Number(itemHeight) || 54);
  const vpH = Math.max(rowH, Number(viewportHeight) || 720);
  if (count === 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };
  const maxScrollTop = Math.max(0, count * rowH - vpH);
  const top = Math.min(Math.max(0, Number(scrollTop) || 0), maxScrollTop);
  const firstVisible = Math.floor(top / rowH);
  const visibleCount = Math.ceil(vpH / rowH);
  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(count, firstVisible + visibleCount + overscan);
  return {
    start,
    end,
    padTop: start * rowH,
    padBottom: Math.max(0, (count - end) * rowH),
  };
}

function findScrollContainer(el) {
  let cur = el?.parentElement || null;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    try {
      const style = window.getComputedStyle(cur);
      const oy = style?.overflowY || style?.overflow || "";
      if (oy === "auto" || oy === "scroll" || oy === "overlay") {
        return cur;
      }
    } catch {}
    cur = cur.parentElement;
  }
  return window;
}

function useVirtualWindow({ containerRef, totalCount, itemHeight, enabled, overscan = 10 }) {
  const React = getReact();
  const [win, setWin] = React.useState(() =>
    enabled
      ? computeVirtualWindow(totalCount, 0, typeof window !== "undefined" ? window.innerHeight || 800 : 800, itemHeight, overscan)
      : { start: 0, end: totalCount, padTop: 0, padBottom: 0 }
  );

  React.useEffect(() => {
    if (!enabled) {
      setWin({ start: 0, end: totalCount, padTop: 0, padBottom: 0 });
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const scroller = findScrollContainer(container);
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const node = containerRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      let vpH = window.innerHeight || 800;
      let relativeScrollTop = -rect.top;
      if (scroller !== window && typeof scroller.getBoundingClientRect === "function") {
        const sRect = scroller.getBoundingClientRect();
        vpH = scroller.clientHeight || sRect.height || vpH;
        relativeScrollTop = sRect.top - rect.top;
      }
      const next = computeVirtualWindow(totalCount, relativeScrollTop, vpH, itemHeight, overscan);
      setWin((prev) =>
        prev.start === next.start && prev.end === next.end && prev.padTop === next.padTop && prev.padBottom === next.padBottom
          ? prev
          : next
      );
    };

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(measure);
    };

    measure();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    let ro = null;
    if (typeof ResizeObserver === "function" && scroller !== window) {
      try {
        ro = new ResizeObserver(schedule);
        ro.observe(scroller);
      } catch {}
    }
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      try { ro?.disconnect(); } catch {}
    };
  }, [enabled, totalCount, itemHeight, overscan]);

  return enabled ? win : { start: 0, end: totalCount, padTop: 0, padBottom: 0 };
}

function VirtualizedTrackBody({ tracksList, enabled, defaultRowHeight = 54, overscan = 10, renderRow }) {
  const React = getReact();
  const h = React.createElement;
  const containerRef = React.useRef(null);
  const [rowHeight, setRowHeight] = React.useState(defaultRowHeight);
  const win = useVirtualWindow({
    containerRef,
    totalCount: tracksList.length,
    itemHeight: rowHeight,
    enabled,
    overscan,
  });

  React.useEffect(() => {
    if (!enabled) return;
    const node = containerRef.current;
    if (!node) return;
    const firstRow = node.querySelector(".lv-track-row");
    if (firstRow) {
      const hPx = Math.round(firstRow.getBoundingClientRect().height);
      if (hPx >= 36 && hPx <= 120 && Math.abs(hPx - rowHeight) >= 2) {
        setRowHeight(hPx);
      }
    }
  }, [enabled, tracksList.length, win.start]);

  if (!enabled) {
    return h("div", { ref: containerRef, className: "lv-virtual-body" }, tracksList.map((t, idx) => renderRow(t, idx)));
  }

  const visible = [];
  for (let i = win.start; i < win.end && i < tracksList.length; i++) {
    visible.push(renderRow(tracksList[i], i));
  }
  return h(
    "div",
    { ref: containerRef, className: "lv-virtual-body" },
    win.padTop > 0 && h("div", { key: "__pad_top__", style: { height: win.padTop }, "aria-hidden": "true" }),
    visible,
    win.padBottom > 0 && h("div", { key: "__pad_bot__", style: { height: win.padBottom }, "aria-hidden": "true" })
  );
}

let _MemoAlbumCard = null;
function getAlbumCardComponent() {
  if (_MemoAlbumCard) return _MemoAlbumCard;
  const React = getReact();
  const h = React.createElement;
  _MemoAlbumCard = React.memo(function AlbumCard({ alb, subText, metaText, showLosslessDot, actionsRef }) {
    return h(
      "div",
      {
        className: "lv-media-card",
        onClick: () => actionsRef.current?.openAlbum?.(alb.id),
      },
      h(CoverArt, {
        artworkUrl: alb.artwork_url,
        onPlay: () => actionsRef.current?.playAlbum?.(alb),
      }),
      h("div", { className: "lv-card-title" }, alb.name),
      h("div", { className: "lv-card-sub" }, subText),
      metaText &&
        h(
          "div",
          { className: "lv-card-meta" },
          showLosslessDot && h("span", { className: "lv-fmt-dot lossless", title: "Contains non-Spotify tracks" }),
          metaText
        )
    );
  });
  return _MemoAlbumCard;
}

let _MemoArtistCard = null;
function getArtistCardComponent() {
  if (_MemoArtistCard) return _MemoArtistCard;
  const React = getReact();
  const h = React.createElement;
  _MemoArtistCard = React.memo(function ArtistCard({ art, subText, actionsRef }) {
    return h(
      "div",
      {
        className: "lv-media-card",
        style: { textAlign: "center" },
        onClick: () => actionsRef.current?.openArtist?.(art.id),
      },
      h(CoverArt, {
        artworkUrl: art.portrait_url || art.artwork_url,
        fallbackArtworkUrl: art.artwork_url,
        round: true,
        onPlay: () => actionsRef.current?.playArtist?.(art),
      }),
      h("div", { className: "lv-card-title" }, art.name),
      h("div", { className: "lv-card-sub" }, subText)
    );
  });
  return _MemoArtistCard;
}

function VirtualizedCardGrid({
  items,
  enabled,
  minCardWidth = 176,
  colGap = 16,
  rowGap = 22,
  overscanRows = 3,
  renderCard,
}) {
  const React = getReact();
  const h = React.createElement;
  const containerRef = React.useRef(null);
  const [gridDims, setGridDims] = React.useState({ cols: 5, rowHeight: 266 });

  React.useEffect(() => {
    if (!enabled) return;
    const node = containerRef.current;
    if (!node) return;
    const updateDims = () => {
      const w = node.clientWidth || 960;
      const cols = Math.max(1, Math.floor((w + colGap) / (minCardWidth + colGap)));
      const cardW = (w - (cols - 1) * colGap) / cols;
      const estRowH = Math.round(cardW + 68 + rowGap);
      setGridDims((prev) => (prev.cols === cols && Math.abs(prev.rowHeight - estRowH) < 4 ? prev : { cols, rowHeight: estRowH }));
    };
    updateDims();
    let ro = null;
    if (typeof ResizeObserver === "function") {
      try {
        ro = new ResizeObserver(updateDims);
        ro.observe(node);
      } catch {}
    }
    window.addEventListener("resize", updateDims, { passive: true });
    return () => {
      window.removeEventListener("resize", updateDims);
      try { ro?.disconnect(); } catch {}
    };
  }, [enabled, minCardWidth, colGap, rowGap]);

  const totalRows = Math.ceil(items.length / Math.max(1, gridDims.cols));
  const win = useVirtualWindow({
    containerRef,
    totalCount: totalRows,
    itemHeight: gridDims.rowHeight,
    enabled,
    overscan: overscanRows,
  });

  if (!enabled) {
    return h("div", { ref: containerRef, className: "lv-card-grid" }, items.map(renderCard));
  }

  const startIdx = win.start * gridDims.cols;
  const endIdx = Math.min(items.length, win.end * gridDims.cols);
  const slice = [];
  for (let i = startIdx; i < endIdx; i++) {
    slice.push(renderCard(items[i]));
  }
  return h(
    "div",
    { ref: containerRef, className: "lv-virtual-grid-wrap" },
    win.padTop > 0 && h("div", { key: "__gpad_top__", style: { height: win.padTop }, "aria-hidden": "true" }),
    h(
      "div",
      {
        className: "lv-card-grid",
        style: { gridTemplateColumns: `repeat(${gridDims.cols}, minmax(0, 1fr))` },
      },
      slice
    ),
    win.padBottom > 0 && h("div", { key: "__gpad_bot__", style: { height: win.padBottom }, "aria-hidden": "true" })
  );
}
