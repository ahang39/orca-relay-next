"""Package the canonical Docker setup with a matching published image tag."""
import argparse
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('output', type=Path)
parser.add_argument('--prefix', default='ghcr.io/ahang39/orca-relay-next')
parser.add_argument('--tag', default='latest')
args = parser.parse_args()
if not re.fullmatch(r'[a-z0-9][a-z0-9./_-]*', args.prefix) or not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}', args.tag):
    parser.error('Invalid image prefix or tag')

source = ROOT / 'docker'
folder = 'orca-relay-next-docker/'
template = (source / '.env.example').read_text()
for key, value in [('IMAGE_PREFIX', args.prefix), ('IMAGE_TAG', args.tag)]:
    template, count = re.subn(rf'^{key}=.*$', f'{key}={value}', template, flags=re.M)
    if count != 1:
        raise ValueError(f'Expected exactly one {key} in template')
# Explicit allowlist: never archive a local .env, database or private key.
with ZipFile(args.output, 'w', compression=ZIP_DEFLATED) as bundle:
    for name in ('compose.yaml', 'init.py'):
        bundle.write(source / name, folder + name)
    bundle.writestr(folder + '.env.example', template)
    bundle.write(ROOT / 'LICENSE', folder + 'LICENSE')
print(f'Created {args.output} for {args.prefix}:<component> tag {args.tag}')
