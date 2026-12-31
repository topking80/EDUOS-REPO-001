"""Manual Linux development checks. Run from a trusted checkout."""
import argparse
import fcntl
import os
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


def budget(stage, available, free, cpus, load):
    minimum = {"android": 3072, "flutter": 2048, "analyze": 2048}.get(stage, 1024)
    if available < minimum or free < (8192 if stage == "android" else 2048):
        raise RuntimeError(f"{stage}: insufficient available RAM or disk space")
    return 2 if cpus >= 4 and load < cpus / 2 and available >= 4096 else 1


def resources(stage):
    memory = Path("/proc/meminfo").read_text().splitlines()
    available = next(int(s.split()[1]) // 1024 for s in memory if s.startswith("MemAvailable:"))
    free = shutil.disk_usage(ROOT).free // MIB
    load = os.getloadavg()[0]
    print(f"{stage}: available={available}MiB disk_free={free}MiB load={load:.2f}", flush=True)
    return budget(stage, available, free, len(os.sched_getaffinity(0)), load)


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
    jobs = resources(stage)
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
    args = parser.parse_args()
    for name in args.files:
        path = (MOBILE / name).resolve()
        if (args.plan != "flutter" or not name.startswith("test/") or not name.endswith("_test.dart")
                or not path.is_relative_to(MOBILE / "test") or not path.is_file()):
            parser.error("Only flutter accepts existing test/*_test.dart paths")
    cache = Path(subprocess.check_output(
        ["git", "rev-parse", "--absolute-git-dir"], cwd=ROOT, text=True).strip()) / "local-checks"
    cache.mkdir(mode=0o700, exist_ok=True)
    with (cache / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("Another local check is running in this worktree") from None
        for stage in PLANS[args.plan]:
            run(stage, args.files, cache)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("Interrupted. Check for surviving children and rerun the plan.")
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
