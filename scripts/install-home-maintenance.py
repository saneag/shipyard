#!/usr/bin/env python3
"""Prepare/apply the maintenance gates on the existing Ubuntu home-server deployment.

Run as root with --home /home/alex. Preparation writes only a private plan and
managed config files. --apply validates every Compose/Nginx config before cutover.
Requires python3-yaml and Docker Compose with !reset support. No builds/migrations.
"""
import argparse
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.request

import yaml


PROJECTS = {
    'belot': ('belot-edge-1', 'belot/.env', [5008]),
    'intercon': ('commercial-review-edge-1', 'commercial-review/commercial-review-be/.env', [5006, 5007]),
    'dream-car': ('dream-car-edge-1', 'dream-car/dream-car-v2-back-end/.env', [5004, 5005]),
    'friendo': ('friendo-frontend-1', 'friendo/friendo-be/.env', [5000, 5001]),
    'cv': ('personal-cv-edge-1', 'personal-cv/.env.production', [5009]),
    'toggle-ctrl': ('toggle-ctrl-edge-1', 'toggle-ctrl/.env', [5002, 5003]),
}


def run(args, **kwargs):
    result = subprocess.run([str(arg) for arg in args], text=True, capture_output=True, **kwargs)
    if result.returncode:
        # Never print Compose's expanded model, which contains private environment.
        raise RuntimeError(f'{args[0]} {args[1]} failed: {result.stderr[-1800:]}')
    return result.stdout


def inspect(name):
    return json.loads(run(['docker', 'inspect', name]))[0]


def write(file, content, uid, gid, mode=0o644):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(content)
    file.chmod(mode)
    os.chown(file, uid, gid)


def compose(project, overlay=True):
    command = ['docker', 'compose', '-p', project['project'], '--env-file', project['env']]
    for file in project['files'] + ([project['overlay']] if overlay else []):
        command += ['-f', file]
    return command


def response(port, uri='/', client=None, method='GET', accept='text/html'):
    headers = {'Accept': accept}
    if client:
        headers['CF-Connecting-IP'] = client
    # Keep redirects observable rather than following app login redirects.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None
    request = urllib.request.Request(f'http://127.0.0.1:{port}{uri}', method=method, headers=headers)
    try:
        res = urllib.request.build_opener(NoRedirect).open(request, timeout=10)
    except urllib.error.HTTPError as error:
        res = error
    return res.status, res.headers, res.read().decode(errors='replace')


def wait_open(port):
    for _ in range(50):
        try:
            code, _, _ = response(port, '/api/version')
            if code < 500:
                return
        except OSError:
            pass
        time.sleep(0.3)
    raise RuntimeError(f'Origin {port} did not become ready')


