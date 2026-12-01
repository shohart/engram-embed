import importlib.util
import io
import json
import os
import pathlib
import unittest
from unittest.mock import patch

TOOLS_PATH = pathlib.Path(__file__).parents[1] / "tools.py"
spec = importlib.util.spec_from_file_location("engram_tools_under_test", TOOLS_PATH)
tools = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(tools)


class FakeProcess:
    def __init__(self, responses):
        self.stdin = io.StringIO()
        read_fd, write_fd = os.pipe()
        payload = "".join(json.dumps(r) + "\n" for r in responses).encode("utf-8")
        os.write(write_fd, payload)
        os.close(write_fd)
        self.stdout = os.fdopen(read_fd, "rb")

    def close(self):
        self.stdout.close()


class EngramRegressionTests(unittest.TestCase):
    def test_mcp_call_skips_late_response_with_wrong_jsonrpc_id(self):
        proc = FakeProcess([
            {"jsonrpc": "2.0", "id": 1, "result": {"content": [{"text": json.dumps({"data": "stale"})}]}},
            {"jsonrpc": "2.0", "id": 2, "result": {"content": [{"text": json.dumps({"data": "current"})}]}},
        ])
        with patch.object(tools, "_get_mcp", return_value=proc), patch(
            "select.select", return_value=([proc.stdout], [], [])
        ):
            tools._request_id = 1
            result = tools._mcp_call("stats", {}, timeout=1)
        self.assertEqual(result, {"data": "current"})

    def test_mem_search_normalizes_data_memories(self):
        payload = {
            "data": {"memories": [{"id": "a39d5a36-2adb-48ec-b77d-2603af7af316", "content": "found", "timestamp": "now"}]}
        }
        with patch.object(tools, "_mcp_call", return_value=payload):
            result = json.loads(tools.mem_search({"query": "diagnostic summary"}))
        self.assertEqual(result[0]["id"], "a39d5a36-2adb-48ec-b77d-2603af7af316")

    def test_mem_get_observation_matches_string_id_in_memories(self):
        memory_id = "a39d5a36-2adb-48ec-b77d-2603af7af316"
        payload = {"data": {"memories": [{"id": memory_id, "content": "full summary", "timestamp": "now"}]}}
        with patch.object(tools, "_mcp_call", return_value=payload):
            result = json.loads(tools.mem_get_observation({"id": memory_id}))
        self.assertEqual(result["id"], memory_id)
        self.assertEqual(result["content"], "full summary")

    def test_mcp_call_default_timeout_is_180_seconds(self):
        self.assertEqual(tools._mcp_call.__defaults__[0], 180.0)


if __name__ == "__main__":
    unittest.main()
