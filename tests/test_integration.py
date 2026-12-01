"""Exercise real upstream Relay with isolated ports, keys and SQLite data."""
import base64
import datetime
import hashlib
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
project = 'orca-auth-contract-test-' + secrets.token_hex(6)
with tempfile.TemporaryDirectory(prefix='orca-auth-contract-') as directory:
    root = Path(directory)
    for name in ('compose.yaml', '.env.example', 'scripts/init.py', 'tests/integration.test.mjs'):
        shutil.copy2(ROOT / name, root / Path(name).name)
    subprocess.run(['python3', 'init.py'], cwd=root, check=True)
    public = secrets.token_bytes(32)
    host = base64.urlsafe_b64encode(hashlib.sha256(public).digest()).decode()[:16]
    deadline = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=10)).isoformat()
    env = root / '.env'
    env.write_text(env.read_text().replace('AUTH_ALLOWED_RELAY_HOSTS=\n', f'AUTH_ALLOWED_RELAY_HOSTS={host}\n').replace('AUTH_ENROLLMENT_UNTIL=\n', f'AUTH_ENROLLMENT_UNTIL={deadline}\n').replace('AUTH_PORT=18970', 'AUTH_PORT=0').replace('RELAY_PORT=18971', 'RELAY_PORT=0') + f'COMPOSE_PROJECT_NAME={project}\nRELAY_DATA_VOLUME={project}-data\n')
    # A caller's deployment variables must never override this disposable config.
    process_env = {k:v for k,v in os.environ.items() if not k.startswith(('AUTH_', 'RELAY_', 'ASSIGNMENT_', 'COMPOSE_'))}
    process_env.setdefault('IMAGE_PREFIX', 'orca-relay-next')
    process_env.setdefault('IMAGE_TAG', 'local')
    cmd = ['docker', 'compose', '-p', project, '--env-file', str(env)]
    try:
        subprocess.run(cmd + ['up', '-d', '--wait', '--wait-timeout', '60'], cwd=root, env=process_env, check=True)
        for service, port, variable in [('auth', '8081', 'AUTH_PORT'), ('guard', '8080', 'RELAY_PORT')]:
            address = subprocess.check_output(cmd + ['port', service, port], cwd=root, env=process_env, text=True).strip()
            process_env[variable] = address.rsplit(':', 1)[1]
        process_env['TEST_HOST_PUBLIC_KEY'] = base64.b64encode(public).decode()
        subprocess.run(['node', '--env-file=.env', '--test', 'integration.test.mjs'], cwd=root, env=process_env, check=True)
    finally:
        cleanup_env = {k:v for k,v in process_env.items() if k not in ('AUTH_PORT','RELAY_PORT')}
        subprocess.run(cmd + ['down', '--volumes', '--timeout', '5'], cwd=root, env=cleanup_env, check=True)
