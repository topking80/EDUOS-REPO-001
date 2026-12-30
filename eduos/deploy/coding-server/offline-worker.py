#!/usr/bin/env python3
"""SRV-04: one small coding job, done by the local model with no network.

  offline-worker.py run JOB.json --queue DIR   run by the person who owns the checkout, without sudo
  offline-worker.py recover JOB.json --queue DIR --receipt SHA256   retry only the queue write
  offline-worker.py work                       run by edos-agent.service only

"run" checks the job against the queue, hands the service a copy of the approved commit, and checks what comes back.
"work" lets the model edit only the named files, and keeps a change only when the job's test and the unit tests agree.
Nothing here uploads or merges. Exit 0 ready for review, 1 needs help, 2 refused before starting, 3 unavailable.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys

HERE = Path(__file__).resolve().parent
TRIES = 3
MAX_BYTES = 16_000  # all named files together: the model reads about 8,000 tokens at a time
TEST_SECONDS = 600
UNIT_SECONDS = 3600
EDITABLE = re.compile(r"eduos/(src|public/app)/([A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.(js|css)")
TEST = re.compile(r"eduos/test/[A-Za-z0-9_.-]+\.test\.js")
# Sign-in, permissions, database, health, safety, money and outside services belong to stronger reviewers.
OFF_LIMITS_PATH = re.compile(
    r"auth|session|csrf|csp|cookie|sign-?in|login|\bsso\b|\bmfa\b|password|token|secret|credential|crypt|\bkem\b|role|permission|access"
    r"|privacy|consent|guardian|health|nurse|medical|clinic|immuni|counselor|intervention|wellness|wellbeing|safety|\bsro\b|threat"
    r"|incident|discipline|audit|/db\.js|config|server|middleware|limit|\brls\b|tenant|scan|location|gps|media|retention|legal|\bholds?\b"
    r"|payment|commerce|webhook|egress|provider|redact|sanitize|federation|integrations|sports-adapters|notify|push|/sw\.js", re.I)
OFF_LIMITS_CODE = re.compile(
    r"\.query\s*\(|child_process|process\s*\.\s*env|\b(require(Session|Role|Csrf)|withTenant\w*|csrf\w*|password|createHmac|createHash"
    r"|timingSafeEqual|health|nurse|medical|eval|localStorage|getUserMedia|geolocation)\b", re.I)
SYSTEM = ("You edit files in an existing JavaScript project. Make the smallest change that does the task and nothing else. "
          "Call the edit tool. old_string must be copied exactly from the file, be as short as possible, and appear only once in the file.")
TOOLS = [{"type": "function", "function": {
    "name": "edit", "description": "Replace one exact piece of text in a file.",
    "parameters": {"type": "object", "properties": {name: {"type": "string"} for name in ("file_path", "old_string", "new_string")},
                   "required": ["file_path", "old_string", "new_string"]}}}]
# Fixed and local: no personal settings, hooks, prompts or transports other than files.
GIT_ENV = {"PATH": os.environ.get("PATH", os.defpath), "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
           "GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "file",
           "GIT_AUTHOR_NAME": "EdOS offline agent", "GIT_AUTHOR_EMAIL": "offline-agent@example.invalid",
           "GIT_COMMITTER_NAME": "EdOS offline agent", "GIT_COMMITTER_EMAIL": "offline-agent@example.invalid"}


class Refused(Exception):
    """The job may not run."""


class Unavailable(Exception):
    """Something needed was missing, or the result can't be trusted."""


def git(repo, *args):
    done = subprocess.run(["git", "--no-replace-objects", "-C", str(repo), *args], env=GIT_ENV, capture_output=True, text=True)
    if done.returncode:
        raise Unavailable(f"git {args[0]}: {done.stderr.strip()[-300:]}")
    return done.stdout


