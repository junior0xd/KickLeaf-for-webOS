#!/usr/bin/env python3
"""Compare the released IPK and optional local build against the pinned Git tree."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile

from prepare import INPUTS, ROOT, WORK, git


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def run(*args):
    return subprocess.check_output(args)


def inspect_asset(package, source):
    output = run(sys.executable, source / 'scripts/verify-package.py', package, '--hashes')
    files = json.loads(output)
    archives = {}
    for name in ('control.tar.gz', 'data.tar.gz'):
        data = run('ar', 'p', package, name)
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            archives[name] = [
                {'path': item.name, 'mode': item.mode, 'mtime': item.mtime,
                 'uid': item.uid, 'gid': item.gid}
                for item in archive.getmembers()
            ]
            if name == 'control.tar.gz':
                control = next(item for item in archive.getmembers() if item.isfile())
                control_sha = sha256(archive.extractfile(control).read())
    return {
        'sha256': sha256(package.read_bytes()), 'size': package.stat().st_size,
        'verified_files': len(files), 'files_sha256': files, 'control_sha256': control_sha
    }, archives


def main():
    source = WORK / 'source'
    tag = INPUTS['tag']
    raw_archive = git('archive', INPUTS['commit'])
    if sha256(raw_archive) != INPUTS['archiveSha256']:
        raise ValueError('git archive differs from the recorded baseline')
    paths = ['app', 'service', 'backend', 'packaging.json', 'package.json', 'package-lock.json']
    diff = git('diff', '--name-only', tag, '--', *paths).decode().splitlines()
    git('fsck', '--full', '--no-reflogs', '--no-dangling')
    asset = INPUTS['asset']
    released, released_archives = inspect_asset(WORK / 'downloads' / asset['name'], source)
    if released['sha256'] != asset['sha256']:
        raise ValueError('Release asset integrity mismatch')
    report = {
        'evidence': 1, 'tag': tag, 'tag_object': git('rev-parse', tag).decode().strip(),
        'commit': git('rev-parse', tag + '^{commit}').decode().strip(),
        'tree': git('rev-parse', tag + '^{tree}').decode().strip(),
        'archive_sha256': sha256(raw_archive), 'git_fsck_ok': True, 'runtime_diff': diff,
        'released': released
    }
    local = ROOT / 'dist/releases' / asset['name']
    if local.is_file():
        local_report, local_archives = inspect_asset(local, source)
        report['local'] = {key: value for key, value in local_report.items() if key != 'files_sha256'}
        report['identical_payload'] = local_report['files_sha256'] == released['files_sha256']
        report['identical_control'] = local_report['control_sha256'] == released['control_sha256']
        for name, remote in released_archives.items():
            local_entries = local_archives[name]
            report['local'][name] = {
                'same_entry_order': [item['path'] for item in remote] == [item['path'] for item in local_entries],
                'metadata_difference': sorted({key for l, r in zip(sorted(local_entries, key=lambda item: item['path']),
                                                                  sorted(remote, key=lambda item: item['path']))
                                               for key in l if l[key] != r[key]})
            }
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
