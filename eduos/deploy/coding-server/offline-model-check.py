#!/usr/bin/env python3
"""SRV-03: ask the local model for one small made-up edit, check it, and report its speed.

sudo python3 offline-model-check.py [/run/edos-model/model.sock]

Prints a JSON receipt. Exit 0 pass, 1 wrong answer, 3 the model could not be reached.
"""
import http.client
import json
import socket
import sys
import time

SOURCE = "// Made-up example.\nexport const MAX_TRIES = 3;\nexport const canTry = n => n < MAX_TRIES;\n"
WANTED = SOURCE.replace("= 3", "= 5")
BODY = {
    "messages": [
        {"role": "system", "content": "You edit one file. Call the edit tool. old_string must be copied exactly from the file and appear only once in it."},
        {"role": "user", "content": f"Allow 5 tries instead of 3. Change nothing else.\n\n{SOURCE}"}],
    "tools": [{"type": "function", "function": {"name": "edit", "description": "Replace one exact piece of text in the file.",
               "parameters": {"type": "object", "properties": {"old_string": {"type": "string"}, "new_string": {"type": "string"}},
                              "required": ["old_string", "new_string"]}}}],
    "temperature": 0, "max_tokens": 300, "chat_template_kwargs": {"enable_thinking": False}}


class SocketConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.host)


def ask(path, request):
    link = SocketConnection(path, timeout=1800)
    link.request("POST", "/v1/chat/completions", json.dumps(request), {"Content-Type": "application/json", "Host": "localhost"})
    response = link.getresponse()
    return response.status, response.read()


def edited(answer):
    try:
        call = json.loads(answer["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"])
        old, new = call["old_string"], call["new_string"]
        return SOURCE.replace(old, new) if old and SOURCE.count(old) == 1 else None
    except (KeyError, IndexError, TypeError, ValueError):
        return None


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "/run/edos-model/model.sock"
    started = time.monotonic()
    try:
        status, body = ask(path, BODY)
        if status != 200:
            raise OSError(f"the model answered {status}")
        answer = json.loads(body)
    except (OSError, ValueError, http.client.HTTPException) as error:
        print(json.dumps({"status": "unavailable", "reason": str(error)}))
        return 3
    passed = edited(answer) == WANTED
    speed = answer.get("timings", {})
    print(json.dumps({"status": "pass" if passed else "fail", "seconds": round(time.monotonic() - started, 1),
                      "read_tokens_per_second": round(speed.get("prompt_per_second", 0), 1),
                      "write_tokens_per_second": round(speed.get("predicted_per_second", 0), 1)}))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
