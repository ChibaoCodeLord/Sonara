import json
import shutil
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

EXTRAS_DIR = Path(r"E:\HOCKY7\PBL6\SORANA-CODE\Sonara_Outside\qbh_extras")
LIB_DIR = EXTRAS_DIR / "library_1000"
STAGING_MP3 = Path(r"E:\HOCKY7\PBL6\SORANA-CODE\Sonara_Outside\backend_staging\mp3")
MANIFEST_PATH = LIB_DIR / "manifest_1000.json"
ZIP_PATH = EXTRAS_DIR / "sonara_library_1000.zip"


def fetch_one(item: dict):
    fname = item["filename"]
    dst = LIB_DIR / fname
    if dst.is_file() and dst.stat().st_size > 10_000:
        return fname, "cached"

    staged = STAGING_MP3 / fname
    if staged.is_file() and staged.stat().st_size > 10_000:
        shutil.copy2(staged, dst)
        return fname, "copied_local"

    url = item.get("audio_url") or ""
    if not url:
        return fname, "missing_url"

    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            if len(data) > 10_000:
                dst.write_bytes(data)
                return fname, "downloaded_cloud"
        except Exception as e:
            if attempt == 2:
                return fname, f"failed:{e}"
            time.sleep(1.5 * (attempt + 1))
    return fname, "failed"


def main():
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    tracks = manifest["tracks"]
    print(f"[GATHER] Syncing {len(tracks)} MP3 files into {LIB_DIR}...", flush=True)

    stats = {}
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(fetch_one, t) for t in tracks]
        for idx, fut in enumerate(as_completed(futs), 1):
            _, st = fut.result()
            stats[st] = stats.get(st, 0) + 1
            if idx % 100 == 0 or idx == len(tracks):
                print(f"  [{idx}/{len(tracks)}] {stats}", flush=True)

    mp3_files = sorted(LIB_DIR.glob("*.mp3"))
    print(f"[ZIP] Packing {len(mp3_files)} MP3s + manifest into {ZIP_PATH}...", flush=True)
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_STORED) as zf:
        for p in [MANIFEST_PATH, LIB_DIR / "manifest_1000.csv", *mp3_files]:
            if p.is_file():
                zf.write(p, arcname=f"library/{p.name}")

    size_gb = ZIP_PATH.stat().st_size / (1024 ** 3)
    print(f"[DONE] MP3s={len(mp3_files)} | Zip={ZIP_PATH} ({size_gb:.2f} GB)", flush=True)


if __name__ == "__main__":
    main()
