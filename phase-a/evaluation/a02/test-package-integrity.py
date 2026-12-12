#!/usr/bin/env python3
"""Offline negative test for package-review integrity; uses copied disposable bytes only."""
import argparse
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--root', type=Path, required=True)
args = parser.parse_args()
review = json.loads((HERE / 'PRIMITIVE-PACKAGE-REVIEW.json').read_text())
with tempfile.TemporaryDirectory(prefix='bark-a02-integrity-') as directory:
    copied = Path(directory)
    for package in review['packages']:
        shutil.copytree(args.root / package['name'] / 'package', copied / package['name'] / 'package')
    command = ['python3', str(HERE / 'prepare-chart-package.py'), '--root', str(copied), '--verify']
    valid = subprocess.run(command, capture_output=True, text=True)
    assert valid.returncode == 0, valid.stderr
    bundle = copied / 'lightweight-charts/package/dist/lightweight-charts.standalone.production.js'
    bundle.write_bytes(bundle.read_bytes() + b'\n/* synthetic integrity mutation */\n')
    mutated = subprocess.run(command, capture_output=True, text=True)
    assert mutated.returncode != 0 and 'AssertionError' in mutated.stderr
print('Offline integrity negative check passed: valid package accepted; one changed bundle rejected; copies removed')
