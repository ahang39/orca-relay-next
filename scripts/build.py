"""Build one matched set of Auth, Guard and official Relay images."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--lock', type=Path, default=ROOT / 'relay/upstream.json')
parser.add_argument('--prefix', default='orca-relay-next')
parser.add_argument('--tag', default='local')
parser.add_argument('--platforms')
parser.add_argument('--push', action='store_true')
parser.add_argument('--source', default='https://github.com/ahang39/orca-relay-next')
parser.add_argument('--revision', default='local')
args = parser.parse_args()
lock = json.loads(args.lock.read_text())


def build(component, context, dockerfile):
    cmd = ['docker', 'buildx', 'build', '--push' if args.push else '--load', '-t', f'{args.prefix}/{component}:{args.tag}', '-f', str(dockerfile), '--label', 'org.opencontainers.image.source=' + args.source, '--label', 'org.opencontainers.image.revision=' + args.revision, '--label', 'org.opencontainers.image.version=' + args.tag, '--label', 'org.opencontainers.image.licenses=MIT', '--label', 'io.orca.upstream.version=' + lock['tag'], '--label', 'io.orca.upstream.revision=' + lock['commit']]
    if args.platforms:
        cmd += ['--platform', args.platforms]
    subprocess.run(cmd + [str(context)], check=True)


with tempfile.TemporaryDirectory(prefix='orca-relay-source-') as temp:
    upstream = Path(temp)
    subprocess.run([sys.executable, str(ROOT / 'relay/fetch.py'), '--lock', str(args.lock), '--output', temp], check=True)
    build('relay', upstream, upstream / 'apps/relay/Dockerfile')
    build('auth', ROOT, ROOT / 'auth/Dockerfile')
    build('guard', ROOT, ROOT / 'guard/Dockerfile')
