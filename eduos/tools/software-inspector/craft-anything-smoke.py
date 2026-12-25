#!/usr/bin/env python3
"""Optional INF-18 compatibility check; inspect only our generated ZIPs."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
from zipfile import ZipFile, ZipInfo

VERSION = '0.7.0'
ARCHIVE_SHA = '841e9967166df83413f03642c367716fd3f0f0175d5b3dc8617d5e79502b9df5'
CLI_SHA = '1e2581e10f752755e5c72b5e4158189ca913a6f80e3879013994ae5329358de6'
MEMBER = f'craft-anything-{VERSION}-linux-x86_64/bin/craft-anything-cli'


def digest(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def install(archive, binary):
    with tarfile.open(archive, 'r:gz') as source:
        member = source.getmember(MEMBER)
        if not member.isfile() or member.size != 38947240:
            raise ValueError('release does not contain the expected regular CLI binary')
        with source.extractfile(member) as handle, binary.open('xb') as dest:
            shutil.copyfileobj(handle, dest)
    if digest(binary) != CLI_SHA:
        raise ValueError('extracted CLI does not match the pinned SHA-256')
    binary.chmod(0o700)


def make_fixtures(directory):
    reference = {'index.html': '<h1>Practice</h1>',
                 'app.js': 'export const done = false;',
                 'styles.css': 'button { color: navy; }'}
    candidate = {'index.html': reference['index.html'],
                 'app.js': 'export const done = true;', 'extra.txt': 'extra'}
    for label, contents in [('reference', reference), ('candidate', candidate),
                            ('refined', reference)]:
        with ZipFile(directory / f'{label}.zip', 'x') as archive:
            for name, content in sorted(contents.items()):
                archive.writestr(ZipInfo(name), content)


def verify_comparison(record, refined):
    if (record['operation'] != 'core_archives_compare'
            or record['environment']['engine_version'] != VERSION
            or record['environment']['clean_room'] is not False):
        raise ValueError('unexpected tool, mode or version')
    result = record['result']
    expected = {'added': [], 'removed': [], 'changed': [], 'moved': []} if refined else {
        'added': ['extra.txt'], 'removed': ['styles.css'], 'changed': ['app.js'], 'moved': []}
    counts = {key: len(paths) for key, paths in expected.items()}
    counts['unchanged'] = 3 if refined else 1
    if (result['rows_capped'] is not False or result['identical'] is not refined
            or result['counts'] != counts or any(
                [row['path'] for row in result[key]] != paths for key, paths in expected.items())):
        raise ValueError('comparison did not prove the expected synthetic file changes')


def smoke(archive):
    if archive.stat().st_size != 74089530 or digest(archive) != ARCHIVE_SHA:
        raise ValueError('release archive does not match the pinned SHA-256 and size')
    if platform.system() != 'Linux' or platform.machine() != 'x86_64':
        raise ValueError('this evaluator only supports the pinned Linux x86_64 release')
    env = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8'}
    unshare = shutil.which('unshare', path=env['PATH'])
    bwrap = shutil.which('bwrap', path=env['PATH'])
    if not unshare or not bwrap:
        raise ValueError('unshare and bubblewrap are required; no unsandboxed fallback')
    with tempfile.TemporaryDirectory(prefix='eduos-craft-fixtures-') as scratch:
        root = Path(scratch)
        binary = root / 'craft-cli'
        install(archive, binary)
        fixtures = root / 'fixtures'
        fixtures.mkdir()
        make_fixtures(fixtures)
        def hashes():
            return {path.name: digest(path) for path in sorted(fixtures.iterdir())}
        before = hashes()
        # No source checkout, home, keys, host network or OS executables are visible.
        prefix = [unshare, '-Urn', bwrap, '--unshare-pid', '--unshare-ipc',
                  '--unshare-uts', '--die-with-parent', '--new-session',
                  '--ro-bind', '/lib', '/lib', '--ro-bind', '/lib64', '/lib64',
                  '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
                  '--ro-bind', str(fixtures), '/fixtures',
                  '--ro-bind', str(binary), '/craft-cli', '--clearenv',
                  '--setenv', 'HOME', '/tmp', '--setenv', 'XDG_CONFIG_HOME', '/tmp/config',
                  '--setenv', 'PATH', '/nonexistent', '--chdir', '/tmp', '/craft-cli']
        def run(*args):
            return subprocess.run(prefix + list(args), cwd=root, env=env,
                                  stdin=subprocess.DEVNULL, capture_output=True,
                                  text=True, timeout=20, check=True).stdout
        if run('--version').strip() != f'craft-anything-cli {VERSION}':
            raise ValueError('unexpected CLI version')
        records = []
        for name in ['candidate', 'refined']:
            # Deep mode is ONLY for these original synthetic ZIP archives; never a real target.
            record = json.loads(run('--deep', 'core-archives-compare',
                                    '--left', '/fixtures/reference.zip',
                                    '--right', f'/fixtures/{name}.zip'))
            verify_comparison(record, name == 'refined')
            records.append(record)
        if hashes() != before:
            raise ValueError('synthetic fixtures changed')
        return {'version': VERSION, 'release_sha256': ARCHIVE_SHA,
                'binary_sha256': CLI_SHA, 'fixture_sha256': before,
                'comparisons': records, 'input_unchanged': True,
                'limitations': ['Synthetic static artifacts only; no runtime equivalence, '
                                'AI builder, real EdOS input, browser or production verification.']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path, help='Pinned upstream Linux x86_64 release tarball')
    args = parser.parse_args()
    try:
        print(json.dumps(smoke(args.archive.resolve()), indent=2))
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError, subprocess.SubprocessError) as error:
        print(f'Craft Anything smoke refused: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
