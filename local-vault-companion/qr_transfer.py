"""Opt-in ephemeral Wi-Fi Send-to-Phone transfer server & pure-stdlib QR SVG generator."""

from __future__ import annotations

import os
import secrets
import shutil
import socket
import tempfile
import threading
import time
import zipfile
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import quote


# ---------------------------------------------------------------------------
# Pure-Python ISO/IEC 18004 QR Code Generator (Byte mode, EC Level L, v1..v6)
# Zero third-party dependencies — produces crisp vector SVG for up to 134 bytes.
# ---------------------------------------------------------------------------

_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        nxt = [0] * (len(poly) + 1)
        root = _GF_EXP[i]
        for j, c in enumerate(poly):
            nxt[j] ^= c
            nxt[j + 1] ^= _gf_mul(c, root)
        poly = nxt
    return poly


def _rs_remainder(data: list[int], ec_len: int) -> list[int]:
    gen = _rs_generator(ec_len)
    rem = list(data) + [0] * ec_len
    for i in range(len(data)):
        coef = rem[i]
        if coef != 0:
            for j in range(1, len(gen)):
                rem[i + j] ^= _gf_mul(gen[j], coef)
    return rem[len(data) :]


# (version, total_data_cw, ec_cw_per_block, num_blocks, alignment_positions)
_QR_LEVEL_L_SPECS = [
    (1, 19, 7, 1, []),
    (2, 34, 10, 1, [6, 18]),
    (3, 55, 15, 1, [6, 22]),
    (4, 80, 20, 1, [6, 26]),
    (5, 108, 26, 1, [6, 30]),
    (6, 136, 18, 2, [6, 34]),
]


def _format_bits(mask: int) -> int:
    # EC Level L = 01 (binary) -> 5-bit data = (0b01 << 3) | mask
    data = (0b01 << 3) | (mask & 7)
    rem = data << 10
    gen = 0b10100110111
    for shift in range(4, -1, -1):
        if rem & (1 << (shift + 10)):
            rem ^= gen << shift
    return ((data << 10) | rem) ^ 0b101010000010010


