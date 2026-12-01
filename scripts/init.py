"""Create a private local configuration. Never overwrite an existing .env."""
import os
import base64
import hashlib
import json
import sys
from pathlib import Path
import secrets
import subprocess

if len(sys.argv) == 3 and sys.argv[1] == 'host-id':
    # Read only the public field; never display or transfer the desktop secret key.
    with open(sys.argv[2], 'rb') as f:
        raw = f.read(8193)
    if len(raw) > 8192:
        raise SystemExit('Unexpected keypair file size')
    public_key = base64.b64decode(json.loads(raw)['publicKeyB64'], validate=True)
    if len(public_key) != 32:
        raise SystemExit('Expected a 32-byte Orca public key')
    print(base64.urlsafe_b64encode(hashlib.sha256(public_key).digest()).decode()[:16])
    raise SystemExit(0)
if len(sys.argv) != 1:
    raise SystemExit('Usage: python3 scripts/init.py [host-id /path/to/orca-e2ee-keypair.json]')

root = Path.cwd()
template = Path(__file__).resolve().parent.parent / '.env.example'
if not template.exists():
    template = root / '.env.example'
key = subprocess.check_output(['openssl', 'genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256'], text=True).strip().replace('\n', r'\n')
values = {'AUTH_PASSWORD': secrets.token_urlsafe(32), 'AUTH_SIGNING_KEY': "'" + key + "'", 'ASSIGNMENT_SIGNING_KEY': secrets.token_urlsafe(48)}
lines = template.read_text().splitlines()
fd = os.open(root / '.env', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'w') as f:
    f.write('\n'.join(line.split('=', 1)[0] + '=' + values[line.split('=', 1)[0]] if line.split('=', 1)[0] in values else line for line in lines) + '\n')
print('Created .env (0600). Set both HTTPS origins and approved host IDs before starting.')
