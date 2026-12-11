"""Check the provider wire formats used by the Page ABC chat scenarios."""
import importlib.util
import json
import threading
import unittest
from collections import deque
from http.server import HTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen


spec = importlib.util.spec_from_file_location("page_recorder", Path(__file__).with_name("page-context-model-recorder.py"))
recorder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recorder)


class PageContextRecorderTest(unittest.TestCase):
    def setUp(self):
        server = HTTPServer(("127.0.0.1", 0), recorder.Recorder)
        server.records = deque(maxlen=32)
        self.origin = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def complete(self, stream):
        prompt = {"question": "What is the code?", "evidence": {"sources": [{
            "kind": "document", "alias": "D1", "text": "The harbor radio code is Beacon-42."
        }]}}
        body = {"model": "page-test", "stream": stream, "messages": [{"role": "user", "content": json.dumps(prompt)}]}
        return urlopen(Request(self.origin + "/v1/chat/completions", data=json.dumps(body).encode(),
                               headers={"Content-Type": "application/json"}), timeout=3)

    def test_shared_completion_streams_cited_text_and_finishes(self):
        with self.complete(True) as response:
            self.assertEqual(response.getheader("Content-Type"), "text/event-stream")
            events = response.read().decode().strip().split("\n\n")
        self.assertEqual(events[-1], "data: [DONE]")
        first, last = [json.loads(event.removeprefix("data: ")) for event in events[:-1]]
        self.assertEqual(first["choices"][0]["delta"]["content"], "The harbor radio code is Beacon-42. [D1]")
        self.assertEqual(last["choices"][0]["finish_reason"], "stop")
        with urlopen(self.origin + "/requests?marker=Beacon-42", timeout=3) as recorded:
            self.assertEqual(len(json.load(recorded)["requests"]), 1)

    def test_table_columns_apply_to_each_row_and_preserve_its_citation(self):
        evidence = {"tables": [{"columns": ["Done", "Name", "Name"]}], "sources": [
            {"kind": "database_row", "alias": "R1", "table": 0, "values": [False, "Unrelated task", "Another"]},
            {"kind": "database_row", "alias": "R2", "table": 0, "values": [True, "Transfer the cobalt barge tonight", "Another"]},
        ]}
        self.assertEqual(recorder.fixture_claims({"evidence": evidence}), [
            {"text": "Transfer the cobalt barge tonight", "sources": ["R2"]},
        ])

    def test_rejected_completion_is_recorded_including_system_and_tool_inputs(self):
        body = {"model": "page-test", "messages": [
            {"role": "system", "content": "Hidden-system-marker"},
            {"role": "user", "content": "ordinary unstructured message"},
        ], "tools": [{"description": "Hidden-tool-marker"}]}
        call = Request(self.origin + "/v1/chat/completions", data=json.dumps(body).encode(),
                       headers={"Content-Type": "application/json"})
        with self.assertRaises(HTTPError) as rejected:
            urlopen(call, timeout=3)
        self.assertEqual(rejected.exception.code, 400)
        for marker in ["Hidden-system-marker", "Hidden-tool-marker", "unstructured"]:
            with urlopen(self.origin + "/requests?marker=" + marker, timeout=3) as response:
                self.assertEqual(json.load(response)["requests"], [body])

    def test_nonstreaming_completion_retains_structured_claims(self):
        with self.complete(False) as response:
            self.assertEqual(response.getheader("Content-Type"), "application/json")
            answer = json.load(response)["choices"][0]["message"]
        self.assertEqual(json.loads(answer["content"])["claims"], [
            {"text": "The harbor radio code is Beacon-42.", "sources": ["D1"]}
        ])


if __name__ == "__main__":
    unittest.main()