def generate_qr_matrix(text: str) -> list[list[bool]]:
    """Encode UTF-8 `text` (up to ~134 bytes) into a QR code boolean matrix (EC Level L)."""
    payload = text.encode("utf-8")
    spec = None
    for cand in _QR_LEVEL_L_SPECS:
        # Byte mode header: 4 bits mode + 8 bits length = 12 bits -> 2 bytes overhead (with 4-bit terminator)
        if len(payload) <= cand[1] - 2:
            spec = cand
            break
    if spec is None:
        raise ValueError(f"QR payload too long ({len(payload)} bytes; max 134)")

    version, total_data_cw, ec_cw, num_blocks, align_pos = spec
    size = 17 + 4 * version

    # 1. Build bit stream: Mode 0100 (Byte), 8-bit length, payload bytes, terminator, pad
    bits: list[int] = []

    def _append_bits(val: int, length: int) -> None:
        for shift in range(length - 1, -1, -1):
            bits.append((val >> shift) & 1)

    _append_bits(0b0100, 4)
    _append_bits(len(payload), 8)
    for b in payload:
        _append_bits(b, 8)
    capacity_bits = total_data_cw * 8
    term_len = min(4, capacity_bits - len(bits))
    _append_bits(0, term_len)
    while len(bits) % 8 != 0:
        bits.append(0)
    data_cw: list[int] = []
    for i in range(0, len(bits), 8):
        byte = 0
        for j in range(8):
            byte = (byte << 1) | bits[i + j]
        data_cw.append(byte)
    pad_bytes = (0xEC, 0x11)
    pad_idx = 0
    while len(data_cw) < total_data_cw:
        data_cw.append(pad_bytes[pad_idx % 2])
        pad_idx += 1

    # 2. Split into RS blocks & interleave
    block_size = total_data_cw // num_blocks
    data_blocks: list[list[int]] = []
    ec_blocks: list[list[int]] = []
    offset = 0
    for _ in range(num_blocks):
        blk = data_cw[offset : offset + block_size]
        offset += block_size
        data_blocks.append(blk)
        ec_blocks.append(_rs_remainder(blk, ec_cw))

    final_cw: list[int] = []
    for i in range(block_size):
        for blk in data_blocks:
            final_cw.append(blk[i])
    for i in range(ec_cw):
        for eblk in ec_blocks:
            final_cw.append(eblk[i])

    # 3. Place function patterns
    grid: list[list[bool]] = [[False] * size for _ in range(size)]
    is_func: list[list[bool]] = [[False] * size for _ in range(size)]

    def _set_func(r: int, c: int, val: bool) -> None:
        if 0 <= r < size and 0 <= c < size:
            grid[r][c] = val
            is_func[r][c] = True

    def _place_finder(top: int, left: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = top + dr, left + dc
                if not (0 <= r < size and 0 <= c < size):
                    continue
                if 0 <= dr <= 6 and 0 <= dc <= 6:
                    dark = dr in (0, 6) or dc in (0, 6) or (2 <= dr <= 4 and 2 <= dc <= 4)
                else:
                    dark = False
                _set_func(r, c, dark)

    _place_finder(0, 0)
    _place_finder(0, size - 7)
    _place_finder(size - 7, 0)

    # Timing patterns
    for i in range(8, size - 8):
        _set_func(6, i, i % 2 == 0)
        _set_func(i, 6, i % 2 == 0)

    # Alignment patterns
    for ar in align_pos:
        for ac in align_pos:
            if (ar == 6 and ac == 6) or (ar == 6 and ac == size - 7) or (ar == size - 7 and ac == 6):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    dark = max(abs(dr), abs(dc)) != 1
                    _set_func(ar + dr, ac + dc, dark)

    # Dark module & reserve format areas
    _set_func(4 * version + 9, 8, True)
    for i in range(9):
        if i != 6:
            _set_func(8, i, False)
            _set_func(i, 8, False)
    for i in range(8):
        _set_func(8, size - 1 - i, False)
    for i in range(7):
        _set_func(size - 1 - i, 8, False)

    # 4. Place data bits in upward/downward 2-column zig-zag
    stream_bits: list[bool] = []
    for cw in final_cw:
        for shift in range(7, -1, -1):
            stream_bits.append(bool((cw >> shift) & 1))

    bit_idx = 0
    col = size - 1
    upward = True
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for dc in (0, -1):
                c = col + dc
                if not is_func[r][c]:
                    grid[r][c] = stream_bits[bit_idx] if bit_idx < len(stream_bits) else False
                    bit_idx += 1
        col -= 2
        upward = not upward

    # 5. Evaluate masks 0..7 and select lowest penalty
    def _mask_cond(mask_id: int, r: int, c: int) -> bool:
        if mask_id == 0:
            return (r + c) % 2 == 0
        if mask_id == 1:
            return r % 2 == 0
        if mask_id == 2:
            return c % 3 == 0
        if mask_id == 3:
            return (r + c) % 3 == 0
        if mask_id == 4:
            return ((r // 2) + (c // 3)) % 2 == 0
        if mask_id == 5:
            return ((r * c) % 2) + ((r * c) % 3) == 0
        if mask_id == 6:
            return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
        return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0

    def _apply_mask(mask_id: int) -> list[list[bool]]:
        out = [row[:] for row in grid]
        for r in range(size):
            for c in range(size):
                if not is_func[r][c] and _mask_cond(mask_id, r, c):
                    out[r][c] = not out[r][c]
        fmt = _format_bits(mask_id)
        # Top-left format bits
        coords1 = [(8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8), (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8)]
        coords2 = [(size - 1, 8), (size - 2, 8), (size - 3, 8), (size - 4, 8), (size - 5, 8), (size - 6, 8), (size - 7, 8), (8, size - 8), (8, size - 7), (8, size - 6), (8, size - 5), (8, size - 4), (8, size - 3), (8, size - 2), (8, size - 1)]
        for i in range(15):
            bit = bool((fmt >> (14 - i)) & 1)
            r1, c1 = coords1[i]
            r2, c2 = coords2[i]
            out[r1][c1] = bit
            out[r2][c2] = bit
        return out

    def _penalty(mat: list[list[bool]]) -> int:
        pen = 0
        for r in range(size):
            run_val = mat[r][0]
            run_len = 1
            for c in range(1, size):
                if mat[r][c] == run_val:
                    run_len += 1
                else:
                    if run_len >= 5:
                        pen += 3 + (run_len - 5)
                    run_val = mat[r][c]
                    run_len = 1
            if run_len >= 5:
                pen += 3 + (run_len - 5)
        for c in range(size):
            run_val = mat[0][c]
            run_len = 1
            for r in range(1, size):
                if mat[r][c] == run_val:
                    run_len += 1
                else:
                    if run_len >= 5:
                        pen += 3 + (run_len - 5)
                    run_val = mat[r][c]
                    run_len = 1
            if run_len >= 5:
                pen += 3 + (run_len - 5)
        for r in range(size - 1):
            for c in range(size - 1):
                v = mat[r][c]
                if v == mat[r][c + 1] == mat[r + 1][c] == mat[r + 1][c + 1]:
                    pen += 3
        dark_count = sum(1 for row in mat for cell in row if cell)
        pct = abs((dark_count * 100) // (size * size) - 50)
        pen += (pct // 5) * 10
        return pen

    best_mat = None
    best_pen = 10**9
    for mid in range(8):
        cand_mat = _apply_mask(mid)
        p = _penalty(cand_mat)
        if p < best_pen:
            best_pen = p
            best_mat = cand_mat
    return best_mat  # type: ignore[return-value]


def generate_qr_svg(text: str, *, quiet_zone: int = 2) -> str:
    """Render a crisp, high-contrast SVG QR code string for `text`."""
    mat = generate_qr_matrix(text)
    size = len(mat)
    vb = size + quiet_zone * 2
    rects: list[str] = []
    for r, row in enumerate(mat):
        c = 0
        while c < size:
            if row[c]:
                start = c
                while c < size and row[c]:
                    c += 1
                rects.append(f'<rect x="{start + quiet_zone}" y="{r + quiet_zone}" width="{c - start}" height="1"/>')
            else:
                c += 1
    body = "".join(rects)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}" shape-rendering="crispEdges">'
        f'<rect width="{vb}" height="{vb}" fill="#ffffff"/>'
        f'<g fill="#000000">{body}</g>'
        f"</svg>"
    )


# ---------------------------------------------------------------------------
# Ephemeral Opt-In LAN Transfer Server (0.0.0.0:<ephemeral>, auto-expiring)
# ---------------------------------------------------------------------------

def detect_lan_ip() -> str:
    """Return the primary LAN IPv4 address without sending network traffic."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("192.0.2.1", 80))
        ip = sock.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    finally:
        sock.close()
    try:
        host_ip = socket.gethostbyname(socket.gethostname())
        if host_ip and not host_ip.startswith("127."):
            return host_ip
    except OSError:
        pass
    return "127.0.0.1"


class _EphemeralTransferSession:
    def __init__(
        self,
        token: str,
        file_path: Path,
        download_name: str,
        *,
        is_temp_zip: bool,
        temp_dir: Path | None,
        ttl_seconds: int,
        track_count: int,
        total_size: int,
    ) -> None:
        self.token = token
        self.file_path = file_path
        self.download_name = download_name
        self.is_temp_zip = is_temp_zip
        self.temp_dir = temp_dir
        self.created_at = time.time()
        self.expires_at = self.created_at + ttl_seconds
        self.track_count = track_count
        self.total_size = total_size
        self.downloads = 0
        self.active_downloads = 0
        self.io_lock = threading.Lock()
        self.server: ThreadingHTTPServer | None = None
        self.port: int = 0
        self.closed = False

    def cleanup_temp_if_idle(self) -> None:
        with self.io_lock:
            if not self.closed or self.active_downloads > 0:
                return
            tdir = self.temp_dir
            self.temp_dir = None
        if tdir and tdir.exists():
            shutil.rmtree(tdir, ignore_errors=True)


def cleanup_stale_transfer_dirs(
    max_age_seconds: int = 900,
    *,
    exclude_dirs: set[Path] | None = None,
) -> int:
    """Remove orphaned `spotivault-qr-*` temp directories left behind by crashes/forced stops."""
    removed = 0
    tmp_root = Path(tempfile.gettempdir())
    now = time.time()
    excluded = {str(p.resolve()) for p in (exclude_dirs or set())}
    try:
        for entry in tmp_root.glob("spotivault-qr-*"):
            if not entry.is_dir():
                continue
            try:
                if excluded and str(entry.resolve()) in excluded:
                    continue
                if max_age_seconds <= 0 or (now - entry.stat().st_mtime) >= max_age_seconds:
                    shutil.rmtree(entry, ignore_errors=True)
                    removed += 1
            except OSError:
                continue
    except OSError:
        pass
    return removed


class TransferManager:
    """Manages opt-in temporary LAN download sessions with ephemeral tokens & QR codes."""

    MAX_CONCURRENT_SESSIONS = 3

    def __init__(self, default_ttl_seconds: int = 300) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, _EphemeralTransferSession] = {}
        self._order: list[str] = []
        self._default_ttl = default_ttl_seconds
        cleanup_stale_transfer_dirs()

    def create_transfer(
        self,
        tracks: list[dict[str, Any]],
        *,
        label: str = "",
        ttl_seconds: int | None = None,
        bind_host: str = "0.0.0.0",
        public_host: str | None = None,
    ) -> dict[str, Any]:
        valid_paths: list[tuple[Path, str]] = []
        for tr in tracks or []:
            p = Path(tr.get("path") or "")
            if p.is_file():
                valid_paths.append((p, tr.get("filename") or p.name))
        if not valid_paths:
            raise FileNotFoundError("No valid audio files found to transfer")

        ttl = max(30, min(900, int(ttl_seconds or self._default_ttl)))
        token = secrets.token_urlsafe(15)
        temp_dir: Path | None = None
        is_temp_zip = False

        # Cap concurrent active LAN transfers so runaway requests cannot fill %TEMP%
        evict_tokens: list[str] = []
        with self._lock:
            while len(self._order) >= self.MAX_CONCURRENT_SESSIONS:
                evict_tokens.append(self._order.pop(0))
        for tok in evict_tokens:
            self.close_transfer(tok)

        if len(valid_paths) == 1:
            serve_path, dl_name = valid_paths[0]
            total_size = serve_path.stat().st_size
        else:
            is_temp_zip = True
            temp_dir = Path(tempfile.mkdtemp(prefix="spotivault-qr-"))
            try:
                safe_label = "".join(ch if ch.isalnum() or ch in " -_()" else "_" for ch in (label or "SpotiVault Album")).strip()[:64] or "SpotiVault_Album"
                dl_name = f"{safe_label}.zip"
                serve_path = temp_dir / dl_name
                seen_names: set[str] = set()
                with zipfile.ZipFile(serve_path, "w", compression=zipfile.ZIP_STORED) as zf:
                    for p, fname in valid_paths:
                        arc = fname
                        n = 2
                        while arc.lower() in seen_names:
                            arc = f"{Path(fname).stem} ({n}){Path(fname).suffix}"
                            n += 1
                        seen_names.add(arc.lower())
                        zf.write(p, arcname=arc)
                total_size = serve_path.stat().st_size
            except Exception:
                shutil.rmtree(temp_dir, ignore_errors=True)
                raise

        session = _EphemeralTransferSession(
            token=token,
            file_path=serve_path,
            download_name=dl_name,
            is_temp_zip=is_temp_zip,
            temp_dir=temp_dir,
            ttl_seconds=ttl,
            track_count=len(valid_paths),
            total_size=total_size,
        )

        manager = self

        class _TransferHandler(BaseHTTPRequestHandler):
            timeout = 30

            def log_message(self, _fmt: str, *_args: Any) -> None:
                return

            def _send_headers_for_session(self) -> int | None:
                req_path = self.path.split("?", 1)[0].rstrip("/")
                if session.closed or time.time() > session.expires_at:
                    self.send_error(HTTPStatus.GONE, "Transfer link expired")
                    return None
                if req_path != f"/t/{session.token}":
                    self.send_error(HTTPStatus.NOT_FOUND, "Not found")
                    return None
                if not session.file_path.is_file():
                    self.send_error(HTTPStatus.GONE, "File unavailable")
                    return None

                fsize = session.file_path.stat().st_size
                ctype = "application/zip" if session.is_temp_zip else "application/octet-stream"
                safe_ascii = "".join(ch if 32 <= ord(ch) < 127 and ch not in '"\\' else "_" for ch in session.download_name)
                utf8_name = quote(session.download_name)
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(fsize))
                self.send_header(
                    "Content-Disposition",
                    f'attachment; filename="{safe_ascii}"; filename*=UTF-8\'\'{utf8_name}',
                )
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return fsize

            def do_HEAD(self) -> None:
                self._send_headers_for_session()

            def do_GET(self) -> None:
                with session.io_lock:
                    if session.closed or time.time() > session.expires_at:
                        self.send_error(HTTPStatus.GONE, "Transfer link expired")
                        return
                    session.active_downloads += 1
                try:
                    if self._send_headers_for_session() is None:
                        return
                    with open(session.file_path, "rb") as fh:
                        while True:
                            chunk = fh.read(256 * 1024)
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                    session.downloads += 1
                    # Auto-expire 60s after successful download (daemon timer; gives iOS Safari room for retry)
                    t_exp = threading.Timer(60.0, manager.close_transfer, args=(session.token,))
                    t_exp.daemon = True
                    t_exp.start()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                    pass
                finally:
                    with session.io_lock:
                        session.active_downloads = max(0, session.active_downloads - 1)
                    session.cleanup_temp_if_idle()

        try:
            httpd = ThreadingHTTPServer((bind_host, 0), _TransferHandler)
        except Exception:
            if temp_dir and temp_dir.exists():
                shutil.rmtree(temp_dir, ignore_errors=True)
            raise
        httpd.daemon_threads = True
        session.server = httpd
        session.port = int(httpd.server_address[1])

        srv_thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.4}, daemon=True)
        srv_thread.start()

        with self._lock:
            self._sessions[token] = session
            self._order.append(token)

        # Enforce hard TTL auto-shutdown
        timer = threading.Timer(float(ttl), self.close_transfer, args=(token,))
        timer.daemon = True
        timer.start()

        host_ip = public_host or detect_lan_ip()
        url = f"http://{host_ip}:{session.port}/t/{token}"
        qr_svg = generate_qr_svg(url)

        return {
            "token": token,
            "url": url,
            "qr_svg": qr_svg,
            "filename": session.download_name,
            "track_count": session.track_count,
            "total_size": session.total_size,
            "expires_in": ttl,
            "expires_at": int(session.expires_at),
            "is_zip": session.is_temp_zip,
        }

    def close_transfer(self, token: str) -> bool:
        with self._lock:
            session = self._sessions.pop(token, None)
            if token in self._order:
                self._order.remove(token)
        if not session:
            return False
        with session.io_lock:
            session.closed = True
        if session.server is not None:
            try:
                session.server.shutdown()
                session.server.server_close()
            except Exception:
                pass
        # Only delete temp_dir immediately when no download thread still holds the ZIP handle;
        # active download threads call cleanup_temp_if_idle() in their finally block.
        session.cleanup_temp_if_idle()
        return True

    def close_all(self) -> None:
        with self._lock:
            tokens = list(self._sessions.keys())
        for tok in tokens:
            self.close_transfer(tok)
