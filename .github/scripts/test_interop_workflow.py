"""Exercise paired-runtime workflow inputs without services or account settings."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = yaml.safe_load((ROOT / ".github/workflows/playwright-test.yml").read_text())


class InteropWorkflowTest(unittest.TestCase):
    def step(self, name):
        return next(step for step in WORKFLOW["jobs"]["test"]["steps"] if step.get("name") == name)

    def selection(self, **values):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "outputs"
            output.touch()
            env = {**os.environ, "GITHUB_OUTPUT": str(output), "CI_TOOLS_REF": "a" * 40,
                   "CLOUD_SOURCE_SHA": "", "IMAGE_RUN_ID": "", "PUBLISHED_VERSION": "", **values}
            result = subprocess.run(["bash", "-c", self.step("Validate compatibility runtime selection")["run"]],
                                    env=env, text=True, capture_output=True)
            return result.returncode, output.read_text()

    def test_cloud_https_uses_the_same_unprivileged_host_port_for_clients_and_probes(self):
        env = WORKFLOW["env"]
        port = int(env.get("NGINX_TLS_PORT", 443))
        self.assertGreaterEqual(port, 1024)
        self.assertEqual(env["APPFLOWY_BASE_URL"], f"https://localhost:{port}")
        for job in ("test", "dashboard-large-database"):
            with self.subTest(job=job):
                steps = WORKFLOW["jobs"][job]["steps"]
                startup = next(step for step in steps if step.get("name") == "Start Docker services")
                self.assertIn("$APPFLOWY_BASE_URL/api/health", startup["run"])

    def test_interop_uses_the_published_cloud_by_default(self):
        code, output = self.selection()
        self.assertEqual(code, 0)
        self.assertNotIn("needs-tools=true", output)
        self.assertEqual(WORKFLOW["env"]["CLOUD_IMAGE_TAG"], "${{ inputs.cloud_version || 'latest-amd64' }}")
        inputs = WORKFLOW[True]["workflow_dispatch"]["inputs"]
        self.assertEqual(inputs["cloud_version"]["default"], "")
        self.assertIn("cloud_source_sha", inputs)
        self.assertIn("cloud_image_run_id", inputs)
        self.assertIn("ci_tools_ref", inputs)

    def test_explicit_registry_version_preserves_the_registry_path(self):
        code, output = self.selection(PUBLISHED_VERSION="published-candidate")
        self.assertEqual(code, 0)
        self.assertNotIn("needs-tools=true", output)
        self.assertEqual(self.step("Resolve latest Cloud release")["if"],
                         "steps.cloud-selection.outputs.enabled != 'true'")

    def test_only_default_permissions_on_cloud_0244_use_the_repaired_source(self):
        released = "c2d19d3accf409efc210b708099a14f828a41064"
        repaired = "0332ad7eee506c770e36e6785b6c355cc6488466"
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # Stub the registry, then execute the actual workflow selection.
            script = r"""
