"""通过 SSH/SFTP 部署当前工程；凭据优先读环境变量，缺失时读项目根 .env（已忽略提交）。"""
import os
import pathlib
import posixpath
import sys
import time
import paramiko

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
sys.stderr.reconfigure(encoding='utf-8', errors='replace')

ROOT = pathlib.Path(__file__).resolve().parents[1]

def load_env_file(path):
    values = {}
    if not path.exists():
        return values
    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values

ENV_FILE = load_env_file(ROOT / '.env')

def env_value(key, default=None):
    return os.environ.get(key) or ENV_FILE.get(key) or default

HOST = env_value('DEPLOY_HOST', '111.230.228.102')
USER = env_value('DEPLOY_USER', 'ubuntu')
PASSWORD = env_value('DEPLOY_PASSWORD')
REMOTE_DIR = env_value('DEPLOY_DIR', '/home/ubuntu/tongchuang-credit-system')
EXCLUDED = {'node_modules', 'dist', 'data', '.git', '.deploy', '__pycache__'}


def connect():
    if not PASSWORD:
        raise RuntimeError('请在环境变量或项目根 .env 中提供 DEPLOY_PASSWORD')
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, port=22, username=USER, password=PASSWORD, timeout=20)
    return client


def run(client, command, timeout=1200):
    print(f'REMOTE> {command}', flush=True)
    _, stdout, stderr = client.exec_command(command, timeout=timeout)
    out = stdout.read().decode('utf-8', errors='replace')
    err = stderr.read().decode('utf-8', errors='replace')
    status = stdout.channel.recv_exit_status()
    if out:
        print(out, flush=True)
    if err:
        print(err, file=sys.stderr, flush=True)
    if status:
        raise RuntimeError(f'远端命令退出码 {status}')
    return out


def generate_changelog():
    script = ROOT / 'scripts' / 'generate-changelog.mjs'
    if not script.exists():
        print('未找到 generate-changelog.mjs，跳过更新日志生成', flush=True)
        return
    import subprocess
    result = subprocess.run(['node', str(script)], cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace')
    print((result.stdout or '').strip(), flush=True)
    if result.returncode:
        print((result.stderr or '').strip(), file=sys.stderr, flush=True)
        raise RuntimeError('更新日志生成失败')


def mkdir(sftp, directory):
    parts = directory.strip('/').split('/')
    current = ''
    for part in parts:
        current += '/' + part
        try:
            sftp.stat(current)
        except FileNotFoundError:
            sftp.mkdir(current)


def upload(client):
    sftp = client.open_sftp()
    mkdir(sftp, REMOTE_DIR)
    count = 0
    for local in ROOT.rglob('*'):
        relative = local.relative_to(ROOT)
        if any(part in EXCLUDED or part.endswith('.log') for part in relative.parts):
            continue
        is_public_image = 'public' in relative.parts and ('icons' in relative.parts or 'avatars' in relative.parts) and local.suffix.lower() in {'.png', '.ico', '.jpg', '.jpeg', '.webp'}
        if local.is_dir() or (local.suffix.lower() in {'.png', '.ico', '.jpg', '.jpeg', '.webp', '.log'} and not is_public_image):
            continue
        remote = posixpath.join(REMOTE_DIR, relative.as_posix())
        mkdir(sftp, posixpath.dirname(remote))
        sftp.put(str(local), remote)
        count += 1
    sftp.close()
    print(f'已上传 {count} 个工程文件到 {REMOTE_DIR}', flush=True)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'inspect'
    client = connect()
    try:
        if mode == 'inspect':
            run(client, 'echo HOST=$(hostname); echo USER=$(whoami); uname -a; command -v docker || true; docker --version 2>/dev/null || true; docker compose version 2>/dev/null || true; docker info 2>/dev/null | grep -E "Server Version|Storage Driver" || true; ss -ltn | grep -E ":80 |:3000 |:3005" || true; df -h /; free -h')
        elif mode == 'deploy':
            generate_changelog()
            upload(client)
            run(client, 'docker info >/dev/null 2>&1 || sudo -n docker info >/dev/null')
            unit = f'tongchuang-deploy-{int(time.time())}'
            run(client, f"sudo -n systemd-run --unit={unit} --collect --working-directory={REMOTE_DIR} sh -c 'rm -f deploy.log deploy.exit; docker compose up -d --build --remove-orphans > deploy.log 2>&1; echo $? > deploy.exit'")
            print(f'远端构建任务：{unit}', flush=True)
        elif mode == 'status':
            run(client, f"cd {REMOTE_DIR}; if test -f deploy.exit; then echo BUILD_EXIT=$(cat deploy.exit); else echo BUILD_IN_PROGRESS; fi; tail -n 35 deploy.log 2>/dev/null || true; echo BUILD_PROCESSES; pgrep -af 'docker compose|apk|buildkit' || true; sudo -n docker compose ps; curl -fsS --resolve quna.online:3000:127.0.0.1 https://quna.online:3000/api/health 2>/dev/null || true")
        elif mode == 'health':
            run(client, f'cd {REMOTE_DIR} && sudo -n docker compose ps && curl -fsS --resolve quna.online:3000:127.0.0.1 https://quna.online:3000/api/health')
        elif mode == 'exec':
            run(client, ' '.join(sys.argv[2:]))
        else:
            raise RuntimeError('mode 仅支持 inspect、deploy、status、health 或 exec')
    finally:
        client.close()


if __name__ == '__main__':
    main()
