#!/usr/bin/env python3
"""Shipyard deploy: start | restart | stop | status | logs.

Builds the new version in its own release folder while the current one keeps running, smoke-tests it
on a spare port, then switches the `current` link and restarts the service. If anything fails after
the switch, the previous release is restored. A failed deploy sends an email and writes a result file
that Shipyard reads back (the service restarts during a deploy, so it cannot track the run itself).
"""
import argparse
import fcntl
import hashlib
import json
import os
import pwd
import shutil
import signal
import smtplib
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.request
from email.message import EmailMessage
from pathlib import Path

ROOT = Path(os.environ.get('SHIPYARD_ROOT') or Path(__file__).resolve().parent.parent)
PORT = int(os.environ.get('SHIPYARD_PORT', '5010'))
TEST_PORT = int(os.environ.get('SHIPYARD_TEST_PORT', '5011'))
UNIT = 'shipyard.service'
UNIT_FILE = Path('/etc/systemd/system') / UNIT
KEEP_RELEASES = 3
LOG_LINES = 40


class DeployError(RuntimeError):
    pass


def say(message):
    print(f'==> {message}', flush=True)


def owner_name():
    return pwd.getpwuid(ROOT.stat().st_uid).pw_name


def as_owner(*command):
    return ['runuser', '-u', owner_name(), '--', *command]


def run(command, **kwargs):
    subprocess.run(command, check=True, **kwargs)


def read_env(path):
    values = {}
    if path.is_file():
        for line in path.read_text().splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                key, value = line.split('=', 1)
                values[key.strip()] = value.strip().strip('"\'')
    return values


def tail(path, lines=LOG_LINES):
    try:
        return '\n'.join(Path(path).read_text(errors='replace').rstrip().split('\n')[-lines:])
    except OSError:
        return '(log unavailable)'


def send_failure_mail(reason, log_path, env=None):
    env = env if env is not None else read_env(ROOT / '.env')
    host, user, to = env.get('SHIPYARD_SMTP_HOST'), env.get('SHIPYARD_SMTP_USER'), env.get('SHIPYARD_NOTIFY_EMAIL')
    if not (host and user and to):
        return False
    message = EmailMessage()
    message['From'] = env.get('SHIPYARD_MAIL_FROM') or user
    message['To'] = to
    message['Subject'] = 'Shipyard: deploy failed for Shipyard'
    link = env.get('AUTH_URL', '')
    message.set_content(
        f'Deploying Shipyard failed: {reason}\n\nLast log lines:\n{tail(log_path) if log_path else "(no log)"}'
        + (f'\n\nOpen Shipyard: {link}' if link else ''))
    port = int(env.get('SHIPYARD_SMTP_PORT') or 465)
    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, context=ssl.create_default_context(), timeout=30) as smtp:
                smtp.login(user, env.get('SHIPYARD_SMTP_PASS', ''))
                smtp.send_message(message)
        else:
            with smtplib.SMTP(host, port, timeout=30) as smtp:
                smtp.starttls(context=ssl.create_default_context())
                smtp.login(user, env.get('SHIPYARD_SMTP_PASS', ''))
                smtp.send_message(message)
        return True
    except (OSError, smtplib.SMTPException) as error:
        print(f'Could not send the failure email: {error}', file=sys.stderr)
        return False


def write_result(path, ok, exit_code):
    if not path:
        return
    Path(path).write_text(json.dumps({'status': 'success' if ok else 'failed', 'exitCode': exit_code}))


def http_ok(url, timeout=5):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            return response.status == 200
    except OSError:
        return False


def wait_http(url, attempts, delay=2, alive=lambda: True):
    for _ in range(attempts):
        if http_ok(url):
            return True
        if not alive():
            return False
        time.sleep(delay)
    return False


def port_free(port):
    import socket
    with socket.socket() as sock:
        # Ignore TIME_WAIT leftovers; a live listener still fails.
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(('127.0.0.1', port))
        except OSError:
            return False
    return True


