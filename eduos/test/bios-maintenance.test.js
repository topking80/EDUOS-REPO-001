import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { inspect, verifyPackage, compare, digestStatus, candidate, run } from '../deploy/coding-server/bios-maintenance.js';

const dmi = '/sys/class/dmi/id/', pci = '/sys/bus/pci/devices/', hw = '/sys/class/hwmon/';
const synthetic = {
  [dmi + 'product_name']: 'PowerEdge R520\n', [dmi + 'board_name']: '51XDX\n',
  [dmi + 'bios_version']: '1.2.3\n', [dmi + 'bios_date']: '01/02/2014',
  [dmi + 'bios_vendor']: 'Dell Inc.',
  '/proc/cpuinfo': 'processor : 0\nmodel name : Intel(R) Xeon(R) CPU E5-2430 0 @ 2.20GHz\nprocessor : 1',
  '/proc/meminfo': 'MemTotal: 8000000 kB\nMemAvailable: 4000000 kB\nSwapTotal: 10000 kB\nSwapFree: 1000 kB\n',
  [pci + '0000:01:00.0/class']: '0x010400', [pci + '0000:01:00.0/vendor']: '0x1000',
  [pci + '0000:01:00.0/device']: '0x005b',
  [pci + '0000:02:00.0/class']: '0x020000',
  [hw + 'hwmon0/temp1_input']: '35000', [hw + 'hwmon0/temp1_crit_alarm']: '0',
  [hw + 'hwmon0/temp2_input']: '41000',
};
function fixture(files = synthetic, extra = {}) {
  const directories = {
    [pci]: ['0000:02:00.0', '0000:01:00.0'], [hw]: ['hwmon0'],
    [hw + 'hwmon0/']: ['temp2_input', 'temp1_input', 'temp1_crit_alarm', 'temp1_label'],
  };
  const missing = () => Object.assign(new Error('private path'), { code: 'ENOENT' });
  return {
    async readFile(p) { assert.ok(!/serial|uuid|asset|hostname|label/i.test(p)); if (!Object.hasOwn(files, p)) throw missing(); return files[p]; },
    async readdir(p) { if (!Object.hasOwn(directories, p)) throw missing(); return directories[p]; },
    async stat(p) { if (p !== '/sys/firmware') throw missing(); return { isDirectory: () => true }; },
    ...extra,
  };
}
test('inventory projects only bounded known model and numeric telemetry, with unknown sensor states', async () => {
  const result = await inspect(fixture());
  assert.deepEqual(result, {
    advisoryOnly: true, model: 'PowerEdge R520', board: '51XDX', biosVendor: 'Dell Inc.',
    biosVersion: '1.2.3', biosDate: '2014-01-02', cpuModel: 'E5-2430', logicalProcessors: 2,
    memoryTotalKiB: 8000000, memoryAvailableKiB: 4000000, swapTotalKiB: 10000, swapFreeKiB: 1000,
    bootMode: 'efi-not-present', storageControllers: [{ class: '0x010400', vendor: '0x1000', device: '0x005b' }],
    thermal: { sensorCount: 2, maxMilliC: 41000, criticalAlarm: null },
    fullIdracVersion: null, psuHealth: null, firmwareCompatibility: 'operator-confirmation-required',
  });
  assert.doesNotMatch(JSON.stringify(result), /0000:|private path/);
});
test('invalid/missing observations are unknown; never disclose arbitrary text or infer healthy', async () => {
  const result = await inspect(fixture({
    [dmi + 'product_name']: 'private-asset', [dmi + 'board_name']: 'private-board',
    [dmi + 'bios_vendor']: 'private-vendor', [dmi + 'bios_version']: 'private-version',
    [dmi + 'bios_date']: '02/30/2020', '/proc/meminfo': 'MemTotal: NaN kB',
  }, { async stat() { throw Object.assign(new Error('private'), { code: 'EACCES' }); } }));
  for (const key of ['model', 'board', 'biosVendor', 'biosVersion', 'biosDate', 'cpuModel',
    'logicalProcessors', 'memoryTotalKiB', 'bootMode', 'storageControllers', 'thermal',
    'psuHealth', 'fullIdracVersion']) assert.equal(result[key], null, key);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});
