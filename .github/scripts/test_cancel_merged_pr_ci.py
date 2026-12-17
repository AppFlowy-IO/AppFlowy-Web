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
MERGE_SHA = "f" * 40

# Mirrors actions/github-script: the step's script is the body of an async
# function receiving github, context and core. The fake list endpoint applies
# the same event, branch and status filters as GitHub's.
HARNESS = r"""
const { script, mergeSha, prs, runs, cancelErrors } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const listWorkflowRunsForRepo = Symbol('listWorkflowRunsForRepo');
const listPullRequestsAssociatedWithCommit = Symbol('listPullRequestsAssociatedWithCommit');
const result = { lookups: [], queries: [], cancelled: [], info: [], warnings: [], failed: null, delays: [] };
const setTimeout = (resolve, delay) => { result.delays.push(delay); resolve(); };
const github = {
  rest: {
    repos: { listPullRequestsAssociatedWithCommit },
    actions: {
      listWorkflowRunsForRepo,
      getWorkflowRun: async ({ run_id }) => {
        const run = runs.find(candidate => candidate.id === run_id);
        return { data: { status: run.current_status ?? run.status } };
      },
      cancelWorkflowRun: async ({ owner, repo, run_id }) => {
        if (`${owner}/${repo}` !== 'AppFlowy-IO/AppFlowy-Web') throw new Error(`wrong repository ${owner}/${repo}`);
        const error = cancelErrors[run_id];
        const status = Array.isArray(error) ? error.shift() : error;
        if (status) throw Object.assign(new Error(`HTTP ${status}`), { status });
        result.cancelled.push(run_id);
      },
    },
  },
  paginate: async (endpoint, { owner, repo, ...params }) => {
    if (`${owner}/${repo}` !== 'AppFlowy-IO/AppFlowy-Web') throw new Error('wrong repository');
    if (endpoint === listPullRequestsAssociatedWithCommit) {
      result.lookups.push(params.commit_sha);
      return prs.filter(pr => !pr.delayed || result.delays.length);
    }
    if (endpoint !== listWorkflowRunsForRepo) throw new Error('unexpected endpoint');
    result.queries.push(params);
    return runs.filter((run) =>
      (!run.delayed || result.delays.length) &&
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
const context = { repo: { owner: 'AppFlowy-IO', repo: 'AppFlowy-Web' }, sha: mergeSha, ref: 'refs/heads/main' };
const AsyncFunction = (async () => {}).constructor;
new AsyncFunction('github', 'context', 'core', 'setTimeout', script)(github, context, core, setTimeout)
  .then(() => process.stdout.write(JSON.stringify(result)));
"""


def pull_request(ref, repo=BASE, sha="a" * 40, number=101, **extra):
    head_repo = {"full_name": repo} if repo else None
    return {
        "number": number, "base": {"ref": "main"}, "merge_commit_sha": MERGE_SHA,
        "created_at": "2026-12-15T15:00:00Z", "merged_at": "2026-12-17T11:29:18Z",
        "head": {"ref": ref, "sha": sha, "repo": head_repo}, **extra,
    }


def run(run_id, branch, repo=BASE, status="in_progress", event="pull_request", sha="a" * 40, **extra):
    return {
        "id": run_id, "name": f"run {run_id}", "event": event, "status": status,
        "head_branch": branch, "head_sha": sha,
        "created_at": "2026-12-17T11:29:16Z",
        "head_repository": {"full_name": repo} if repo else None,
        # GitHub empties this link once the pull request is merged.
        "pull_requests": [],
        "html_url": f"https://github.com/{BASE}/actions/runs/{run_id}", **extra,
    }


def execute(pr, runs, cancel_errors=None):
    payload = {"script": SCRIPT, "mergeSha": MERGE_SHA, "prs": pr if isinstance(pr, list) else [pr],
               "runs": runs, "cancelErrors": cancel_errors or {}}
    completed = subprocess.run(["node", "-e", HARNESS], input=json.dumps(payload), text=True,
                               capture_output=True, check=True, timeout=5)
    return json.loads(completed.stdout)


