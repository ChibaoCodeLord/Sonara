import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STAGING_DIR = ROOT / "staging"
DEFAULT_MANIFEST = STAGING_DIR / "candidates_for_1000.json"
DEFAULT_OUT = STAGING_DIR / "mp3"
FFMPEG_BIN = shutil.which("ffmpeg") or r"C:\Users\ADMIN\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-8.1-full_build\bin\ffmpeg.exe"
NODE_BIN = shutil.which("node") or r"C:\Program Files\nodejs\node.exe"


def download_itunes_preview(cand: dict, out_dir: Path):
    code = cand["song_code"]
    target = out_dir / f"{code}.mp3"
    if target.is_file() and target.stat().st_size > 50_000:
        return code, "cached"

    url = cand.get("itunes_preview_url") or cand.get("preview_url")
    if not url:
        return code, "no_preview_url"

    tmp_m4a = out_dir / f"{code}.tmp.m4a"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            tmp_m4a.write_bytes(resp.read())
        cmd = [
            FFMPEG_BIN, "-y", "-i", str(tmp_m4a),
            "-vn", "-c:a", "libmp3lame", "-b:a", "192k",
            str(target),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if res.returncode == 0 and target.is_file() and target.stat().st_size > 50_000:
            return code, "downloaded_itunes"
        return code, "ffmpeg_failed"
    except Exception as e:
        return code, f"error:{e}"
    finally:
        if tmp_m4a.exists():
            try:
                tmp_m4a.unlink()
            except OSError:
                pass


def download_one(cand: dict, out_dir: Path, tol_sec: float = 18.0, source: str = "youtube"):
    if source == "itunes-preview":
        return download_itunes_preview(cand, out_dir)
    code = cand["song_code"]
    target = out_dir / f"{code}.mp3"
    if target.is_file() and target.stat().st_size > 50_000:
        return code, "cached"

    title = cand["title"]
    artist = cand["artist"]
    exp_sec = float(cand.get("duration_ms", 0)) / 1000.0
    query = f"ytsearch3:{title} {artist} audio"

    try:
        probe_cmd = [
            sys.executable, "-m", "yt_dlp",
            "--js-runtimes", f"node:{NODE_BIN}",
            "--dump-json", "--no-playlist", "--quiet", "--no-warnings",
            query,
        ]
        res = subprocess.run(probe_cmd, capture_output=True, text=True, timeout=45, encoding="utf-8", errors="replace")
        if res.returncode != 0 or not res.stdout.strip():
            return code, "probe_failed"

        best_url = None
        best_diff = 1e9
        for line in res.stdout.strip().splitlines():
            try:
                info = json.loads(line)
            except Exception:
                continue
            dur = float(info.get("duration") or 0)
            if dur <= 0:
                continue
            vtitle = (info.get("title") or "").lower()
            if any(bad in vtitle for bad in ("karaoke", "instrumental", "cover", "remix", "1 hour", "slowed", "sped up")):
                continue
            diff = abs(dur - exp_sec) if exp_sec > 0 else 0.0
            if diff < best_diff:
                best_diff = diff
                best_url = info.get("webpage_url") or info.get("url")

        if not best_url or (exp_sec > 0 and best_diff > tol_sec):
            return code, f"duration_mismatch"

        dl_cmd = [
            sys.executable, "-m", "yt_dlp",
            "--js-runtimes", f"node:{NODE_BIN}",
            "--ffmpeg-location", str(Path(FFMPEG_BIN).parent),
            "-x", "--audio-format", "mp3", "--audio-quality", "192K",
            "--no-playlist", "--quiet", "--no-warnings",
            "-o", str(out_dir / f"{code}.%(ext)s"),
            best_url,
        ]
        dl = subprocess.run(dl_cmd, capture_output=True, text=True, timeout=120)
        if dl.returncode == 0 and target.is_file() and target.stat().st_size > 50_000:
            return code, "downloaded"
        return code, "download_failed"
    except Exception as e:
        return code, f"error:{e}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", default=str(DEFAULT_MANIFEST))
    ap.add_argument("--out-dir", default=str(DEFAULT_OUT))
    ap.add_argument("--limit", type=int, default=519)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--source", choices=["youtube", "itunes-preview"], default="youtube")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    data = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    cands = (data.get("candidates") or [])[:args.limit]
    print(f"[DL] Processing {len(cands)} candidates into {out_dir} (workers={args.workers}, source={args.source})...", flush=True)

    stats = {}
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(download_one, c, out_dir, 18.0, args.source) for c in cands]
        for idx, fut in enumerate(as_completed(futs), 1):
            code, st = fut.result()
            stats[st] = stats.get(st, 0) + 1
            if idx % 20 == 0 or idx == len(cands):
                print(f"  [{idx}/{len(cands)}] {stats}", flush=True)
    print(f"[DONE] Final stats: {stats}", flush=True)


if __name__ == "__main__":
    main()