def check_job(job):
    if not isinstance(job, dict) or set(job) != {"task", "files", "instruction", "test"}:
        raise Refused("a job has exactly: task, files, instruction, test")
    files = job["files"]
    if not isinstance(files, list) or not 1 <= len(files) <= 3 or not all(isinstance(f, str) for f in files) or len(set(files)) != len(files):
        raise Refused("files must name 1 to 3 different files")
    for file in files:
        if not EDITABLE.fullmatch(file) or OFF_LIMITS_PATH.search(file):
            raise Refused(f"{file} is off limits to the offline agent")
    if not isinstance(job["test"], str) or not TEST.fullmatch(job["test"]):
        raise Refused("test must be one eduos/test/*.test.js file")
    if not isinstance(job["instruction"], str) or not 1 <= len(job["instruction"].strip()) <= 2000:
        raise Refused("instruction must be 1 to 2,000 characters")
    if not isinstance(job["task"], str):
        raise Refused("task must be a roadmap ID")


def check_code(sources):
    for file, text in sources.items():
        found = OFF_LIMITS_CODE.search(text)
        if found:
            raise Refused(f"{file} would contain {found.group()!r}, which is off limits to the offline agent")
    if sum(len(text.encode()) for text in sources.values()) > MAX_BYTES:
        raise Refused(f"the files are over {MAX_BYTES:,} bytes together, too much for the local model")


# --- work: inside the sandbox -------------------------------------------------------------------------------------------

def empty(directory):
    for path in directory.iterdir():
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)
        else:
            path.unlink()


def edited(sources, message):
    """The files after the model's edits, or a ValueError the model can act on."""
    calls = message.get("tool_calls") or []
    if not calls:
        raise ValueError("you must call the edit tool")
    result = dict(sources)
    for call in calls:
        try:
            edit = json.loads(call["function"]["arguments"])
            file, old, new = edit["file_path"], edit["old_string"], edit["new_string"]
            if not all(isinstance(value, str) for value in (file, old, new)):
                raise TypeError("every value must be text")
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"bad edit call: {error}") from None
        if file not in result:
            raise ValueError(f"you may only edit {', '.join(result)}")
        count = result[file].count(old) if old.strip() else 0
        if count != 1:
            raise ValueError(f"old_string appears {count} times in {file}; it must be copied exactly and appear once")
        result[file] = result[file].replace(old, new)
    if result == sources:
        raise ValueError("the edit changed nothing")
    try:
        check_code(result)
    except Refused as error:
        raise ValueError(str(error)) from None
    return result


def failures(text):
    """The few lines of a test report that say what went wrong."""
    lines = [line.strip() for line in text.splitlines() if re.search(r"not ok|error:|expected|actual|SyntaxError|TypeError|ReferenceError", line)]
    return "\n".join(lines)[:900] or "the test did not finish"


def run_tests(repo, tests, report):
    home = repo.parent / "home"
    home.mkdir(exist_ok=True)
    with subprocess.Popen(["node", "--test", "--test-reporter=tap", *(test.removeprefix("eduos/") for test in tests)], cwd=repo / "eduos",
                          env={"PATH": GIT_ENV["PATH"], "HOME": str(home)}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors="replace", start_new_session=True) as process:
        try:
            output, _ = process.communicate(timeout=TEST_SECONDS)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            output, _ = process.communicate()
    report.write(output)
    # Node exits successfully for skipped or todo tests too; that is not proof.
    counts = {key: int(value) for key, value in re.findall(
        r"^# (tests|pass|fail|cancelled|skipped|todo) ([0-9]+)$", "\n".join(output.splitlines()[-9:]), re.M)}
    if len(counts) != 6 or not counts["tests"] or counts["cancelled"] or (
            counts["tests"] != sum(counts[key] for key in ("pass", "fail", "cancelled", "skipped", "todo"))):
        return "unavailable", output
    if process.returncode == 1 and counts["fail"]:
        return "fail", output
    if counts["skipped"] or counts["todo"]:
        return "skip", output
    if process.returncode == 0 and counts["pass"] == counts["tests"]:
        return "pass", output
    return "unavailable", output


def run_unit(repo, report):
    done = subprocess.run([sys.executable, str(HERE / "offline-unit.py"), "--timeout-seconds", str(UNIT_SECONDS)], cwd=repo,
                          capture_output=True, text=True, errors="replace")
    report.write(done.stderr + done.stdout)
    try:
        return json.loads(done.stdout)["outcome"], done.stderr + done.stdout
    except (KeyError, TypeError, ValueError):
        raise Unavailable("the unit test runner gave no receipt; see the report") from None