def prepare(home, source):
    uid = home.stat().st_uid
    gid = pwd.getpwuid(uid).pw_gid
    state = home / '.local/state/shipyard-maintenance'
    if (state / 'plan.json').exists():
        raise RuntimeError('A plan already exists; use --apply or --verify instead of overwriting backups')
    state.mkdir(parents=True, exist_ok=True)
    os.chown(state, uid, gid)
    backup = state / 'backup'
    backup.mkdir(mode=0o700)
    flags = state / 'flags'
    flags.mkdir(mode=0o755)
    os.chown(flags, uid, gid)
    route = json.loads(run(['ip', '-j', 'route', 'get', '1.1.1.1']))[0]
    addresses = json.loads(run(['ip', '-j', 'addr', 'show', 'dev', route['dev']]))[0]['addr_info']
    networks = [str(ipaddress.ip_interface(f"{item['local']}/{item['prefixlen']}").network)
                for item in addresses if item['scope'] == 'global']
    trace = run(['curl', '-4', '-fsS', '--max-time', '15', 'https://www.cloudflare.com/cdn-cgi/trace'])
    public_ip = ipaddress.ip_address(re.search(r'^ip=(.+)$', trace, re.M)[1])
    allowed = ['127.0.0.1/32', '::1/128', f'{public_ip}/32', *networks]
    plan = {'home': str(home), 'state': str(state), 'public_ip': str(public_ip), 'projects': []}
    nginx_image = inspect('toggle-ctrl-edge-1')['Image']
    for app_id, (container, env_path, ports) in PROJECTS.items():
        info = inspect(container)
        labels = info['Config']['Labels']
        env_file = home / env_path
        files = labels['com.docker.compose.project.config_files'].split(',')
        project_dir = state / app_id
        config_dir = project_dir / 'nginx'
        config_dir.mkdir(parents=True)
        os.chown(project_dir, uid, gid)
        os.chown(config_dir, uid, gid)
        project = {'id': app_id, 'container': container if app_id != 'friendo' else 'friendo-edge-1',
                   'project': labels['com.docker.compose.project'], 'files': files,
                   'env': str(env_file), 'overlay': str(project_dir / 'compose.yaml'),
                   'ports': ports, 'flag': str(flags / f'{app_id}.enabled')}
        shutil.copy2(env_file, backup / f'{app_id}.env')
        (backup / f'{app_id}.env').chmod(0o600)
        gateways = sorted({net['Gateway'] for net in info['NetworkSettings']['Networks'].values() if net['Gateway']})
        trusted = ['127.0.0.1', '::1', *gateways]
        http = 'real_ip_header CF-Connecting-IP;\nreal_ip_recursive off;\n'
        http += ''.join(f'set_real_ip_from {ip};\n' for ip in trusted)
        http += 'geo $shipyard_home_network {\n  default 0;\n'
        http += ''.join(f'  {network} 1;\n' for network in [*allowed, *gateways]) + '}\n'
        write(config_dir / 'shipyard-http.inc', http, uid, gid)
        for kind, template in [('web', 'maintenance-server.conf'), ('api', 'maintenance-api-server.conf')]:
            text = (source / 'deploy' / template).read_text().replace('blog.enabled', f'{app_id}.enabled')
            write(config_dir / f'shipyard-{kind}.inc', text, uid, gid)
        if app_id == 'friendo':
            normal = '''map $http_upgrade $connection_upgrade { default upgrade; "" ""; }
server {
  listen 8080;
  client_max_body_size 6m;
  resolver 127.0.0.11 valid=2s ipv6=off;
  location / {
    set $upstream http://friendo-frontend:80;
    proxy_pass $upstream;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header CF-Connecting-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
  }
}
server {
  listen 8081;
  client_max_body_size 6m;
  resolver 127.0.0.11 valid=2s ipv6=off;
  location / {
    set $upstream http://friendo-api:5000;
    proxy_pass $upstream;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
  }
}
'''
        else:
            mounted = next(mount['Source'] for mount in info['Mounts'] if mount['Destination'] == '/etc/nginx/conf.d')
            normal = (Path(mounted) / 'default.conf').read_text()
            # Preserve a private copy of original routing as an explicit rollback reference.
            (backup / f'{app_id}.nginx').write_text(normal)
        matches = list(re.finditer(r'(?m)^server\s*\{', normal))
        if len(matches) != len(ports):
            raise RuntimeError(f'Unexpected server layout for {app_id}')
        for match in reversed(matches):
            section = normal[match.end():]
            listener = re.search(r'\blisten\s+(\d+)', section)[1]
            kind = 'api' if listener == '8081' else 'web'
            extra = f'\n  include /etc/nginx/conf.d/shipyard-{kind}.inc;\n'
            # Prevent Cloudflare from retaining fresh app/asset responses.
            extra += '  proxy_hide_header Cache-Control;\n  proxy_hide_header Expires;\n  add_header Cache-Control "no-store" always;\n'
            normal = normal[:match.end()] + extra + normal[match.end():]
        write(config_dir / 'default.conf', 'include /etc/nginx/conf.d/shipyard-http.inc;\n' + normal, uid, gid)
        volumes = [f'{config_dir}:/etc/nginx/conf.d:ro', f'{flags}:/var/lib/shipyard-maintenance:ro']
        overlay = {'services': {'edge': {'volumes': volumes}}}
        if app_id == 'friendo':
            overlay['services']['edge'].update({'image': nginx_image, 'restart': 'unless-stopped',
                'ports': ['127.0.0.1:5000:8080', '127.0.0.1:5001:8081']})
            overlay['services']['frontend'] = {'ports': [], 'networks': {'default': {'aliases': ['friendo-frontend']}}}
            overlay['services']['api'] = {'ports': []}
        overlay_text = yaml.safe_dump(overlay, sort_keys=False)
        if app_id == 'friendo':
            overlay_text = overlay_text.replace('ports: []', 'ports: !reset []')
        write(Path(project['overlay']), overlay_text, uid, gid)
        plan['projects'].append(project)
        print(f'Prepared {app_id}: origins {ports}', flush=True)
    shutil.copy2(home / 'shipyard/apps.yaml', backup / 'apps.yaml')
    (backup / 'apps.yaml').chmod(0o600)
    write(state / 'plan.json', json.dumps(plan, indent=2), 0, 0, 0o600)
    print(f'Prepared plan at {state}; LAN={networks}; home public IP={public_ip}', flush=True)