def node_bin():
    output = subprocess.check_output(as_owner('bash', '-lc', 'command -v node'), text=True).strip().splitlines()
    if not output:
        raise DeployError(f'Node is not installed for {owner_name()}')
    return output[-1]


def current_target():
    link = ROOT / 'current'
    if link.is_symlink():
        return (ROOT / os.readlink(link)).resolve()
    # First run: the checkout itself is what is running today.
    link.symlink_to('.')
    return ROOT.resolve()


def point_current_at(target):
    link = ROOT / 'current'
    temporary = ROOT / '.current.new'
    if temporary.is_symlink() or temporary.exists():
        temporary.unlink()
    temporary.symlink_to(os.path.relpath(target, ROOT))
    os.replace(temporary, link)


def write_unit(node):
    node_dir = str(Path(node).parent)
    UNIT_FILE.write_text(
        '[Unit]\nDescription=Shipyard\nAfter=network.target\n\n'
        f'[Service]\nUser={owner_name()}\nWorkingDirectory={ROOT / "current"}\n'
        f'Environment=PATH={node_dir}:/usr/local/bin:/usr/bin:/bin\n'
        f'ExecStart={node} node_modules/next/dist/bin/next start -p {PORT} -H 127.0.0.1\n'
        # Open log streams keep Next from exiting on SIGTERM; do not wait the default 90 seconds.
        'TimeoutStopSec=10\n'
        'Restart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n')
    run(['systemctl', 'daemon-reload'])


def dependency_key(release, node):
    lock = hashlib.sha256((release / 'package-lock.json').read_bytes()).hexdigest()
    return f'{lock} {subprocess.check_output([node, "--version"], text=True).strip()}'


def build_release(release, node, commit, previous=None):
    release.mkdir(parents=True)
    shutil.chown(release, owner_name(), owner_name())
    archive = subprocess.Popen(as_owner('git', '-C', str(ROOT), 'archive', 'origin/main'), stdout=subprocess.PIPE)
    run(as_owner('tar', '-x', '-C', str(release)), stdin=archive.stdout)
    if archive.wait() != 0:
        raise DeployError('git archive failed')
    for name in ('.env', 'apps.yaml', 'data'):
        (release / name).symlink_to(ROOT / name)
    env = ['env', f'PATH={Path(node).parent}:{os.environ.get("PATH", "")}', f'GIT_COMMIT={commit}',
           f'BUILT_AT={time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}']
    key = dependency_key(release, node)
    marker = Path('node_modules') / '.shipyard-deps-key'
    # An unchanged lockfile and Node version make the old install valid; hard links keep the copy cheap.
    if previous and (previous / marker).is_file() and (previous / marker).read_text() == key:
        say('Reusing installed dependencies')
        run(as_owner('cp', '-al', str(previous / 'node_modules'), str(release / 'node_modules')))
    else:
        run(as_owner(*env, 'npm', 'ci'), cwd=release)
        (release / marker).write_text(key)
        shutil.chown(release / marker, owner_name(), owner_name())
    if previous and (previous / '.next' / 'cache').is_dir():
        run(as_owner('mkdir', '-p', str(release / '.next')))
        run(as_owner('cp', '-a', str(previous / '.next' / 'cache'), str(release / '.next' / 'cache')))
    run(as_owner(*env, 'npm', 'run', 'build'), cwd=release)


def smoke_test(release, node):
    if not port_free(TEST_PORT):
        raise DeployError(f'Test port {TEST_PORT} is busy; refusing to use another port')
    data = Path(tempfile.mkdtemp(prefix='shipyard-smoke-'))
    shutil.chown(data, owner_name(), owner_name())
    process = subprocess.Popen(
        as_owner('env', f'SHIPYARD_DATA_DIR={data}', node, 'node_modules/next/dist/bin/next', 'start',
                 '-p', str(TEST_PORT), '-H', '127.0.0.1'),
        cwd=release, start_new_session=True)
    try:
        if not wait_http(f'http://127.0.0.1:{TEST_PORT}/login', 60, alive=lambda: process.poll() is None):
            raise DeployError('The new version did not start on the test port')
    finally:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
        shutil.rmtree(data, ignore_errors=True)


