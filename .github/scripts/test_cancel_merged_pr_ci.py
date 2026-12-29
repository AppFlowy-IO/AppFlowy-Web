"""Run the merged-PR cancellation script against a fake Actions API."""

import json
from pathlib import Path
import subprocess
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = yaml.safe_load((ROOT / ".github/workflows/cancel_merged_pr_ci.yaml").read_text())
JOB = WORKFLOW["jobs"]["cancel"]
SCRIPT = JOB["steps"][0]["with"]["script"]
BASE = "AppFlowy-IO/AppFlowy-Web"

# Mirrors actions/github-script: the step's script is the body of an async
# function receiving github, context and core. The fake list endpoint applies
# the same event, branch and status filters as GitHub's.
HARNESS = r"""
const { script, pullRequest, runs, cancelErrors } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const listWorkflowRunsForRepo = Symbol('listWorkflowRunsForRepo');
const result = { queries: [], cancelled: [], info: [], warnings: [], failed: null };
const github = {
  rest: {
    actions: {
      listWorkflowRunsForRepo,
      cancelWorkflowRun: async ({ owner, repo, run_id }) => {
        if (`${owner}/${repo}` !== 'AppFlowy-IO/AppFlowy-Web') throw new Error(`wrong repository ${owner}/${repo}`);
        const status = cancelErrors[run_id];
        if (status) throw Object.assign(new Error(`HTTP ${status}`), { status });
        result.cancelled.push(run_id);
      },
    },
  },
  paginate: async (endpoint, { owner, repo, ...params }) => {
    if (endpoint !== listWorkflowRunsForRepo) throw new Error('unexpected endpoint');
    result.queries.push(params);
    return runs.filter((run) =>
      run.event === params.event &&
      run.head_branch === params.branch &&
      (run.listed_as || [run.status]).includes(params.status));
  },
};
const core = {
  info: (message) => result.info.push(message),
  warning: (message) => result.warnings.push(message),
  setFailed: (message) => { result.failed = message; },
};
const context = { repo: { owner: 'AppFlowy-IO', repo: 'AppFlowy-Web' }, payload: { pull_request: pullRequest } };
const AsyncFunction = (async () => {}).constructor;
new AsyncFunction('github', 'context', 'core', script)(github, context, core)
  .then(() => process.stdout.write(JSON.stringify(result)));
"""


def pull_request(ref, repo=BASE, sha="a" * 40, number=101):
    head_repo = {"full_name": repo} if repo else None
    return {"number": number, "merged": True, "head": {"ref": ref, "sha": sha, "repo": head_repo}}


def run(run_id, branch, repo=BASE, status="in_progress", event="pull_request", sha="a" * 40, **extra):
    return {
        "id": run_id, "name": f"run {run_id}", "event": event, "status": status,
        "head_branch": branch, "head_sha": sha,
        "head_repository": {"full_name": repo} if repo else None,
        # GitHub empties this link once the pull request is merged.
        "pull_requests": [],
        "html_url": f"https://github.com/{BASE}/actions/runs/{run_id}", **extra,
    }


def execute(pr, runs, cancel_errors=None):
    payload = {"script": SCRIPT, "pullRequest": pr, "runs": runs, "cancelErrors": cancel_errors or {}}
    completed = subprocess.run(["node", "-e", HARNESS], input=json.dumps(payload), text=True,
                               capture_output=True, check=True)
    return json.loads(completed.stdout)


class CancelMergedPrCiTest(unittest.TestCase):
    def test_cancels_every_queued_and_running_run_of_the_pull_request(self):
        result = execute(pull_request("feat/x"), [
            run(1, "feat/x", status="in_progress"),
            run(2, "feat/x", status="queued"),
            run(3, "feat/x", status="waiting"),
            run(4, "feat/x", status="requested"),
            run(5, "feat/x", status="pending"),
            # Moved from queued to in progress between two list requests.
            run(6, "feat/x", listed_as=["queued", "in_progress"]),
            run(7, "feat/x", status="completed"),
        ])
        self.assertEqual(sorted(result["cancelled"]), [1, 2, 3, 4, 5, 6])
        self.assertIsNone(result["failed"])
        self.assertTrue(all(query["branch"] == "feat/x" and query["event"] == "pull_request"
                            for query in result["queries"]))

    def test_leaves_the_merge_push_manual_runs_and_other_pull_requests_running(self):
        result = execute(pull_request("feat/x"), [
            run(1, "feat/x"),
            run(2, "main", event="push"),
            run(3, "feat/x", event="workflow_dispatch"),
            run(4, "feat/y"),
            # A fork pull request whose branch has the same name.
            run(5, "feat/x", repo="someone/AppFlowy-Web"),
        ])
        self.assertEqual(result["cancelled"], [1])

    def test_fork_branch_named_main_matches_only_that_fork(self):
        result = execute(pull_request("main", repo="contributor/AppFlowy-Web"), [
            run(1, "main", repo="contributor/AppFlowy-Web"),
            run(2, "main", repo="other/AppFlowy-Web"),
            run(3, "main", event="push"),
        ])
        self.assertEqual(result["cancelled"], [1])

    def test_deleted_fork_falls_back_to_the_head_commit(self):
        result = execute(pull_request("fix", repo=None, sha="b" * 40), [
            run(1, "fix", repo=None, sha="b" * 40),
            run(2, "fix", repo="other/AppFlowy-Web", sha="c" * 40),
        ])
        self.assertEqual(result["cancelled"], [1])

    def test_a_run_that_finished_meanwhile_is_not_a_failure(self):
        result = execute(pull_request("feat/x"), [run(1, "feat/x"), run(2, "feat/x")], {"1": 409})
        self.assertEqual(result["cancelled"], [2])
        self.assertIsNone(result["failed"])
        self.assertEqual(result["warnings"], [])

    def test_other_cancel_errors_fail_the_job_after_trying_every_run(self):
        result = execute(pull_request("feat/x"), [run(1, "feat/x"), run(2, "feat/x")], {"1": 500})
        self.assertEqual(result["cancelled"], [2])
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("Could not cancel 1 of 2 runs of #101", result["failed"])

    def test_nothing_to_cancel(self):
        result = execute(pull_request("feat/x"), [run(1, "feat/x", status="completed")])
        self.assertEqual(result["cancelled"], [])
        self.assertIsNone(result["failed"])
        self.assertEqual(result["info"], ["#101 has no queued or running CI."])

    def test_runs_only_for_merged_pull_requests_with_a_cancel_only_token(self):
        self.assertEqual(WORKFLOW[True], {"pull_request_target": {"types": ["closed"]}})
        self.assertEqual(JOB["if"], "github.event.pull_request.merged == true")
        self.assertEqual(WORKFLOW["permissions"], {"actions": "write"})
        # pull_request_target must never run the pull request's code or
        # interpolate its branch name into the script.
        self.assertEqual([step["uses"].split("@")[0] for step in JOB["steps"]], ["actions/github-script"])
        self.assertNotIn("${{", SCRIPT)


if __name__ == "__main__":
    unittest.main()