def verify(plan):
    for project in plan['projects']:
        flag = Path(project['flag'])
        was_enabled = flag.exists()
        if was_enabled:
            raise RuntimeError(f"Refusing to alter an already enabled project: {project['id']}")
        try:
            flag.touch(mode=0o644)
            for index, port in enumerate(project['ports']):
                web = index == 0
                code, headers, _ = response(port, '/private-test?shipyard=1', '203.0.113.10')
                assert code == (302 if web else 503), (project['id'], port, code)
                if web:
                    assert headers['Location'] == '/under-construction'
                    code, _, body = response(port, '/under-construction', '203.0.113.10')
                    assert code == 503 and 'Under construction' in body
                for method in ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']:
                    code, headers, _ = response(port, '/api/maintenance-probe', '203.0.113.10', method)
                    assert code == 503 and headers['Cache-Control'] == 'no-store', (port, method, code)
                code, _, _ = response(port, '/assets/maintenance-probe.js', '203.0.113.10', accept='*/*')
                assert code == 503
                for client in [None, '192.168.0.25', plan['public_ip']]:
                    code, _, _ = response(port, '/api/version', client)
                    assert code < 500, (project['id'], 'home client blocked', client, code)
            print(f"Verified {project['id']}: public blocked, home/API access retained", flush=True)
        finally:
            flag.unlink(missing_ok=True)
        for port in project['ports']:
            code, _, _ = response(port, '/api/version', '203.0.113.10')
            assert code < 500, ('public did not reopen', project['id'], port, code)


def refresh_home_ip(plan):
    trace = run(['curl', '-4', '-fsS', '--max-time', '15', 'https://www.cloudflare.com/cdn-cgi/trace'])
    address = str(ipaddress.IPv4Address(re.search(r'^ip=(.+)$', trace, re.M)[1]))
    if address == plan['public_ip']:
        print('Home public IP unchanged', flush=True)
        return
    originals = {}
    try:
        for project in plan['projects']:
            file = Path(project['overlay']).parent / 'nginx/shipyard-http.inc'
            originals[file] = file.read_text()
            old = f"  {plan['public_ip']}/32 1;"
            if originals[file].count(old) != 1:
                raise RuntimeError(f"Unexpected home allowlist in {project['id']}")
            file.write_text(originals[file].replace(old, f'  {address}/32 1;'))
        for project in plan['projects']:
            run(['docker', 'exec', project['container'], 'nginx', '-t'])
        for project in plan['projects']:
            run(['docker', 'exec', project['container'], 'nginx', '-s', 'reload'])
    except BaseException:
        for file, original in originals.items():
            file.write_text(original)
        for project in plan['projects']:
            subprocess.run(['docker', 'exec', project['container'], 'nginx', '-s', 'reload'], capture_output=True)
        raise
    plan['public_ip'] = address
    write(Path(plan['state']) / 'plan.json', json.dumps(plan, indent=2), 0, 0, 0o600)
    print('Updated home public IP allowlist on all edges', flush=True)


def install_refresh_timer(plan):
    # Keep the helper outside release folders so Shipyard redeploys cannot remove it.
    helper = Path(plan['state']) / 'installer.py'
    write(helper, Path(__file__).read_text(), 0, 0, 0o700)
    service = ('[Unit]\nDescription=Refresh Shipyard home internet allowlist\n'
               'After=docker.service network-online.target\n\n[Service]\nType=oneshot\n'
               f'ExecStart=/usr/bin/python3 {helper} --home {plan["home"]} --refresh-home-ip\n'
               'TimeoutStartSec=60\n')
    timer = ('[Unit]\nDescription=Keep Shipyard home access working after ISP IP changes\n\n'
             '[Timer]\nOnBootSec=2min\nOnUnitActiveSec=5min\nRandomizedDelaySec=30\n\n'
             '[Install]\nWantedBy=timers.target\n')
    write(Path('/etc/systemd/system/shipyard-home-ip.service'), service, 0, 0)
    write(Path('/etc/systemd/system/shipyard-home-ip.timer'), timer, 0, 0)
    run(['systemctl', 'daemon-reload'])
    run(['systemctl', 'enable', '--now', 'shipyard-home-ip.timer'])
    print('Installed automatic home public-IP refresh (every 5 minutes)', flush=True)


