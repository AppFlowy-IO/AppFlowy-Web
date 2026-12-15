#!/usr/bin/env python3
"""Run the delivery BDD suite on a temporary local Cloud and provider test stack.

Requires Linux, Docker Compose, OpenSSL, installed Web dependencies, the Playwright
Chromium bundle, and the paired Cloud checkout. Build hosted appflowy_cloud,
appflowy_worker and appflowy-migrate first. From the Web project root run

  python3 playwright/support/automation-deliveries.py --server ../AppFlowy-Cloud-Premium

The default build uses the server's automation-receipt-tests feature. To reuse a
compiled libtest, pass --provider-test-bin PATH. Add --walkthroughs to run all
70 scenarios instead of the 12 deliveries. Set PLAYWRIGHT_VIDEO=on to record.
Add --desktop ../AppFlowy-Premium to pair each scenario with Flutter on this Cloud
instance. Prepare the checkout's Flutter dependencies and generated files first.
Slack channel discovery is local fixture data. The Cloud API validates example.org
during webhook registration. Only the test worker executes deliveries. It has a
private CA and resolves its HTTPS destinations to loopback. Mailpit captures SMTP.
"""
import argparse
import base64
import email.policy
import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import threading
from contextlib import contextmanager
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import UUID

BROWSER_TEST = "biz::automation_delivery::receipt_fixture::browser_automation_deliveries"
WEB = Path(__file__).resolve().parents[2]
DESKTOP_TEST = "test/features/database_automations/automation_peer_test.dart"


def subject(workspace, uid, port):
    # Only the two native grants are provisioned here. The Web client registers
    # and rotates its own webhook signing keys through the public Cloud API.
    return dict(workspace=str(UUID(workspace)), uid=int(uid), port=port,
                slack_token=secrets.token_urlsafe(), gmail_token=secrets.token_urlsafe(),
                signing_key=base64.b64encode(secrets.token_bytes(32)).decode())


def messages(calls, account, hosts):
    """Release only this workspace's receipts and never the test OAuth grants."""
    receipts = []
    for host, path, headers, payload in calls:
        data = json.loads(payload)
        if host == hosts[0]:
            if data["workspace_id"] == account["workspace"]:
                receipts.append(dict(kind="Webhook", path=path, payload=payload.decode(),
                    timestamp=headers["webhook-timestamp"], signature=headers["webhook-signature"],
                    id=headers["webhook-id"], team=headers["X-Team"]))
        elif host == hosts[1] and headers["Authorization"] == "Bearer " + account["slack_token"]:
            receipts.append(dict(kind="Slack", **data))
        elif host == hosts[2] and headers["Authorization"] == "Bearer " + account["gmail_token"]:
            message = BytesParser(policy=email.policy.default).parsebytes(base64.urlsafe_b64decode(data["raw"] + "==="))
            keys = ("To", "Cc", "Bcc", "Reply-To", "Subject", "From", "Message-ID")
            fields = {key: str(message[key]) for key in keys if key in message}
            receipts.append(dict(kind="Gmail", body=message.get_content().rstrip("\r\n"), **fields))
    return receipts


def provision(stack, directory, command, account):
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        (Path(tmp) / "subject.json").write_text(json.dumps(account))
        (Path(tmp) / "provision").touch()
        with (directory / "grant.log").open("ab") as log:
            subprocess.run(command, cwd=stack.runtime, env=dict(stack.env, AF_OUTBOUND_RECEIPT_FIXTURE=tmp),
                           timeout=25, stdout=log, stderr=subprocess.STDOUT, check=True)
        if not (Path(tmp) / "grants.json").is_file():
            raise RuntimeError("Missing grants")