def failed(output):
    """Failed test names, and the test files they are in."""
    names = set(re.findall(r"^\s*not ok \d+ - (.+?)\s*$", output, re.M))
    return names, sorted(set(re.findall(r"^\s*location: '.*/(eduos/test/[A-Za-z0-9_.-]+\.test\.js):\d+:\d+'", output, re.M)))


def blame(repo, job, output, report):
    """Failures the change caused. A slow machine can miss a test's time limit, or a test may have failed all along."""
    names, files = failed(output)
    if not files:
        raise ValueError(failures(output))
    outcome, alone = run_tests(repo, files, report)
    if outcome == "fail":
        git(repo, "checkout", "-q", "--detach", job["base"])
        before_outcome, before_output = run_tests(repo, files, report)
        git(repo, "checkout", "-q", job["branch"])
        if before_outcome not in ("pass", "fail"):
            raise Unavailable("the baseline tests did not produce reliable evidence")
        before = failed(before_output)[0]
        if not failed(alone)[0] or failed(alone)[0] - before:
            raise ValueError(failures(alone))
    elif outcome != "pass":
        raise Unavailable("the targeted tests did not produce reliable evidence")
    return "unit tests that failed, but not because of this change: " + "; ".join(sorted(names))[:600]


def ask_model(socket_path, messages, temperature):
    spec = importlib.util.spec_from_file_location("model_check", HERE / "offline-model-check.py")
    client = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(client)
    status, body = client.ask(socket_path, {"messages": messages, "tools": TOOLS, "temperature": temperature, "max_tokens": 900,
                                            "chat_template_kwargs": {"enable_thinking": False}})
    if status == 400:
        raise ValueError("the job no longer fits in the model's memory")
    if status != 200:
        raise Unavailable(f"the model answered {status}")
    message = json.loads(body)["choices"][0]["message"]
    message.pop("reasoning_content", None)
    return message


def attempt(state, job, socket_path, report):
    repo = state / "repo"
    git(repo, "checkout", "-q", "-b", job["branch"], job["base"])
    sources = {file: (repo / file).read_text(encoding="utf-8") for file in job["files"]}
    baseline, _ = run_tests(repo, [job["test"]], report)
    if baseline == "pass":
        return {"outcome": "needs_help", "tries": 0, "reason": "the job's test already passes, so it would prove nothing"}
    if baseline == "skip":
        return {"outcome": "needs_help", "tries": 0, "reason": "the job's test was skipped or todo, so it would prove nothing"}
    if baseline != "fail":
        raise Unavailable("the job's test did not produce a reliable failing result")
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "\n\n".join(
        [f"File {file}:\n```\n{text}```" for file, text in sources.items()] + [f"Task: {job['instruction']}"])}]
    reason = ""
    for number in range(1, TRIES + 1):
        try:
            message = ask_model(socket_path, messages, 0 if number == 1 else 0.4)
        except ValueError as error:
            return {"outcome": "needs_help", "tries": number, "reason": str(error)}
        try:
            for file, text in edited(sources, message).items():
                (repo / file).write_text(text, encoding="utf-8")
            proof, output = run_tests(repo, [job["test"]], report)
            if proof == "skip":
                raise ValueError("the proof test was skipped or todo; it must run and pass")
            if proof == "unavailable":
                raise Unavailable("the proof test did not produce reliable evidence")
            if proof != "pass":
                raise ValueError(failures(output))
            git(repo, "add", "--", *job["files"])
            git(repo, "commit", "-q", "-m", f"{job['task']}: {job['instruction'].strip().splitlines()[0][:60]}\n\n"
                "Written by the offline coding agent. Not reviewed.")
            unit, output = run_unit(repo, report)
            if unit == "unavailable":
                raise Unavailable("the unit tests could not run; see the report")
            note = {}
            if unit == "fail":
                # Not a pass either: the queue keeps such a job incomplete.
                unit, note = "unavailable", {"note": blame(repo, job, output, report)}
            commit = git(repo, "rev-parse", "HEAD").strip()
            git(repo, "bundle", "create", "-q", str(state / "out" / "change.bundle"), job["branch"], f"^{job['base']}")
            return {"outcome": "ready_for_review", "tries": number, "commit": commit, "checks": {"proof": "pass", "unit": unit}, **note}
        except ValueError as error:
            reason = str(error)
        git(repo, "reset", "-q", "--hard", job["base"])
        hint = f"That did not work, and the files were restored:\n{reason}\nCall the edit tool again with a corrected change."
        calls = message.get("tool_calls") or []
        messages += [message, *([{"role": "tool", "tool_call_id": call.get("id", "1"), "content": hint} for call in calls]
                                or [{"role": "user", "content": hint}])]
    return {"outcome": "needs_help", "tries": TRIES, "reason": reason}