def apply(plan):
    home, state = Path(plan['home']), Path(plan['state'])
    uid = home.stat().st_uid
    gid = pwd.getpwuid(uid).pw_gid
    changed = []
    # Refuse installation during a deploy; retain locks through verification.
    locks = []
    for name in ['shipyard-deploy', *[f"{p['project']}-start" for p in plan['projects']]]:
        lock = open(f'/run/lock/{name}.lock', 'w')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        locks.append(lock)
    try:
        # Validate every gate on an unpublished disposable container before cutover.
        for project in plan['projects']:
            command = compose(project)
            run(command + ['config', '--quiet'])
            run(command + ['run', '--rm', '--no-deps', '--entrypoint', 'nginx', 'edge', '-t'])
            print(f"Validated {project['id']}", flush=True)
        for project in plan['projects']:
            changed.append(project)
            if project['id'] == 'friendo':
                # Reuse existing images/env/uploads; remove fixed app ports, then start edge.
                run(compose(project) + ['up', '-d', '--no-deps', '--no-build', 'api', 'frontend'])
            run(compose(project) + ['up', '-d', '--no-deps', '--no-build', '--force-recreate', 'edge'])
            for port in project['ports']:
                wait_open(port)
            print(f"Installed {project['id']}", flush=True)
        verify(plan)
        for project in plan['projects']:
            file = Path(project['env'])
            text = file.read_text()
            selection = ':'.join([*project['files'], project['overlay']])
            text = re.sub(r'(?m)^COMPOSE_FILE=.*\n?', '', text).rstrip() + f'\nCOMPOSE_FILE={selection}\n'
            # Existing permissions/ownership must be retained for private .env files.
            file.write_text(text)
        apps_file = home / 'shipyard/apps.yaml'
        apps = yaml.safe_load(apps_file.read_text())
        for app in apps['apps']:
            project = next((p for p in plan['projects'] if p['id'] == app['id']), None)
            if project:
                app['maintenance'] = {'flagFile': project['flag']}
        write(apps_file, yaml.safe_dump(apps, sort_keys=False), uid, gid, 0o600)
        run(['systemctl', 'restart', 'shipyard'])
        wait_open(5010)
        print('Shipyard configured. All projects are OPEN.', flush=True)
    except BaseException:
        for project in reversed(changed):
            print(f"Restoring {project['id']}", flush=True)
            try:
                shutil.copy2(state / 'backup' / f"{project['id']}.env", project['env'])
                if project['id'] == 'friendo':
                    run(compose(project) + ['stop', 'edge'])
                    run(compose(project, False) + ['up', '-d', '--no-deps', '--no-build', 'api', 'frontend'])
                else:
                    run(compose(project, False) + ['up', '-d', '--no-deps', '--no-build', '--force-recreate', 'edge'])
            except Exception as error:
                print(f"Rollback needs attention: {project['id']}: {error}", flush=True)
        shutil.copy2(state / 'backup/apps.yaml', home / 'shipyard/apps.yaml')
        run(['systemctl', 'restart', 'shipyard'])
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--home', type=Path, required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('--refresh-home-ip', action='store_true')
    parser.add_argument('--install-refresh-timer', action='store_true')
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error('Run with sudo')
    deployment_lock = open('/run/lock/shipyard-maintenance.lock', 'w')
    fcntl.flock(deployment_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if args.apply or args.verify or args.refresh_home_ip or args.install_refresh_timer:
        saved = json.loads((args.home / '.local/state/shipyard-maintenance/plan.json').read_text())
        action = (verify if args.verify else refresh_home_ip if args.refresh_home_ip
                  else install_refresh_timer if args.install_refresh_timer else apply)
        action(saved)
    else:
        prepare(args.home, Path(__file__).resolve().parent.parent)