@contextmanager
def start_receiver(fixture, stack, binary):
    # Cloud performs public DNS validation at registration. The worker always
    # resolves this name to the loopback socket and trusts only the test CA.
    fixture.HOSTS = ("example.org", *fixture.HOSTS[1:])
    directory = stack.private / "receiver"
    directory.mkdir()
    with fixture.receiver(directory) as (port, calls):
        # The server regression suite pauses responses while probing its work pool.
        # Web tests exercise UI-driven delivery and can acknowledge immediately.
        for provider in ("slack", "gmail", "webhook"):
            (directory / f"{provider}.queried").touch()
        (directory / "subject.json").write_text(json.dumps(subject(str(UUID(int=0)), 1, port)))
        command = [str(binary), "--exact", BROWSER_TEST, "--ignored", "--color", "never"]
        stack.env["AF_OUTBOUND_RECEIPT_FIXTURE"] = str(directory)
        worker, _ = stack.launch(command, "receiver.log", cwd=stack.runtime)
        stack.children.append(worker)
        fixture.wait_for("isolated engine", lambda: (directory / "ready").is_file(), worker, timeout=20)
        secret = secrets.token_urlsafe()
        accounts = {}

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                if self.headers["X-Receiver-Token"] != secret or worker.poll() is not None:
                    self.send_error(403)
                    return
                try:
                    token = self.headers["Authorization"].removeprefix("Bearer ")
                    cloud = stack.env["APPFLOWY_BASE_URL"]
                    profile = fixture.app_data(fixture.request_json(cloud, "GET", "/api/user/profile", token))
                    workspace = profile["latest_workspace_id"]
                    if self.path == "/setup" and workspace not in accounts:
                        account = subject(workspace, profile["uid"], port)
                        provision(stack, directory, command, account)
                        accounts[workspace] = account
                    if self.path not in ["/setup", "/messages"] or workspace not in accounts:
                        self.send_error(404)
                        return
                    result = json.dumps(messages(list(calls), accounts[workspace], fixture.HOSTS)).encode()
                except Exception as error:
                    print("Receiver error", type(error).__name__, flush=True)
                    self.send_error(500)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(result)))
                self.end_headers()
                self.wfile.write(result)

            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                yield dict(AUTOMATION_DELIVERY_URL=f"http://127.0.0.1:{server.server_port}",
                           AUTOMATION_DELIVERY_TOKEN=secret)
            finally:
                server.shutdown()
                thread.join()
                (directory / "stop").touch()
                if worker.wait(timeout=20):
                    raise RuntimeError("Isolated receipt worker failed")


def launch_cloud(fixture, directory, binaries):
    class WebStack(fixture.ReceiptStack):
        def compose(self, *args):
            # Expose Mailpit's read API only on loopback. Keep generated credentials in
            # this run's private directory and omit them from Compose command lines.
            return super().compose("-f", str(self.private / "web.yml"), *args)

    stack = WebStack(directory, binaries, "reviewed")
    password = secrets.token_urlsafe(32)
    (stack.private / "web.yml").write_text(f"""services:
  gotrue:
    environment:
      GOTRUE_ADMIN_EMAIL: admin@example.com
      GOTRUE_ADMIN_PASSWORD: "{password}"
  mailpit:
    ports: ["127.0.0.1::8025"]
""")
    stack.env.update(APPFLOWY_MAILER_ENABLED="true",
                     APPFLOWY_INTEGRATIONS_SECRET_KEY=base64.b64encode(secrets.token_bytes(32)).decode())
    try:
        stack.setup()
    except fixture.StackReady:
        pass
    else:
        raise RuntimeError("Expected the isolated receipt worker configuration")
    stack.ready(f"http://127.0.0.1:{stack.env['APPFLOWY_WORKER_PORT']}/metrics")
    stack.command(stack.compose("ps", "-q", "postgres"), "postgres-id.log")
    return stack, {
        "GOTRUE_ADMIN_EMAIL": "admin@example.com",
        "GOTRUE_ADMIN_PASSWORD": password,
        "MAILPIT_BASE_URL": f"http://127.0.0.1:{stack.port('mailpit', 8025)}",
        "APPFLOWY_TEST_POSTGRES_CONTAINER": (stack.private / "postgres-id.log").read_text().strip(),
        "APPFLOWY_TEST_POSTGRES_DATABASE": "swagger",
    }


def launch_web(ci, stack):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = str(listener.getsockname()[1])
    origin = f"http://127.0.0.1:{port}"
    env = dict(BASE_URL=origin, APPFLOWY_BASE_URL=origin,
               APPFLOWY_WS_BASE_URL=f"ws://127.0.0.1:{port}/ws/v2",
               APPFLOWY_GOTRUE_BASE_URL=origin + "/gotrue", APPFLOWY_TEST_RUNTIME_CONFIG="1")
    proxy = dict(APPFLOWY_DEV_API_PROXY_TARGET=stack.env["APPFLOWY_BASE_URL"],
                 APPFLOWY_DEV_GOTRUE_PROXY_TARGET=stack.env["APPFLOWY_GOTRUE_BASE_URL"],
                 APPFLOWY_DEV_BILLING_PROXY_TARGET=stack.env["APPFLOWY_BASE_URL"])
    saved = stack.env
    try:
        stack.env = {**ci.clean_environment(), **env, **proxy}
        child, _ = stack.launch([str(WEB / "node_modules/.bin/vite"), "--host", "127.0.0.1",
                                 "--port", port, "--strictPort"], "vite.log", cwd=WEB)
        stack.children.append(child)
    finally:
        stack.env = saved
    stack.ready(origin + "/api/server-info")
    stack.ready(origin + "/gotrue/health")
    if not ci.local_json(origin + "/api/server-info")["data"]["enable_database_automations"]:
        raise RuntimeError("The local server did not advertise database automations")
    return env