docker() {
  case "$*" in
    *Manifest.Digest*) printf '"sha256:%064d"\n' 1 ;;
    *.Image*) printf '{"config":{"Labels":{"org.opencontainers.image.revision":"%s"}}}\n' "$REVISION" ;;
    *) return 1 ;;
  esac
}
""" + self.step("Resolve latest Cloud release")["run"]
            for group, version, revision, expected in (
                ("space-permissions-bdd", "", released, repaired),
                ("space-permissions-bdd", "0.24.4-amd64", released, released),
                ("space-permissions-bdd", "", "f" * 40, "f" * 40),
                ("template-interop", "", released, released),
                ("database", "", released, released),
            ):
                with self.subTest(group=group, version=version, revision=revision):
                    output = root / "env"
                    output.write_text("")
                    env = {**os.environ, "GITHUB_ENV": str(output), "RUNNER_TEMP": directory,
                           "TEST_GROUP": group, "REQUESTED_VERSION": version,
                           "CLOUD_IMAGE_TAG": version or "latest-amd64", "REVISION": revision}
                    subprocess.run(["bash", "-eo", "pipefail", "-c", script],
                                   env=env, check=True, capture_output=True)
                    values = dict(line.split("=", 1) for line in output.read_text().splitlines())
                    self.assertEqual(values["CLOUD_REVISION"], expected)
                    self.assertEqual("SHARING_SERVICES" in values, expected == repaired)

    def test_complete_exact_pair_uses_tools_but_partial_or_conflicting_pairs_fail(self):
        pair = {"CLOUD_SOURCE_SHA": "b" * 40, "IMAGE_RUN_ID": "123"}
        code, output = self.selection(**pair)
        self.assertEqual(code, 0)
        self.assertIn("needs-tools=true", output)
        for values in ({"CLOUD_SOURCE_SHA": "b" * 40}, {"IMAGE_RUN_ID": "123"},
                       {**pair, "PUBLISHED_VERSION": "latest"},
                       {"CLOUD_SOURCE_SHA": "main", "IMAGE_RUN_ID": "123"},
                       {**pair, "CI_TOOLS_REF": "main"}):
            with self.subTest(values=values):
                self.assertNotEqual(self.selection(**values)[0], 0)

    def desktop_sdk(self, name, lock, toolchain="1.98.0"):
        """Run a step in a folder that looks like the SDK. Return its output and the packages it cleans."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "Cargo.lock").write_text(lock)
            (root / "rust-toolchain.toml").write_text(f'[toolchain]\nchannel = "{toolchain}"\n')
            (root / "cargo").write_text('#!/bin/sh\nprintf "%s\\n" "$@" > cleaned\n')
            (root / "cargo").chmod(0o755)
            env = {**os.environ, "PATH": f"{root}:{os.environ['PATH']}", "GITHUB_OUTPUT": str(root / "output")}
            subprocess.run(["bash", "-e", "-c", self.step(name)["run"]], cwd=root, env=env, check=True)
            read = lambda file: (root / file).read_text() if (root / file).exists() else ""
            return read("output"), [line for line in read("cleaned").split() if line.startswith("--package")]

    def test_the_public_cache_holds_only_packages_from_crates_io(self):
        crates_io = "registry+https://github.com/rust-lang/crates.io-index"

        def lock(serde="aa", client="1111"):
            return (f'[[package]]\nname = "serde"\nversion = "1.0.0"\nsource = "{crates_io}"\nchecksum = "{serde}"\n'
                    '[[package]]\nname = "desktop-core"\nversion = "0.1.0"\n'
                    f'[[package]]\nname = "client"\nversion = "0.2.0"\nsource = "git+https://example.com/c#{client}"\n')

        remove = "Remove everything that is not from crates.io"
        self.assertEqual(self.desktop_sdk(remove, lock())[1],
                         ["--package=desktop-core", "--package=client"])
        restore, save = (self.step(f"{verb} the compiled crates.io packages") for verb in ("Restore", "Save"))
        self.assertEqual(save["with"]["path"], restore["with"]["path"])
        self.assertNotIn(".cargo/git", save["with"]["path"])
        self.assertEqual(save["if"], self.step(remove)["if"])
        steps = WORKFLOW["jobs"]["test"]["steps"]
        self.assertLess(steps.index(self.step(remove)), steps.index(save))

        def key(**changes):
            toolchain = {"toolchain": changes.pop("toolchain")} if "toolchain" in changes else {}
            return self.desktop_sdk("Identify the crates.io packages of the Desktop SDK", lock(**changes), **toolchain)[0]

        self.assertRegex(key(), r"^hash=[0-9a-f]{16}\n$")
        self.assertEqual(key(client="2222"), key())
        self.assertNotEqual(key(serde="bb"), key())
        self.assertNotEqual(key(toolchain="1.99.0"), key())

    def test_interop_skips_the_web_build_and_every_step_that_needs_it(self):
        build = {step.get("name"): step for step in WORKFLOW["jobs"]["build"]["steps"]}
        for name in ("Build project", "Upload build artifact"):
            self.assertEqual(build[name]["if"], "${{ !inputs.interop_only }}")
        for name in ("Download build artifact", "Setup Bun", "Install Bun SSR dependencies", "Start SSR server"):
            self.assertEqual(self.step(name)["if"], "matrix.test-group.name != 'template-interop'")

    def test_centralized_verification_runs_after_each_source_checkout(self):
        steps = WORKFLOW["jobs"]["test"]["steps"]
        exact = self.step("Start the verified exact Cloud runtime")
        for name in ("Checkout Desktop SDK under test", "Check out the pinned CI runtime tools",
                     "Checkout AppFlowy-Cloud-Premium", "Setup AppFlowy Cloud"):
            self.assertLess(steps.index(self.step(name)), steps.index(exact))
        self.assertEqual(exact["uses"], "./.ci-runtime-tools/.github/actions/desktop-cloud-runtime")
        self.assertEqual(exact["with"]["runtime-profile"], "web")
        self.assertEqual(exact["with"]["ci-tools-ref"], "${{ env.CI_TOOLS_REF }}")
        self.assertEqual(exact["if"], "steps.cloud-selection.outputs.enabled == 'true'")
        self.assertNotIn("continue-on-error", exact)
        self.assertRegex(WORKFLOW["jobs"]["test"]["env"]["CI_TOOLS_REF"], r"'[a-f0-9]{40}'")

    def test_only_immutable_tools_reachable_from_ci_main_can_run(self):
        verify = self.step("Verify CI runtime tools are reviewed on main")
        checkout = self.step("Check out the pinned CI runtime tools")
        steps = WORKFLOW["jobs"]["test"]["steps"]
        self.assertLess(steps.index(verify), steps.index(checkout))
        self.assertLess(steps.index(checkout), steps.index(self.step("Select verified prebuilt Cloud artifacts")))
        self.assertEqual(verify["if"], "steps.cloud-input.outputs.needs-tools == 'true'")
        self.assertEqual(checkout["if"], verify["if"])
        self.assertEqual(verify["env"]["GH_TOKEN"], "${{ secrets.CI_TOKEN }}")
        self.assertNotIn("continue-on-error", verify)
        self.assertNotIn("continue-on-error", checkout)
        with tempfile.TemporaryDirectory() as directory:
            gh = Path(directory) / "gh"
            gh.write_text('''#!/usr/bin/env bash
set -euo pipefail
[[ "$*" == "api repos/AppFlowy-IO/AppFlowy-CI/compare/$CI_TOOLS_REF...main --jq .merge_base_commit.sha" ]] || exit 9
[[ "$GH_API_STATUS" == 0 ]] || exit "$GH_API_STATUS"
printf '%s\\n' "$GH_MERGE_BASE"
''')
            gh.chmod(0o755)
            for merge_base, api_status, accepted in (("a" * 40, "0", True),
                                                     ("b" * 40, "0", False),
                                                     ("", "0", False),
                                                     ("a" * 40, "1", False)):
                with self.subTest(merge_base=merge_base, api_status=api_status):
                    env = {**os.environ, "PATH": f"{directory}:{os.environ['PATH']}",
                           "CI_TOOLS_REF": "a" * 40, "GH_MERGE_BASE": merge_base,
                           "GH_API_STATUS": api_status}
                    result = subprocess.run(["bash", "-c", verify["run"]], env=env,
                                            text=True, capture_output=True)
                    self.assertEqual(result.returncode == 0, accepted, result.stdout + result.stderr)

    def test_automatic_selection_uses_the_helper_and_never_requests_image_builds(self):
        script = self.step("Select verified prebuilt Cloud artifacts")["run"]
        self.assertIn("desktop_cloud_runtime.py select", script)
        self.assertIn('--ci-ref "$CI_TOOLS_REF"', script)
        self.assertNotIn("workflow run", script)
        self.assertNotIn("docker build", script)
        self.assertEqual(self.step("Upload exact Cloud runtime manifest")["if"],
                         "always() && steps.cloud-input.outputs.needs-tools == 'true'")

    def test_exact_inputs_cannot_be_ignored_by_a_noninterop_run(self):
        step = next(step for step in WORKFLOW["jobs"]["build"]["steps"]
                    if step.get("name") == "Select test groups")
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "outputs"
            env = {**os.environ, "GITHUB_OUTPUT": str(output), "INTEROP_ONLY": "false",
                   "CLOUD_SOURCE_SHA": "b" * 40, "CLOUD_IMAGE_RUN_ID": "123"}
            result = subprocess.run(["bash", "-c", step["run"]], cwd=ROOT,
                                    env=env, text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Exact Cloud artifacts require interop_only=true", result.stderr)
            env.update(INTEROP_ONLY="true")
            result = subprocess.run(["bash", "-c", step["run"]], cwd=ROOT,
                                    env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            groups = json.loads(output.read_text().split("=", 1)[1])
            self.assertEqual([group["name"] for group in groups], ["template-interop"])


if __name__ == "__main__":
    unittest.main()