test('EFI evidence and critical alarm are distinct from firmware acceptance', async () => {
  const result = await inspect(fixture({ ...synthetic, [hw + 'hwmon0/temp2_crit_alarm']: '1' }, {
    async stat() { return { isDirectory: () => true }; },
  }));
  assert.equal(result.bootMode, 'uefi');
  assert.equal(result.thermal.criticalAlarm, true);
  assert.equal(result.firmwareCompatibility, 'operator-confirmation-required');
});
test('protected settings compare as same/different/unknown, without raw config disclosure', () => {
  const result = compare('balanced', { bootMode: 'legacy', storageMode: 'raid', tpmEnabled: true,
    secureBootEnabled: false, eccEnabled: 'private' }, { systemProfile: 'Performance', bootMode: 'uefi',
    storageMode: 'raid', tpmEnabled: false, secureBootEnabled: false, eccEnabled: 'private' });
  assert.equal(result.targetProfile, 'Performance Per Watt Optimized (DAPC)');
  assert.equal(result.profile, 'different');
  assert.equal(result.preservation.bootMode, 'different');
  assert.equal(result.preservation.storageMode, 'same');
  assert.equal(result.preservation.tpmEnabled, 'different');
  assert.equal(result.preservation.secureBootEnabled, 'same');
  assert.equal(result.preservation.eccEnabled, 'unknown');
  assert.equal(result.preservation.thermalProtectionEnabled, 'unknown');
  assert.equal(result.approval, 'not-granted');
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal(compare('performance', {}, { systemProfile: 'Performance' }).profile, 'match');
  assert.equal(compare('performance', {}, Object.create({ systemProfile: 'Performance' })).profile, 'unknown');
  assert.throws(() => compare('__proto__', {}, {}));
});
function fakeFile(data, { realFile = true, declaredSize = data.length, changed = false, short = false } = {}) {
  let flag, closed = false, stats = 0, reads = 0;
  return {
    async lstat() { return { isFile: () => realFile, size: declaredSize, dev: 1, ino: 2 }; },
    async open(_path, flags) {
      flag = flags;
      return {
        async stat() {
          stats++;
          return { isFile: () => realFile, size: declaredSize, dev: 1, ino: 2, mtimeMs: changed && stats > 1 ? 2 : 1, ctimeMs: 1 };
        },
        async read(buffer, offset, length, pos) {
          reads++;
          if (short) return { bytesRead: 0 };
          const n = data.copy(buffer, offset, pos, pos + length);
          return { bytesRead: n };
        },
        async close() { closed = true; },
      };
    },
    observed: () => ({ flag, closed, stats, reads }),
  };
}
test('official candidate pinned; synthetic package bytes fail checksum, no execution/paths in output', async () => {
  const io = fakeFile(Buffer.from('synthetic fixture only'));
  const result = await run(['verify-package', '/private/' + candidate.filename], io);
  assert.equal(result.exit, 1);
  assert.equal(result.value.checksum, 'mismatch');
  assert.equal(result.value.compatibility, 'not-verified');
  assert.equal(result.value.approval, 'not-granted');
  assert.equal(io.observed().flag, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  assert.ok(io.observed().closed);
  assert.doesNotMatch(JSON.stringify(result), /private|synthetic fixture/);
  assert.equal(candidate.sha256, 'f46ba23a621c9f9b418b4dc8b1b66bf103f201981e45644243ec546e8787fe54');
  assert.equal(digestStatus(candidate.sha256), 'match');
  assert.equal(digestStatus('0'.repeat(64)), 'mismatch');
});
test('wrong filename, nonregular, oversized, short or changed package rejected', async () => {
  await assert.rejects(verifyPackage('/private/wrong', { open: () => assert.fail('opened wrong file') }));
  for (const options of [{ realFile: false }, { declaredSize: 128 * 1024 * 1024 + 1 },
    { changed: true }, { short: true }]) {
    const io = fakeFile(Buffer.from('fixture'), options);
    await assert.rejects(verifyPackage(candidate.filename, io));
    assert.equal(io.observed().closed, options.realFile !== false && options.declaredSize === undefined);
    if (options.realFile === false || options.declaredSize !== undefined) assert.equal(io.observed().flag, undefined);
  }
});
test('CLI arguments do not offer firmware apply, reboot, download, or arbitrary inventory paths', async () => {
  await assert.rejects(run(['flash', candidate.filename], {}));
  await assert.rejects(run(['inspect', '/private'], {}));
  await assert.rejects(run(['compare', 'other', 'before', 'after'], {}));
});
test('operator configuration inputs are small read-only JSON; result still advisory', async () => {
  const configs = new Map([['before', fakeFile(Buffer.from('{"bootMode":"legacy"}'))],
    ['after', fakeFile(Buffer.from('{"bootMode":"legacy","systemProfile":"Performance","hostname":"private"}'))]]);
  const result = await run(['compare', 'performance', 'before', 'after'], {
    lstat: (path) => configs.get(path).lstat(path),
    open: (path, flags) => configs.get(path).open(path, flags),
  });
  assert.equal(result.exit, 0);
  assert.equal(result.value.profile, 'match');
  assert.equal(result.value.preservation.bootMode, 'same');
  assert.equal(result.value.preservation.storageMode, 'unknown');
  assert.equal(result.value.approval, 'not-granted');
  assert.doesNotMatch(JSON.stringify(result), /hostname|private/);
});
