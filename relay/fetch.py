"""Resolve official Stable releases; download verified upstream Relay build inputs."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import random
import re
import time
import urllib.error
import urllib.request

API = 'https://api.github.com/repos/stablyai/orca/'
RAW = 'https://raw.githubusercontent.com/stablyai/orca/'


def download(url):
    headers = {'User-Agent': 'orca-relay-next'}
    if url.startswith(API) and os.environ.get('GITHUB_TOKEN'):
        headers['Authorization'] = 'Bearer ' + os.environ['GITHUB_TOKEN']
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == 3:
                raise
        # Jitter avoids retrying concurrent upstream blob requests in lockstep.
        time.sleep(2 ** attempt + random.random())


def api(path):
    return json.loads(download(API + path))


def check(lock):
    if not re.fullmatch(r'v\d+\.\d+\.\d+', lock['tag']) or not re.fullmatch(r'[0-9a-f]{40}', lock['commit']):
        raise ValueError('Expected stable release tag and full commit SHA')
    return lock


def latest():
    release = api('releases/latest')
    if release['draft'] or release['prerelease']:
        raise ValueError('Refusing draft or pre-release')
    return check({'tag': release['tag_name'], 'commit': api('commits/' + release['tag_name'])['sha'], 'published_at': release['published_at']})


def fetch(lock, dest):
    ref = check(lock)['commit']
    root = api('git/trees/' + ref)['tree']
    cloud = next(row['sha'] for row in root if row['path'] == 'cloud')
    tree = api('git/trees/' + cloud + '?recursive=1')
    if tree.get('truncated'):
        raise RuntimeError('Incomplete upstream cloud tree')
    exact = {'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', '.dockerignore'}
    prefixes = ('patches/', 'apps/relay/', 'packages/relay-contract/', 'packages/postgres-schema/')
    rows = [(x, 'cloud/' + x['path']) for x in tree['tree'] if x['type'] == 'blob' and (x['path'] in exact or x['path'].startswith(prefixes))]
    license_row = next(x for x in root if x['path'] == 'LICENSE')
    rows.append((dict(license_row, path='UPSTREAM-LICENSE'), 'LICENSE'))

    def write(item):
        row, source = item
        data = download(RAW + ref + '/' + source)
        if hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest() != row['sha']:
            raise ValueError('Upstream Git blob mismatch: ' + source)
        out = dest / row['path']
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(write, rows))
    # Use the official runtime unchanged; add only its license in a distribution stage.
    dockerfile = dest / 'apps/relay/Dockerfile'
    recipe = dockerfile.read_text()
    if not re.search(r'(?mi)^FROM .* AS runtime\s*$', recipe):
        raise RuntimeError('Upstream runtime stage changed; review build contract')
    dockerfile.write_text(recipe.rstrip() + '\n\nFROM runtime AS distribution\nCOPY UPSTREAM-LICENSE /LICENSE.orca\n')
    print(f"Verified {len(rows)} files from {lock['tag']} ({ref})", flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--latest', action='store_true')
    parser.add_argument('--lock', type=Path, default=Path(__file__).with_name('upstream.json'))
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.latest:
        args.lock.write_text(json.dumps(latest(), separators=(',', ':')) + '\n')
        print(args.lock.read_text().strip())
    if args.output:
        fetch(json.loads(args.lock.read_text()), args.output)
    elif not args.latest:
        parser.error('Specify --latest or --output')
