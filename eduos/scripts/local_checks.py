"""Manual Linux development checks. Run from a trusted checkout."""
import argparse
import fcntl
import math
import os
import re
from pathlib import Path
import resource
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
MOBILE = ROOT / "mobile/flutter"
MIB = 1024 ** 2
PLANS = {
    "quick": ("quick",),
    "web": ("web",),
    "flutter": ("pub", "flutter"),
    "android": ("pub", "android"),
    "prepr": ("diff", "runner", "web", "pub", "analyze", "flutter", "diff"),
}


PRESSURE = {"memory": ("full", 0.10), "io": ("full", 0.50), "cpu": ("some", 10.0)}


def budget(stage, available, free, cpus, load):
    minimum = {"android": 3072, "flutter": 2048, "analyze": 2048}.get(stage, 1536)
    if available < minimum or free < (8192 if stage == "android" else 2048):
        raise RuntimeError(f"{stage}: insufficient available RAM or disk space")
    if not math.isfinite(load) or not 0 <= load < cpus:
        raise RuntimeError(f"{stage}: invalid or excessive load")
    return 1


def pressure(text, kind):
    # Read the requested kernel row once. Reject missing or duplicate fields.
    row, = [line for line in text.splitlines() if line.startswith(kind + " ")]
    values = []
    for key in ("avg10", "avg60"):
        field, = [word for word in row.split() if word.startswith(key + "=")]
        raw = field.split("=", 1)[1]
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", raw) or float(raw) > 100:
            raise ValueError
        values.append(float(raw))
    return tuple(values)


def resources(stage, previous=None):
    try:
        memory = Path("/proc/meminfo").read_text().splitlines()

        def kib(key):
            line, = [s for s in memory if s.startswith(key + ":")]
            label, value, unit = line.split()
            if label != key + ":" or unit != "kB" or not value.isdecimal():
                raise ValueError
            return int(value)

        available = kib("MemAvailable") // 1024
        swap = kib("SwapTotal") - kib("SwapFree")
        disk = os.statvfs(ROOT)
        if any(type(n) is not int for n in (disk.f_bavail, disk.f_blocks, disk.f_frsize,
                                             disk.f_favail, disk.f_files)):
            raise ValueError
        free = disk.f_bavail * disk.f_frsize // MIB
        inodes, total = disk.f_favail, disk.f_files
        cpus = len(os.sched_getaffinity(0))
        load = os.getloadavg()[0]
        readings = {name: pressure(Path("/proc/pressure", name).read_text(), kind)
                    for name, (kind, _) in PRESSURE.items()}
        if (swap < 0 or not 0 <= inodes <= total or total <= 0 or
                not 0 <= disk.f_bavail <= disk.f_blocks or disk.f_frsize <= 0 or
                not cpus or type(load) not in (float, int) or not math.isfinite(load) or load < 0):
            raise ValueError
    except (OSError, ValueError, TypeError, IndexError, OverflowError, AttributeError):
        raise RuntimeError(f"{stage}: refused, missing or invalid resource metrics") from None

    psi = " ".join(f"{key}={short}/{long}%" for key, (short, long) in readings.items())
    print(f"{stage}: available={available}MiB disk_free={free}MiB inodes={inodes}/{total} "
          f"swap={swap}KiB load={load}/{cpus} PSI avg10/avg60 {psi}", flush=True)
    for name, pair in readings.items():
        if max(pair) > PRESSURE[name][1]:
            raise RuntimeError(f"{stage}: refused, {name} pressure")
    if previous is not None and swap > previous:
        raise RuntimeError(f"{stage}: refused, rising swap")
    if inodes < 100000 or inodes * 20 < total:
        raise RuntimeError(f"{stage}: refused, insufficient free inodes")
    budget(stage, available, free, cpus, load)
    print(f"{stage}: admitted for this sample", flush=True)
    return swap


def command(stage, jobs, files):
    if stage in ("quick", "web"):
        tests = sorted(ROOT.glob("test/web-*.test.js"))
        if not tests:
            raise RuntimeError("No web tests found")
        option = "--test-isolation=none" if stage == "quick" else f"--test-concurrency={jobs}"
        return ["node", "--test", option, *map(str, tests)]
    if stage == "flutter":
        return ["flutter", "test", "--no-pub", f"--concurrency={jobs}", "--reporter", "expanded", *files]
    return {
        "runner": [sys.executable, "-B", "scripts/test_local_checks.py"],
        "diff": ["git", "diff", "--check", "origin/main", "--", ":/"],
        "pub": ["flutter", "pub", "get", "--enforce-lockfile"],
        "analyze": ["flutter", "analyze", "--no-pub", "--fatal-infos"],
        "android": ["flutter", "build", "apk", "--debug", "--no-pub"],
    }[stage]


def run(stage, files, cache):
    jobs = 1  # Limit this runner only. Other worktrees do not share its lock.
    env = os.environ.copy()
    if stage in ("quick", "web"):
        env["NODE_COMPILE_CACHE"] = str(cache / "node")
    if stage == "android":
        env["GRADLE_OPTS"] = env.get("GRADLE_OPTS", "") + (
            f" -Dorg.gradle.workers.max={jobs} -Dorg.gradle.caching=true"
            " -Dorg.gradle.daemon=false -Dorg.gradle.jvmargs=-Xmx1536m")
    cwd = MOBILE if stage in ("pub", "flutter", "android", "analyze") else ROOT
    start = time.monotonic()
    print(f"Starting {stage} (local concurrency budget {jobs})", flush=True)
    result = subprocess.run(command(stage, jobs, files), cwd=cwd, env=env)
    peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    print(f"{stage}: exit={result.returncode} elapsed={time.monotonic()-start:.2f}s "
          f"largest_child_so_far={peak}KiB disk_free={shutil.disk_usage(ROOT).free // MIB}MiB", flush=True)
    if result.returncode:
        raise RuntimeError(f"{stage} failed. Inspect the output above and rerun the plan after repair.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", choices=PLANS)
    parser.add_argument("files", nargs="*", help="Flutter test paths relative to mobile/flutter")
    parser.add_argument("--quiet-host", action="store_true",
                        help="Confirm no other development build is running or will start during this plan")
    args = parser.parse_args()
    for name in args.files:
        path = (MOBILE / name).resolve()
        if (args.plan != "flutter" or not name.startswith("test/") or not name.endswith("_test.dart")
                or not path.is_relative_to(MOBILE / "test") or not path.is_file()):
            parser.error("Only flutter accepts existing test/*_test.dart paths")
    if not args.quiet_host:
        parser.error("Confirm no concurrent development build with --quiet-host (lock covers this worktree only)")
    cache = Path(subprocess.check_output(
        ["git", "rev-parse", "--absolute-git-dir"], cwd=ROOT, text=True).strip()) / "local-checks"
    cache.mkdir(mode=0o700, exist_ok=True)
    with (cache / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Another local check is running in this worktree") from None
        first = resources(args.plan)
        start = time.monotonic()
        time.sleep(60)
        elapsed = time.monotonic() - start
        if not math.isfinite(elapsed) or elapsed < 60:
            raise RuntimeError("Refused: invalid sampling interval")
        previous = resources(args.plan, first)
        for stage in PLANS[args.plan]:
            previous = resources(stage, previous)
            run(stage, args.files, cache)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("Interrupted. Check for surviving children and rerun the plan.")
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