def work(args):
    empty(args.state)
    out = args.state / "out"
    out.mkdir()
    job = json.loads((args.spool / "job.json").read_text(encoding="utf-8"))
    with (out / "report.tap").open("w", encoding="utf-8") as report:
        try:
            shutil.copytree(args.spool / "repo", args.state / "repo", symlinks=True)
            result = attempt(args.state, job, str(args.socket), report)
        except (Unavailable, OSError, KeyError, IndexError, TypeError, ValueError) as error:
            result = {"outcome": "unavailable", "reason": str(error) or type(error).__name__}
    (out / "result.json").write_text(json.dumps({"id": job["id"], **result}), encoding="utf-8")
    return 0


# --- run: outside the sandbox -------------------------------------------------------------------------------------------

def queue(args, *command):
    done = subprocess.run([sys.executable, str(HERE / "offline-queue.py"), str(args.queue), *command], capture_output=True, text=True)
    if done.returncode:
        raise Refused(done.stderr.strip())
    return json.loads(done.stdout)


def prepare(args, job):
    record = queue(args, "list")["tasks"].get(job["task"])
    if not record:
        raise Refused(f"{job['task']} is not in the queue; enqueue it first")
    base, branch, repo = record["base"], record["branch"], args.repository
    if record["state"] == "passed" or git(repo, "for-each-ref", f"refs/heads/{branch}"):
        raise Refused(f"{job['task']} already has a result on {branch}")
    sources = {}
    for file in (*job["files"], job["test"]):
        entry = git(repo, "ls-tree", base, "--", file).split()
        if not entry or entry[0] not in ("100644", "100755"):
            raise Refused(f"{file} is not a file in the approved commit")
        if file != job["test"]:
            sources[file] = git(repo, "show", f"{base}:{file}")
    check_code(sources)
    packages = repo / "eduos" / "node_modules"
    if not packages.is_dir():
        raise Refused("eduos/node_modules is missing; run npm ci there first")
    if git(repo, "diff", "--name-only", base, "--", "eduos/package-lock.json"):
        raise Refused("the checkout's package-lock.json differs from the approved commit's, so its node_modules may too")

    copy = args.spool / "repo"
    if copy.exists():
        shutil.rmtree(copy)
    git(args.spool, "init", "-q", str(copy))
    # One commit deep, with nothing else from the checkout: no other branches, settings or remotes.
    git(copy, "fetch", "-q", "--depth", "1", "--no-tags", "--upload-pack", "git -c uploadpack.allowAnySHA1InWant=true upload-pack",
        repo.as_uri(), base)
    git(copy, "checkout", "-q", "--detach", base)
    shutil.copytree(packages, copy / "eduos" / "node_modules", symlinks=True)
    handed = {**job, "base": base, "branch": branch, "id": secrets.token_hex(16)}
    (args.spool / "job.json").write_text(json.dumps(handed), encoding="utf-8")
    return {**handed, "prior": record["attempts"]}


def received(path, limit):
    """Bytes the worker left. It is not trusted, so links and huge files are refused."""
    if path.parent.is_symlink():
        raise Unavailable("the worker's output folder is a link")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise Unavailable(f"{path.name} is too large")
    return data