def switch_to(release):
    point_current_at(release)
    run(['systemctl', 'restart', UNIT])
    if not wait_http(f'http://127.0.0.1:{PORT}/login', 45):
        raise DeployError('The new version did not answer after the switch')


def rollback(previous):
    say(f'Rolling back to {previous.name}')
    point_current_at(previous)
    subprocess.run(['systemctl', 'restart', UNIT], check=False)
    if wait_http(f'http://127.0.0.1:{PORT}/login', 45):
        say('Previous version restored')
    else:
        print('Rollback did not bring the previous version back; check: journalctl -u shipyard', file=sys.stderr)


def prune(current):
    releases = sorted((p for p in (ROOT / 'releases').glob('*') if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in releases[KEEP_RELEASES:]:
        if old.resolve() != current.resolve():
            shutil.rmtree(old, ignore_errors=True)


def deploy():
    owner = owner_name()
    for name in ('.env', 'apps.yaml'):
        if not (ROOT / name).is_file():
            raise DeployError(f'Create {ROOT / name} first')
    if not (ROOT / 'data').exists():
        (ROOT / 'data').mkdir()
        shutil.chown(ROOT / 'data', owner, owner)
    node = node_bin()
    say('Fetching the latest code')
    env = {**os.environ, 'GIT_TERMINAL_PROMPT': '0'}
    run(as_owner('git', '-C', str(ROOT), 'fetch', '--prune', 'origin'), env=env)
    commit = subprocess.check_output(as_owner('git', '-C', str(ROOT), 'rev-parse', '--short', 'origin/main'), text=True).strip()
    previous = current_target()
    release = ROOT / 'releases' / f'{commit}-{time.strftime("%Y%m%d%H%M%S")}'
    switched = False
    try:
        say(f'Building {commit} in {release.name}')
        build_release(release, node, commit, previous)
        say('Smoke-testing the new version')
        smoke_test(release, node)
        say('Switching')
        write_unit(node)
        switched = True
        switch_to(release)
    except BaseException:
        if switched:
            rollback(previous)
        shutil.rmtree(release, ignore_errors=True)
        raise
    prune(release)
    subprocess.run(as_owner('git', '-C', str(ROOT), 'checkout', '--force', '-B', 'main', 'origin/main'), check=False)
    say(f'Shipyard {commit} is running on 127.0.0.1:{PORT}')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', nargs='?', default='start', choices=['start', 'restart', 'stop', 'status', 'logs'])
    parser.add_argument('--result', help='file Shipyard reads the outcome from')
    parser.add_argument('--log', help='log file to include in the failure email')
    args = parser.parse_args(argv)

    if os.geteuid() != 0:
        os.execvp('sudo', ['sudo', '--', sys.executable, str(Path(__file__).resolve()), *(argv if argv is not None else sys.argv[1:])])
    if args.action == 'status':
        os.execvp('systemctl', ['systemctl', 'status', UNIT, '--no-pager'])
    if args.action == 'logs':
        os.execvp('journalctl', ['journalctl', '-u', UNIT, '-n', '100', '--no-pager'])
    if args.action == 'stop':
        os.execvp('systemctl', ['systemctl', 'stop', UNIT])

    lock = open('/run/lock/shipyard-deploy.lock', 'w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print('Shipyard deployment is already running.', file=sys.stderr)
        write_result(args.result, False, 1)
        return 1
    try:
        deploy()
    except BaseException as error:
        reason = str(error) or error.__class__.__name__
        print(f'Shipyard deploy failed: {reason}', file=sys.stderr)
        write_result(args.result, False, 1)
        send_failure_mail(reason, args.log)
        return 1
    write_result(args.result, True, 0)
    return 0


if __name__ == '__main__':
    sys.exit(main())
