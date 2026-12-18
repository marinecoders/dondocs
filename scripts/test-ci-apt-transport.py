"""Exercise CI's actual APT setup against isolated source-file fixtures."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("ci-use-ubuntu-archive.sh")


class AptTransportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "apt"
        self.root.mkdir()
        tools = Path(self.temp.name) / "bin"
        tools.mkdir()
        sudo = tools / "sudo"
        sudo.write_text('#!/bin/sh\nexec "$@"\n')
        sudo.chmod(0o755)
        self.env = {**os.environ, "PATH": str(tools) + os.pathsep + os.environ["PATH"]}

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        return path

    def configure(self, root=None):
        return subprocess.run(
            ["bash", str(SCRIPT), str(root or self.root)],
            env=self.env, capture_output=True, text=True,
        )

    def test_mirror_priorities_use_https_without_http_fallbacks(self):
        path = self.write("apt-mirrors.txt", "# Ubuntu mirrors\nhttp://us-east-2.ec2.archive.ubuntu.com/ubuntu priority:1\nhttp://azure.archive.ubuntu.com/ubuntu priority:2\nhttps://archive.ubuntu.com/ubuntu priority:3\n")
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(path.read_text(), "# Ubuntu mirrors\nhttps://archive.ubuntu.com/ubuntu priority:1\nhttps://archive.ubuntu.com/ubuntu priority:2\nhttps://archive.ubuntu.com/ubuntu priority:3\n")

    def test_security_ports_and_country_mirrors_keep_their_paths(self):
        path = self.write("apt-mirrors-security.txt", "http://security.ubuntu.com/ubuntu priority:1\nhttp://ports.ubuntu.com/ubuntu-ports priority:2\nhttp://us.archive.ubuntu.com/ubuntu priority:3\n")
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(path.read_text(), "https://security.ubuntu.com/ubuntu priority:1\nhttps://ports.ubuntu.com/ubuntu-ports priority:2\nhttps://us.archive.ubuntu.com/ubuntu priority:3\n")

    def test_deb822_and_legacy_sources_preserve_repository_settings(self):
        deb822 = self.write("sources.list.d/ubuntu.sources", "Types: deb\nURIs: http://archive.ubuntu.com/ubuntu\nSuites: noble noble-updates\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n")
        legacy = self.write("sources.list", "deb [signed-by=/keyring.gpg] http://azure.archive.ubuntu.com/ubuntu noble main\n")
        third_party = self.write("sources.list.d/vendor.list", "deb https://packages.example.com/ubuntu noble main\ndeb http://archive.ubuntu.com.example.org/ubuntu noble main\n")
        before = third_party.read_text()
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("URIs: https://archive.ubuntu.com/ubuntu", deb822.read_text())
        self.assertIn("Suites: noble noble-updates\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg", deb822.read_text())
        self.assertEqual(legacy.read_text(), "deb [signed-by=/keyring.gpg] https://archive.ubuntu.com/ubuntu noble main\n")
        self.assertEqual(third_party.read_text(), before)

    def test_disables_only_the_microsoft_ubuntu_feed_in_legacy_sources(self):
        enabled = "deb [arch=amd64 signed-by=/keyring.gpg] https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n"
        edge = "deb [arch=amd64] https://packages.microsoft.com/repos/edge stable main\n"
        other = "deb-src https://packages.example.com/ubuntu/26.04/prod resolute main"
        path = self.write("sources.list.d/vendor.list", "# Vendor packages\n" + enabled + edge + other)
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(path.read_text(), "# Vendor packages\n" + edge + other)

    def test_disables_microsoft_deb822_stanza_and_keeps_shared_uris(self):
        microsoft = "https://packages.microsoft.com/ubuntu/26.04/prod/"
        standalone = f"Types: deb\nURIs: {microsoft}\nEnabled: yes\nSigned-By: /microsoft.gpg\n"
        mixed = f"Types: deb\nURIs:\n {microsoft}\n https://packages.microsoft.com/repos/edge\nSuites: stable\n"
        path = self.write("sources.list.d/vendor.sources", standalone + "\n" + mixed)
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = standalone.replace("Enabled: yes", "Enabled: no") + "\n"
        expected += "Types: deb\nURIs: https://packages.microsoft.com/repos/edge\nSuites: stable\n"
        self.assertEqual(path.read_text(), expected)
        self.assertEqual(self.configure().returncode, 0)
        self.assertEqual(path.read_text(), expected)

    def test_repeat_runs_are_idempotent_and_bound_network_retries(self):
        path = self.write("apt-mirrors.txt", "https://archive.ubuntu.com/ubuntu priority:1\n")
        self.assertEqual(self.configure().returncode, 0)
        first = path.read_bytes()
        config = self.root / "apt.conf.d/zzzz-dondocs-ci-transport"
        self.assertEqual(config.read_text(), 'Acquire::Retries "2";\nAcquire::http::Timeout "20";\nAcquire::https::Timeout "20";\n')
        self.assertEqual(self.configure().returncode, 0)
        self.assertEqual(path.read_bytes(), first)

    @unittest.skipUnless(shutil.which("apt-config"), "requires APT (runs in Linux CI)")
    def test_effective_limits_override_later_runner_configuration(self):
        settings = 'Acquire::Retries "10";\nAcquire::http::Timeout "600";\nAcquire::https::Timeout "600";\n'
        self.write("apt.conf.d/99-runner-network", settings)
        self.write("apt.conf.d/zz-retries", settings)
        main = self.write("apt.conf", f'Dir::Etc "{self.root}";\nDir::Etc::parts "apt.conf.d";\nDir::Etc::main "missing.conf";\n')
        result = self.configure()
        self.assertEqual(result.returncode, 0, result.stderr)
        effective = subprocess.run(["apt-config", "dump"], env={**self.env, "APT_CONFIG": str(main)}, capture_output=True, text=True, check=True).stdout
        for key, value in (("Retries", 2), ("http::Timeout", 20), ("https::Timeout", 20)):
            self.assertIn(f'Acquire::{key} "{value}";', effective)

    def test_missing_apt_directory_fails_before_writing(self):
        missing = Path(self.temp.name) / "missing"
        result = self.configure(missing)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("APT directory does not exist", result.stderr)
        self.assertFalse(missing.exists())


if __name__ == "__main__":
    unittest.main()
