"""Runtime defaults; dependencies come from the project's own virtual environment."""
import importlib.util
import os
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parent
for stream in (sys.stdout,sys.stderr):
    if hasattr(stream,'reconfigure'):stream.reconfigure(encoding='utf-8')
os.environ.setdefault('NUMBA_CACHE_DIR',str(ROOT/'.cache/numba'))
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
os.environ.setdefault('MKL_NUM_THREADS','1')
# Prevent broken namespace-only pyarrow folders on Windows from crashing sklearn/pandas imports inside librosa
try:
    import pyarrow as _pa
    if not hasattr(_pa, '__version__'):
        sys.modules['pyarrow'] = None
except Exception:
    sys.modules['pyarrow'] = None
