"""Loopback-only OpenAI Chat Completions provider for the page-starter browser fixture.

Start with python3 playwright/support/page-context-model-recorder.py --port 52871.
Set the local AI service's OpenAI base URL to http://127.0.0.1:52871/v1 and the
Playwright APPFLOWY_E2E_MODEL_RECORDER_URL to http://127.0.0.1:52871.
"""

import argparse
import json
from collections import deque
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit


def evidence_prompt(request):
    for message in reversed(request["messages"]):
        if message.get("role") == "user":
            text = message["content"]
            if isinstance(text, list):
                text = "".join(part.get("text", "") for part in text)
            return json.loads(text)
    raise ValueError("missing user message")


def fixture_claims(prompt):
    claims = []
    for source in prompt["evidence"]["sources"]:
        if source["kind"] == "document" and "The harbor radio code is Beacon-" in source["text"]:
            claims.append({"text": source["text"], "sources": [source["alias"]]})
        if source["kind"] == "database_row":
            if "table" in source:
                columns = prompt["evidence"]["tables"][source["table"]]["columns"]
                values = (value for _, value in zip(columns, source["values"], strict=True))
            else:
                cells = json.loads(source["text"])
                values = (cell["value"] for cell in cells) if isinstance(cells, list) else cells.values()
            for value in values:
                if isinstance(value, str) and value.startswith("Transfer the cobalt barge "):
                    claims.append({"text": value, "sources": [source["alias"]]})
    return claims


class Recorder(BaseHTTPRequestHandler):
    def json_response(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 256 * 1024:
                return self.send_error(413)
            raw = self.rfile.read(size).decode("utf-8", errors="replace")
            try:
                request = json.loads(raw)
            except ValueError:
                self.server.records.append((raw, {"invalid_json": raw}))
                raise
            # Negative permission tests must also see requests a real provider would reject.
            self.server.records.append((json.dumps(request, ensure_ascii=False), request))
            prompt = evidence_prompt(request)
            claims = fixture_claims(prompt)
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.send_error(400, "Expected a page evidence completion")
        completion = {"id": "chatcmpl-page-context", "created": 0, "model": request["model"]}
        if request.get("stream"):
            content = " ".join(f"{claim['text']} [{claim['sources'][0]}]" for claim in claims)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for delta, stop in [({"role": "assistant", "content": content}, None), ({}, "stop")]:
                event = {**completion, "object": "chat.completion.chunk",
                         "choices": [{"index": 0, "delta": delta, "finish_reason": stop}]}
                self.wfile.write(("data: " + json.dumps(event) + "\n\n").encode())
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.json_response(200, {
                **completion, "object": "chat.completion",
                "choices": [{"index": 0, "finish_reason": "stop", "message": {
                    "role": "assistant", "content": json.dumps({"claims": claims})
                }}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            })

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path != "/requests":
            return self.send_error(404)
        marker = parse_qs(url.query).get("marker", [""])[0]
        if not marker:
            return self.send_error(400, "A fixture marker is required")
        self.json_response(200, {
            "requests": [request for body, request in self.server.records if marker in body]
        })


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default=52871, type=int)
    with HTTPServer(("127.0.0.1", parser.parse_args().port), Recorder) as server:
        server.records = deque(maxlen=32)
        server.serve_forever()
