"""Runtime defaults; dependencies come from the project's own virtual environment."""
import importlib.util
import os
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[2]

def resolve_data_root():
    override=os.environ.get('QBH_DATA_DIR','').strip()
    if override:
        return Path(override).expanduser().resolve()
    outside=ROOT.parent.parent/'Sonara_Outside'/'qbh_data'
    if outside.is_dir():
        return outside.resolve()
    return ROOT

DATA_ROOT=resolve_data_root()
for stream in (sys.stdout,sys.stderr):
    if hasattr(stream,'reconfigure'):stream.reconfigure(encoding='utf-8')
os.environ.setdefault('NUMBA_CACHE_DIR',str(DATA_ROOT/'.cache/numba'))
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
os.environ.setdefault('MKL_NUM_THREADS','1')
# Prevent broken namespace-only pyarrow folders on Windows from crashing sklearn/pandas imports inside librosa
try:
    import pyarrow as _pa
    if not hasattr(_pa, '__version__'):
        sys.modules['pyarrow'] = None
except Exception:
    sys.modules['pyarrow'] = None