def validate_candidate(args, job, result):
    """Recheck the same approved base, paths and modes on import and recovery."""
    repo, commit, checks = args.repository, result["commit"], result["checks"]
    if not re.fullmatch(r"[0-9a-f]{40}", str(commit)) or checks not in [{"proof": "pass", "unit": unit} for unit in ("pass", "skip", "unavailable")]:
        raise Unavailable("the worker's result is not valid")
    if git(repo, "rev-list", "--parents", "-n", "1", commit).split() != [commit, job["base"]]:
        raise Unavailable("the worker's commit is not one step from the approved commit")
    changes = git(repo, "diff-tree", "-r", "-z", "--raw", "--no-renames", job["base"], commit).split("\0")[:-1]
    if not changes:
        raise Unavailable("empty candidate")
    for meta, file in zip(changes[::2], changes[1::2]):
        old_mode, new_mode, _, _, kind = meta.lstrip(":").split()
        if file not in job["files"] or kind != "M" or old_mode != new_mode:
            raise Unavailable(f"the worker changed {file}, which is outside the job")
    check_code({file: git(repo, "show", f"{commit}:{file}") for file in job["files"]})


def save_new(path, content):
    with path.open("xb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    for directory in (path.parent, path.parent.parent):
        fd = os.open(directory, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def digest(content):
    return hashlib.sha256(content).hexdigest()


def encoded(value):
    return json.dumps(value, sort_keys=True).encode()


def acknowledge(args, ticket, report):
    ref = "refs/heads/" + ticket["branch"]
    if git(args.repository, "for-each-ref", "--format=%(refname) %(objectname) %(symref)", ref).rstrip() != f"{ref} {ticket['commit']}":
        raise Refused("candidate ref changed")
    data = queue(args, "record", ticket["task"], ticket["commit"], "--evidence", str(report),
                 "--expected-binding", ticket["binding"],
                 *(f"--check={name}={value}" for name, value in ticket["checks"].items()))
    return data["tasks"][ticket["task"]]["state"]


def recover(args, job):
    # Only use the operator's saved pin. Never reconstruct evidence from sandbox output.
    pin = args.receipt
    if not re.fullmatch(r"[0-9a-f]{64}", pin):
        raise Refused("expected the original recovery digest")
    reports = args.queue / "reports"
    raw = received(reports / (pin + ".json"), 100_000)
    if digest(raw) != pin:
        raise Refused("recovery receipt changed")
    ticket = json.loads(raw)
    if (not isinstance(ticket, dict) or ticket.get("job") != digest(encoded(job)) or ticket.get("files") != job["files"]
            or ticket.get("task") != job["task"] or not re.fullmatch(r"[0-9a-f]{32}", str(ticket.get("id")))):
        raise Refused("wrong recovery job")
    record = queue(args, "list")["tasks"].get(job["task"])
    if not record or any(record[key] != ticket.get(key) for key in ("base", "branch")):
        raise Refused("queue scope changed")
    validate_candidate(args, {**job, "base": record["base"]}, ticket)
    report = reports / (ticket["id"] + ".tap")
    if digest(received(report, 16 * 1024 * 1024)) != ticket["evidence_sha256"]:
        raise Refused("original report changed")
    state = acknowledge(args, ticket, report)
    return {"task": job["task"], "commit": ticket["commit"], "branch": ticket["branch"],
            "checks": ticket["checks"], "queue_state": state, "outcome": "record_acknowledged"}



def collect(args, job):
    out = args.state / "out"
    receipt = {"task": job["task"], "branch": job["branch"], "outcome": "unavailable"}
    try:
        result = json.loads(received(out / "result.json", 100_000))
        if result.get("id") != job["id"]:
            raise Unavailable("the result belongs to an earlier job")
        reports = args.queue / "reports"
        reports.mkdir(mode=0o700, exist_ok=True)
        if reports.is_symlink():
            raise Refused("reports directory is a link")
        report = reports / (job["id"] + ".tap")
        content = received(out / "report.tap", 16 * 1024 * 1024)
        save_new(report, content)
        receipt.update(tries=result.get("tries"), report=str(report))
        if result["outcome"] != "ready_for_review":
            outcome = "needs_help" if result["outcome"] == "needs_help" else "unavailable"
            return {**receipt, "outcome": outcome, "reason": str(result.get("reason"))[:1000]}
        bundle = args.spool / "change.bundle"
        bundle.write_bytes(received(out / "change.bundle", 16 * 1024 * 1024))
        if not content:
            raise Unavailable("empty worker report")
        repo = args.repository
        git(repo, "-c", "fetch.fsckObjects=true", "fetch", "-q", "--no-tags", "--no-write-fetch-head", str(bundle), f"refs/heads/{job['branch']}")
        validate_candidate(args, job, result)
        attempt = {"commit": result["commit"], "checks": result["checks"], "evidence_sha256": digest(content)}
        binding = [job["task"], job["base"], job["branch"], job["prior"], attempt]
        original = {key: job[key] for key in ("task", "instruction", "test", "files")}
        ticket = {**attempt, "job": digest(encoded(original)), "binding": digest(encoded(binding)),
                  **{key: job[key] for key in ("task", "base", "branch", "id", "files")}}
        pin = digest(encoded(ticket))
        save_new(reports / (pin + ".json"), encoded(ticket))
        receipt.update(recovery=pin)
        print("Recovery SHA256:", pin, file=sys.stderr, flush=True)
        git(repo, "update-ref", f"refs/heads/{job['branch']}", result["commit"], "0" * 40)
        receipt.update(commit=result["commit"], checks=result["checks"])
        if "note" in result:
            receipt["note"] = str(result["note"])[:1000]
        acknowledge(args, ticket, report)
        return {**receipt, "outcome": "ready_for_review"}
    except FileNotFoundError:
        return {**receipt, "reason": "the worker stopped before it finished; see: journalctl -u edos-agent"}
    except (Unavailable, Refused, OSError, KeyError, TypeError, AttributeError, ValueError) as error:
        return {**receipt, "reason": str(error) or type(error).__name__}


def run(args):
    if args.queue.is_symlink():
        raise Refused("queue directory is a link")
    for name in ("repository", "queue", "spool"):
        setattr(args, name, getattr(args, name).resolve(strict=True))
    if args.repository.stat().st_uid != os.geteuid():
        raise Refused("run this as the owner of the checkout, without sudo")
    if Path(git(args.repository, "rev-parse", "--show-toplevel").strip()).resolve() != args.repository:
        raise Refused("--repository must be the top of the checkout")
    job = json.loads(args.job.read_text(encoding="utf-8"))
    check_job(job)
    try:
        fd = os.open(args.spool / ".lock", os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o666)
    except OSError as error:
        raise Refused(f"cannot safely open spool/.lock: {error.strerror}") from error
    with os.fdopen(fd, "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("another job is running; stop it with: sudo systemctl stop edos-agent") from None
        if args.command == "recover":
            print(json.dumps(recover(args, job), sort_keys=True))
            return 0
        args.state = args.state.resolve(strict=True)
        job = prepare(args, job)
        # Returns when the job ends. Its own result says how it went.
        subprocess.run(["sudo", "systemctl", "start", "edos-agent"], stdout=sys.stderr)
        receipt = collect(args, job)
    print(json.dumps(receipt, sort_keys=True))
    return {"ready_for_review": 0, "needs_help": 1}.get(receipt["outcome"], 3)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    runner, inside = commands.add_parser("run"), commands.add_parser("work")
    recovery = commands.add_parser("recover")
    recovery.add_argument("--receipt", required=True)
    for command in (runner, inside, recovery):
        command.add_argument("--spool", type=Path, default=Path("/var/spool/edos-agent"))
    for command in (runner, inside):
        command.add_argument("--state", type=Path, default=Path("/var/lib/edos-agent"))
    for command in (runner, recovery):
        command.add_argument("job", type=Path)
        command.add_argument("--queue", type=Path, required=True)
        command.add_argument("--repository", type=Path, default=Path("."))
    inside.add_argument("--socket", type=Path, default=Path("/run/edos-model/model.sock"))
    args = parser.parse_args()
    if args.command == "work":
        return work(args)
    try:
        return run(args)
    except (Refused, Unavailable, OSError, ValueError, KeyError, TypeError) as error:
        print(f"refused: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