class CancelMergedPrCiTest(unittest.TestCase):
    def test_direct_push_or_unrelated_merge_does_not_list_runs(self):
        result = execute([
            pull_request("feat/x", merged_at=None),
            pull_request("feat/x", merge_commit_sha="b" * 40),
            pull_request("feat/x", base={"ref": "develop"}),
        ], [run(1, "feat/x")])
        self.assertEqual(result["lookups"], [MERGE_SHA, MERGE_SHA])
        self.assertEqual(result["queries"], [])
        self.assertEqual(result["cancelled"], [])

    def test_merge_becomes_visible_after_the_push(self):
        result = execute([pull_request("other", merged_at=None), pull_request("feat/x", delayed=True)],
                         [run(1, "other"), run(2, "feat/x")])
        self.assertEqual(result["lookups"], [MERGE_SHA, MERGE_SHA])
        self.assertEqual(result["cancelled"], [2])

    def test_immediate_merge_catches_late_ready_for_review_runs_once(self):
        result = execute(pull_request("feat/x"), [
            run(1, "feat/x"),
            run(2, "feat/x", delayed=True, status="queued", created_at="2026-12-17T11:29:20Z"),
            run(3, "feat/x", status="requested"),
        ], {"3": [409, None]})
        self.assertEqual(result["delays"], [10000])
        self.assertEqual(result["lookups"], [MERGE_SHA])
        self.assertEqual(sorted(result["cancelled"]), [1, 2, 3])

    def test_reused_branch_and_other_pr_links_are_protected(self):
        result = execute(pull_request("feat/x"), [
            run(1, "feat/x", sha="b" * 40),  # older revision of this PR
            run(2, "feat/x", sha="c" * 40, created_at="2026-12-17T11:29:22Z"),
            run(3, "feat/x", sha="d" * 40, created_at="2026-12-10T11:29:18Z"),
            run(4, "feat/x", pull_requests=[{"number": 102}]),
            run(5, "feat/x", created_at="2026-12-10T11:29:18Z"),
        ])
        self.assertEqual(result["cancelled"], [1])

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
            run(6, "feat/x", event="schedule"),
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
            run(3, "fix", repo=None, sha="c" * 40),
            run(4, "fix", repo="other/AppFlowy-Web", sha="b" * 40),
        ])
        self.assertEqual(result["cancelled"], [1])

    def test_a_run_that_finished_meanwhile_is_not_a_failure(self):
        result = execute(pull_request("feat/x"), [
            run(1, "feat/x", current_status="completed"), run(2, "feat/x"),
        ], {"1": 409})
        self.assertEqual(result["cancelled"], [2])
        self.assertIsNone(result["failed"])
        self.assertEqual(result["warnings"], [])

    def test_reports_a_run_that_still_rejects_cancellation_after_retry(self):
        result = execute(pull_request("feat/x"), [run(1, "feat/x", status="queued")], {"1": 409})
        self.assertIn("Could not cancel 1 of 1 runs of #101", result["failed"])
        self.assertEqual(len(result["warnings"]), 1)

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

    def test_runs_on_updates_to_pr_base_branches_with_minimal_permissions(self):
        web_ci = yaml.safe_load((ROOT / ".github/workflows/web_ci.yaml").read_text())
        self.assertEqual(WORKFLOW[True], {"push": {"branches": web_ci[True]["pull_request"]["branches"]}})
        self.assertEqual(JOB["if"], "github.event.created == false && github.event.deleted == false "
                                    "&& github.event.forced == false")
        self.assertEqual(WORKFLOW["permissions"], {"actions": "write", "pull-requests": "read"})
        # Never execute PR code or interpolate untrusted values into the script.
        self.assertEqual([step["uses"].split("@")[0] for step in JOB["steps"]], ["actions/github-script"])
        self.assertNotIn("${{", SCRIPT)


if __name__ == "__main__":
    unittest.main()
