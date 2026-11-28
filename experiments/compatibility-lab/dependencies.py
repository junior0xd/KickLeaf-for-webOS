#!/usr/bin/env python3
"""Inventory dependencies from pinned manifests and optional local Python metadata."""
import argparse
from importlib.metadata import distributions
import json
from pathlib import Path

from prepare import WORK


def manifest(path):
    return json.loads((WORK / 'source' / path).read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site-packages', type=Path, help='optional local backend environment to inventory')
    args = parser.parse_args()
    dev = manifest('package-lock.json')['packages']
    installed = manifest('service/package-lock.json')['packages']
    ws = installed['node_modules/ws']
    source = WORK / 'source'
    output = {
        'evidence': 1,
        'frontend_external_packages': [],
        'front_end_bundled': ['webOSTV.js', 'Phosphor SVG', 'local badge SVG'],
        'service': {
            'direct': installed['']['dependencies'],
            'required_npm_transitive': [],
            'optional_peers': ws['peerDependencies'],
            'provided_by_platform': ['webos-service'],
            'engines': {'service': installed['']['engines'], 'ws': ws['engines']},
            'ws_integrity': ws['integrity']
        },
        'dev_npm': {
            'direct': dev['']['devDependencies'],
            'lock_entries': {name: {'version': entry.get('version'), 'engines': entry.get('engines'),
                                    'optional': entry.get('optional', False),
                                    'requires': entry.get('dependencies', {})}
                             for name, entry in dev.items() if name}
        },
        'optional_backend': {
            'requirements': (source / 'backend/requirements.txt').read_text().splitlines(),
            'dev_requirements': (source / 'backend/requirements-dev.txt').read_text().splitlines(),
            'lockfile': None
        }
    }
    if args.site_packages:
        output['optional_backend']['local_metadata'] = {
            d.metadata['Name']: {'version': d.version, 'requires_python': d.metadata.get('Requires-Python'),
                                 'requires_dist': d.requires or []}
            for d in sorted(distributions(path=[str(args.site_packages)]),
                            key=lambda entry: entry.metadata['Name'].lower())
        }
    print(json.dumps(output, indent=2))


if __name__ == '__main__':
    main()