@contextmanager
def start_desktop(fixture, ci, stack, desktop):
    if desktop is None:
        yield {}
        return

    # Credentials travel only via private, short-lived job files. Flutter
    # needs the local API origin and tooling, never the stack's admin grants.
    jobs = stack.private / "desktop-jobs"
    jobs.mkdir(mode=0o700)
    peer = {"AUTOMATION_PEER_DIR": str(jobs)}
    env = {**ci.clean_environment(), **peer, "DESKTOP_BASE_URL": stack.env["APPFLOWY_BASE_URL"]}
    command = ["flutter", "test", "--no-pub", "-r", "expanded", DESKTOP_TEST]
    child, _ = ci.launch_owned(command, stack.private / "desktop.log", desktop / "frontend/appflowy_flutter",
                               env, stack.state, stack.private / "ownership.json")
    stack.children.append(child)
    try:
        fixture.wait_for("Flutter automation peer", lambda: (jobs / "ready").is_file(), child, timeout=180)
        yield peer
    finally:
        (jobs / "stop").touch()
        status = child.wait(timeout=30)
    if status:
        raise RuntimeError("Desktop automation peer failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", required=True, type=Path)
    parser.add_argument("--desktop", type=Path, help="Run the Flutter peer in this AppFlowy-Premium checkout")
    parser.add_argument("--bin-dir", type=Path)
    parser.add_argument("--provider-test-bin", type=Path)
    parser.add_argument("--walkthroughs", action="store_true",
                        help="Run all automation walkthroughs (default: delivery scenarios only)")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="Run another local test command after --")
    args = parser.parse_args()
    if args.desktop and not (args.desktop / "frontend/appflowy_flutter" / DESKTOP_TEST).is_file():
        parser.error(f"Expected frontend/appflowy_flutter/{DESKTOP_TEST} under --desktop")
    if args.walkthroughs and args.command:
        parser.error("Use --walkthroughs without a custom command")
    if not __debug__ or not sys.platform.startswith("linux"):
        parser.error("Cloud's disposable process tracking requires Linux with Python assertions enabled")
    os.umask(0o077)
    root = args.server.resolve(strict=True)
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(root / "script/automation"))
    import test_outbound_receipts as fixture
    import ci

    binaries = (args.bin_dir or root / "target/debug").resolve(strict=True)
    for name in ("appflowy_cloud", "appflowy_worker", "appflowy-migrate"):
        (binaries / name).resolve(strict=True)
    binary = (args.provider_test_bin or fixture.build_provider_test()).resolve(strict=True)
    tests = subprocess.check_output([str(binary), "--list"], text=True)
    if BROWSER_TEST + ": test" not in tests.splitlines():
        parser.error("Rebuild the paired server with automation-receipt-tests")

    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    with tempfile.TemporaryDirectory(prefix="automation-deliveries-") as temp:
        directory = Path(temp).resolve() / "stack"
        stack = None
        try:
            stack, local = launch_cloud(fixture, directory, binaries)
            with start_receiver(fixture, stack, binary) as receiver:
                env = {**ci.clean_environment(), **local, **receiver, **launch_web(ci, stack),
                       "RUN_AUTOMATION_WALKTHROUGHS": "1", "APPFLOWY_TEST_REQUIRE_ROW_AUTOMATIONS": "true",
                       "APPFLOWY_TEST_REQUIRE_WORKSPACE_WEBHOOK_POLICY": "true",
                       "PLAYWRIGHT_VIDEO": os.environ.get("PLAYWRIGHT_VIDEO", "off"),
                       "PLAYWRIGHT_SLOW_MO": os.environ.get("PLAYWRIGHT_SLOW_MO", "0")}
                command = args.command[1:] if args.command[:1] == ["--"] else args.command
                if not command:
                    tag = "@automation-walkthroughs" if args.walkthroughs else "@automation-deliveries"
                    config = ["-c", "playwright.bdd.config.ts"]
                    subprocess.run(["node_modules/.bin/bddgen", "test", *config], env=env, cwd=WEB, check=True)
                    command = ["node_modules/.bin/playwright", "test", *config, "--workers=1", "--retries=0",
                               "--grep", tag, "--timeout=240000"]
                with start_desktop(fixture, ci, stack, args.desktop) as peer:
                    return subprocess.call(command, env={**env, **peer}, cwd=WEB)
        finally:
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            signal.signal(signal.SIGINT, signal.SIG_IGN)
            if not ci.cleanup(directory, stack.children if stack else []):
                raise RuntimeError("Failed to clean up the disposable delivery stack")


if __name__ == "__main__":
    sys.exit(main())
