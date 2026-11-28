#!/usr/bin/env python3
"""Prepare verified inputs. This is the only step that fetches over HTTPS."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
INPUTS = json.loads((LAB / 'inputs.json').read_text())
WORK = LAB / '.work'


def fetch(url, integrity, cache):
    def verified(payload):
        algorithm, expected = integrity.split('-', 1)
        digest = hashlib.new(algorithm, payload)
        actual = digest.hexdigest() if algorithm == 'sha256' else base64.b64encode(digest.digest()).decode()
        if actual != expected:
            raise ValueError(f'Integrity mismatch for {url}')

    if not cache.exists():
        with urllib.request.urlopen(url, timeout=90) as response:
            payload = response.read()
        verified(payload)
        cache.write_bytes(payload)
    payload = cache.read_bytes()
    verified(payload)
    return payload


def unpack(data, directory, strip=0):
    directory.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:*') as archive:
        for member in archive:
            parts = Path(member.name).parts[strip:]
            if not member.isfile() or not parts:
                continue
            if Path(member.name).is_absolute() or '..' in parts:
                raise ValueError(f'Invalid archive path {member.name}')
            target = directory.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.extractfile(member).read())
            target.chmod(0o755 if member.mode & 0o111 else 0o644)


def git(*args):
    return subprocess.check_output(['git', '-C', ROOT, *args])


def ssl(*args):
    subprocess.run(['openssl', *args], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def certificates(directory):
    directory.mkdir()
    ca, ca_key = directory / 'ca.pem', directory / 'ca.key'
    key, cert = directory / 'server.key', directory / 'server.pem'
    csr = directory / 'server.csr'
    ext = directory / 'extensions.cnf'
    ext.write_text('subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\n')
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-noenc', '-sha256', '-days', '30',
        '-subj', '/CN=KickLeaf fixture CA', '-keyout', ca_key, '-out', ca)
    ssl('req', '-new', '-newkey', 'rsa:2048', '-noenc', '-sha256',
        '-subj', '/CN=KickLeaf loopback', '-keyout', key, '-out', csr)
    ssl('x509', '-req', '-in', csr, '-CA', ca, '-CAkey', ca_key, '-set_serial', '1',
        '-days', '30', '-sha256', '-extfile', ext, '-out', cert)
    for path in (ca_key, csr, ext):
        path.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=('docker', 'namespace'), required=True)
    parser.add_argument('--asset', action='store_true', help='also fetch and verify the official IPK')
    args = parser.parse_args()
    for key, treeish in (('tagObject', INPUTS['tag']), ('commit', INPUTS['tag'] + '^{commit}'),
                         ('tree', INPUTS['tag'] + '^{tree}')):
        if git('rev-parse', treeish).decode().strip() != INPUTS[key]:
            raise ValueError(f'Baseline mismatch for {key}')
    cache = WORK / 'downloads'
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=WORK) as temporary:
        staging = Path(temporary)
        source = staging / 'source'
        unpack(git('archive', INPUTS['commit']), source)
        ws = json.loads((source / 'service/package-lock.json').read_text())['packages']['node_modules/ws']
        unpack(fetch(ws['resolved'], ws['integrity'], cache / f'ws-{ws["version"]}.tgz'),
               source / 'service/node_modules/ws', strip=1)
        for name, entry in INPUTS['analysis'].items():
            unpack(fetch(entry['url'], entry['integrity'], cache / f'{name}.tgz'),
                   staging / 'analysis' / name, strip=1)
        for version, entry in INPUTS['runtimes'].items():
            if args.mode == 'docker':
                subprocess.run(['docker', 'pull', '--platform', 'linux/amd64', entry['image']], check=True)
            else:
                name = f'node-v{version}-linux-x64.tar.xz'
                archive = fetch(f'https://nodejs.org/dist/v{version}/{name}', 'sha256-' + entry['sha256'],
                                cache / name)
                binary = staging / 'node' / version
                binary.mkdir(parents=True)
                with tarfile.open(fileobj=io.BytesIO(archive), mode='r:xz') as tar:
                    (binary / 'node').write_bytes(tar.extractfile(f'node-v{version}-linux-x64/bin/node').read())
                (binary / 'node').chmod(0o755)
        certificates(staging / 'pki')
        if args.asset:
            asset = INPUTS['asset']
            fetch(asset['url'], 'sha256-' + asset['sha256'], cache / asset['name'])
        for directory in staging.iterdir():
            target = WORK / directory.name
            if target.exists():
                shutil.rmtree(target)
            directory.rename(target)


if __name__ == '__main__':
    main()
