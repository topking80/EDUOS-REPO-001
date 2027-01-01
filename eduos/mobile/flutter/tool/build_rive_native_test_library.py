#!/usr/bin/env python3
"""Build the locked legacy Rive Linux test library, without upstream scripts."""
import ctypes
import hashlib
import re
import shlex
import subprocess
import sys
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

VERSION = "0.4.15"
SHA256 = "2ba42f80d37a4efd0696fb715787c4785f8a13361e8aea9227c50f1e78cf763a"
APP = Path(__file__).resolve().parents[1]


def main():
    # Fail on a lockfile upgrade until the corresponding upstream recipe has
    # been reviewed. Only the already-declared package is downloaded in CI.
    lock = (APP / "pubspec.lock").read_text()
    section = re.search(r"^  rive_common:\n((?:    .*\n)+)", lock, re.M)
    if not section or f'version: "{VERSION}"' not in section[1] or (
        f'sha256: "{SHA256}"' not in section[1]
    ):
        raise SystemExit("Review the Rive native build for the new lockfile")
    if len(sys.argv) != 2:
        raise SystemExit("Usage: build_rive_native_test_library.py <archive>")
    archive = Path(sys.argv[1]).read_bytes()
    if hashlib.sha256(archive).hexdigest() != SHA256:
        raise SystemExit("rive_common archive checksum mismatch")

    output = APP / "shared_lib/build/bin/debug/librive_text.so"
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp)
        package = work / "package"
        package.mkdir()
        # Extract only the reviewed archive. No updater, Premake, git clone or
        # other downloaded build script is invoked.
        (work / "verified.tar.gz").write_bytes(archive)
        with tarfile.open(work / "verified.tar.gz", "r:gz") as tar:
            tar.extractall(package, filter="data")

        # The shipped Linux plugin recipe contains exactly the native source
        # list and definitions we need. Omit its separate Flutter/GTK wrapper.
        cmake = (package / "linux/CMakeLists.txt").read_text()
        sources = re.search(r"list\(APPEND PLUGIN_SOURCES\s+(.+?)\)", cmake, re.S)
        files = [(package / "linux" / s).resolve() for s in sources[1].split()]
        if len(files) != 84 or not all(
            f.is_relative_to(package / "macos") and f.is_file() for f in files
        ):
            raise SystemExit("Unexpected locked Rive native source list")
        includes = [
            "-I" + str(package / "macos" / path)
            for path in (
                "harfbuzz/src", "rive-cpp/include", "rive-cpp/skia/renderer/include",
                "SheenBidi/Headers", "miniaudio", "yoga",
            )
        ]
        flags = {}
        for language in ("C", "CXX"):
            recipe = re.search(
                rf'set\(CMAKE_{language}_FLAGS\s+"\$\{{CMAKE_{language}_FLAGS\}} ([^"]+)"',
                cmake,
            )
            # Drop Clang-specific warning controls; retain the pinned defines
            # and language dialect. The Ubuntu runner supplies GCC.
            flags[language] = [
                f for f in shlex.split(recipe[1]) if not f.startswith("-W")
            ]

        def compile_source(item):
            index, source = item
            obj = work / f"{index:03d}.o"
            is_c = source.suffix == ".c"
            subprocess.run(
                ["gcc" if is_c else "g++", *flags["C" if is_c else "CXX"],
                 "-fPIC", "-O0", "-g0", "-fvisibility=hidden", "-pthread",
                 *includes, "-c", str(source), "-o", str(obj)],
                check=True,
            )
            return str(obj)

        with ThreadPoolExecutor(max_workers=2) as pool:
            objects = list(pool.map(compile_source, enumerate(files)))
        library = work / "librive_text.so"
        subprocess.run(
            ["g++", "-shared", "-Wl,--no-undefined", "-o", str(library),
             *objects, "-pthread", "-ldl", "-lm"],
            check=True,
        )
        # Verify the native library resolves and initializes before moving
        # it to the exact path used by the pinned Flutter runtime.
        init = ctypes.CDLL(str(library)).init
        init.restype = None
        init()
        library.replace(output)
        print(f"Built and loaded locked Rive native test library: {len(objects)} sources")


if __name__ == "__main__":
    main()
