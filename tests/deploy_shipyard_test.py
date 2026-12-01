import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/deploy-shipyard.py'
spec = importlib.util.spec_from_file_location('deploy_shipyard', SCRIPT)
deploy_shipyard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy_shipyard)
d = deploy_shipyard


class DeployFlowTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        for name in ('.env', 'apps.yaml'):
            (self.root / name).write_text('x')
        (self.root / 'data').mkdir()
        self.calls = []
        self.previous = self.root / 'releases/old'
        patchers = {
            'ROOT': self.root,
            'owner_name': lambda: 'alex',
            'node_bin': lambda: '/node/bin/node',
            'current_target': lambda: self.previous,
            'write_unit': lambda node: self.calls.append('unit'),
            'prune': lambda release: self.calls.append('prune'),
            'rollback': lambda previous: self.calls.append('rollback'),
        }
        for name, value in patchers.items():
            patcher = patch.object(d, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.run_patch = patch.object(d, 'run')
        self.run_patch.start()
        self.addCleanup(self.run_patch.stop)
        check = patch.object(d.subprocess, 'check_output', return_value='abc1234\n')
        check.start()
        self.addCleanup(check.stop)
        sub = patch.object(d.subprocess, 'run', side_effect=lambda cmd, **kw: self.calls.append(('git-reset', cmd[-1])))
        sub.start()
        self.addCleanup(sub.stop)

    def stages(self, build=None, smoke=None, switch=None):
        def make(name, hook):
            def stage(*args):
                self.calls.append(name)
                if hook:
                    raise d.DeployError(hook)
            return stage
        for name, hook in (('build_release', build), ('smoke_test', smoke), ('switch_to', switch)):
            patcher = patch.object(d, name, make(name, hook))
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_build_failure_never_touches_the_running_version(self):
        self.stages(build='npm failed')
        with self.assertRaisesRegex(d.DeployError, 'npm failed'):
            d.deploy()
        self.assertEqual(self.calls, ['build_release'])

    def test_failed_smoke_test_stops_before_switching(self):
        self.stages(smoke='did not start')
        with self.assertRaises(d.DeployError):
            d.deploy()
        self.assertNotIn('switch_to', self.calls)
        self.assertNotIn('rollback', self.calls)

    def test_failure_after_the_switch_restores_the_previous_release(self):
        self.stages(switch='no answer')
        with self.assertRaises(d.DeployError):
            d.deploy()
        self.assertEqual(self.calls, ['build_release', 'smoke_test', 'unit', 'switch_to', 'rollback'])

    def test_success_prunes_and_updates_the_checkout(self):
        self.stages()
        d.deploy()
        self.assertEqual(self.calls[:4], ['build_release', 'smoke_test', 'unit', 'switch_to'])
        self.assertIn('prune', self.calls)
        self.assertIn(('git-reset', 'origin/main'), self.calls)


class MainTests(unittest.TestCase):
    def setUp(self):
        self.result = Path(tempfile.mkdtemp()) / 'run.result'
        for name, value in (('geteuid', lambda: 0),):
            patcher = patch.object(d.os, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        lock = patch.object(d.fcntl, 'flock')
        lock.start()
        self.addCleanup(lock.stop)
        opener = patch('builtins.open', side_effect=lambda *a, **k: tempfile.TemporaryFile())
        opener.start()
        self.addCleanup(opener.stop)

    def test_failure_writes_a_failed_result_and_sends_mail(self):
        with patch.object(d, 'deploy', side_effect=d.DeployError('boom')), \
                patch.object(d, 'send_failure_mail') as mail:
            code = d.main(['start', '--result', str(self.result), '--log', '/tmp/x.log'])
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(self.result.read_text()), {'status': 'failed', 'exitCode': 1})
        mail.assert_called_once_with('boom', '/tmp/x.log')

    def test_success_writes_a_success_result_and_sends_no_mail(self):
        with patch.object(d, 'deploy'), patch.object(d, 'send_failure_mail') as mail:
            code = d.main(['start', '--result', str(self.result)])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(self.result.read_text()), {'status': 'success', 'exitCode': 0})
        mail.assert_not_called()


class LockTests(unittest.TestCase):
    def test_a_refused_second_deploy_still_writes_a_failed_result(self):
        result = Path(tempfile.mkdtemp()) / 'run.result'
        with patch.object(d.os, 'geteuid', return_value=0), \
                patch.object(d.fcntl, 'flock', side_effect=BlockingIOError), \
                patch('builtins.open', side_effect=lambda *a, **k: tempfile.TemporaryFile()), \
                patch.object(d, 'deploy') as deploy:
            code = d.main(['start', '--result', str(result)])
        self.assertEqual(code, 1)
        deploy.assert_not_called()
        self.assertEqual(json.loads(result.read_text())['status'], 'failed')

    def test_the_unit_does_not_wait_the_default_90_seconds_to_stop(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(d, 'UNIT_FILE', Path(tmp) / 'shipyard.service'), \
                patch.object(d, 'owner_name', return_value='alex'), patch.object(d, 'ROOT', Path(tmp)), \
                patch.object(d, 'run'):
            d.write_unit('/node/bin/node')
            self.assertIn('TimeoutStopSec=10', (Path(tmp) / 'shipyard.service').read_text())


class MailTests(unittest.TestCase):
    def test_no_mail_without_smtp_settings(self):
        self.assertFalse(d.send_failure_mail('x', None, env={}))


if __name__ == '__main__':
    unittest.main()
