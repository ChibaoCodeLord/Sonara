"""Create an isolated, portable Sonara runtime. Requires Python 3.10-3.12."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import venv

from src.config.paths import DATA_ROOT, ROOT
VENV = ROOT / '.venv'
PYTHON = VENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')


def run(arguments):
    env = os.environ.copy()
    env['PIP_NO_CACHE_DIR'] = '1'
    env['PIP_DISABLE_PIP_VERSION_CHECK'] = '1'
    env['PYTHONNOUSERSITE'] = '1'
    subprocess.run([str(arg) for arg in arguments], cwd=ROOT, env=env, check=True)


def verify():
    """Validate imports and actual packaged weights without indexing user music."""
    from src.config import paths as _paths
    import numpy as np
    import scipy
    import soundfile as sf
    import librosa
    import numba
    import torch
    from src.retrieval.engine import Model, EXPECTED_PREPROCESSING

    if Path(sys.prefix).resolve() != VENV.resolve():
        raise RuntimeError('Verification must run with .venv Python.')
    checkpoint_path = DATA_ROOT / 'checkpoints/qbh_v3_inference.pt'
    checkpoint = torch.load(checkpoint_path, map_location='cpu', weights_only=True)
    contract = checkpoint['contract']
    if contract['preprocessing'] != EXPECTED_PREPROCESSING:
        raise RuntimeError('Packaged checkpoint preprocessing mismatch.')
    hp = {'input_dim':96,'embed_dim':128,
          'encoder':{'output_dims':128,'num_blocks':6,'attention_dim':256},
          'pool_type':'attention','ce':{'output_dims':30000,'weight':1.,'gamma':2},
          'triplet':{'margin':.3,'weight':.1},'center':{'weight':0.}}
    model = Model(hp).eval()
    state = {k.removeprefix('feature_extractor.'):v
             for k,v in checkpoint['model_state_dict'].items()}
    model.load_state_dict(state, strict=True)
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    with torch.inference_mode():
        embedding = model(torch.zeros(1, 83, 96))
    if embedding.shape != (1,128) or not torch.isfinite(embedding).all():
        raise RuntimeError('Model forward check failed.')
    if 'MP3' not in sf.available_formats():
        raise RuntimeError('SoundFile must support MP3 decoding.')
    report = {'status':'passed','python':sys.version.split()[0],
              'packages':{'torch':torch.__version__,'numpy':np.__version__,
                          'scipy':scipy.__version__,'soundfile':sf.__version__,
                          'librosa':librosa.__version__,'numba':numba.__version__},
              'checkpoint':str(checkpoint_path),
              'loaded_tensors':len(state),'embedding_shape':list(embedding.shape),
              'mp3_supported':True,'isolated_environment':True}
    (DATA_ROOT / '.cache').mkdir(parents=True, exist_ok=True)
    (DATA_ROOT / '.cache/installation.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print('PASS: isolated dependencies, MP3 decoding and 265 trained model tensors.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    if not (3,10) <= sys.version_info[:2] <= (3,12):
        raise RuntimeError('Install Python 3.10, 3.11 or 3.12 (64-bit); Python 3.12 is recommended.')
    if args.verify:
        verify()
        return
    if not (DATA_ROOT / 'checkpoints/qbh_v3_inference.pt').is_file():
        raise RuntimeError('Missing checkpoint. Clone/download the complete repository first.')
    if not PYTHON.is_file():
        print('Creating .venv ...', flush=True)
        venv.EnvBuilder(with_pip=True).create(VENV)
    print('Installing CPU PyTorch ...', flush=True)
    run([PYTHON,'-m','pip','install','--index-url','https://download.pytorch.org/whl/cpu','torch==2.8.0'])
    print('Installing audio dependencies ...', flush=True)
    run([PYTHON,'-m','pip','install','-r',ROOT/'requirements.txt'])
    run([PYTHON,'-m','pip','check'])
    for name in ('library','stems'):
        (DATA_ROOT/name).mkdir(parents=True,exist_ok=True)
    print('Verifying installation and model ...', flush=True)
    run([PYTHON,ROOT/'install_dependencies.py','--verify'])
    print('\nReady. Extract your library/ and stems/ folders, then run Start_Demo.bat.')


if __name__ == '__main__':
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8')
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError, OSError) as error:
        print(f'Installation failed: {error}', file=sys.stderr)
        raise SystemExit(1)
