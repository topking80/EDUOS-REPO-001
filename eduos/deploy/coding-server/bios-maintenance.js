// SRV-01: operator-only reads and comparisons; this utility never applies a setting.
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const candidate = Object.freeze({
  model: 'PowerEdge R520', biosVersion: '2.9.0', driverId: 'V134X',
  filename: 'BIOS_V134X_LN_2.9.0.BIN',
  sha256: 'f46ba23a621c9f9b418b4dc8b1b66bf103f201981e45644243ec546e8787fe54',
});

const nonnegative = (s) => {
  if (typeof s !== 'string' || !/^\d{1,12}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
};
const oneOf = (value, values) => values.includes(value) ? value : null;
const dmi = '/sys/class/dmi/id/';
const proc = '/proc/';
const knownBoards = ['051XDX', '51XDX'];
const finiteVersion = (s) => typeof s === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s) ? s : null;
function date(s) {
  const m = typeof s === 'string' && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) return null;
  const iso = m[3] + '-' + m[1] + '-' + m[2];
  const ms = Date.parse(iso + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === iso ? iso : null;
}
async function read(io, path) {
  try { return (await io.readFile(path, 'utf8')).trim() || null; }
  catch { return null; }
}
async function entries(io, directory, pattern) {
  try {
    const names = await io.readdir(directory);
    if (names.length > 256) return null; // Do not imply a complete scan when over the budget.
    return names.filter((name) => pattern.test(name));
  } catch { return null; }
}
function memValue(text, name) {
  return nonnegative(text?.match(new RegExp('^' + name + ':\\s+(\\d+) kB$', 'm'))?.[1]);
}
async function bootMode(io) {
  try {
    if (!(await io.stat('/sys/firmware')).isDirectory()) return null;
    return (await io.stat('/sys/firmware/efi')).isDirectory() ? 'uefi' : null;
  } catch (error) {
    // Check the parent again; absent sysfs is not proof of legacy boot.
    if (error?.code === 'ENOENT') {
      try {
        if ((await io.stat('/sys/firmware')).isDirectory()) return 'efi-not-present';
      } catch { /* unknown */ }
    }
    return null;
  }
}
async function storage(io) {
  const dir = '/sys/bus/pci/devices/';
  const devices = await entries(io, dir, /^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/i);
  if (!devices || devices.length === 0) return null;
  const results = [];
  for (const name of devices) {
    const root = dir + name + '/';
    const kind = await read(io, root + 'class');
    if (!kind || !/^0x[0-9a-f]{6}$/i.test(kind)) return null;
    if (!kind.toLowerCase().startsWith('0x01')) continue;
    const vendor = await read(io, root + 'vendor'), device = await read(io, root + 'device');
    if (!vendor || !device || !/^0x[0-9a-f]{4}$/i.test(vendor) || !/^0x[0-9a-f]{4}$/i.test(device)) return null;
    results.push({ class: kind.toLowerCase(), vendor: vendor.toLowerCase(), device: device.toLowerCase() });
  }
  return results.sort((a, b) => (a.class + a.vendor + a.device).localeCompare(b.class + b.vendor + b.device));
}
async function temperatures(io) {
  const dir = '/sys/class/hwmon/';
  const chips = await entries(io, dir, /^hwmon\d{1,3}$/);
  if (!chips || chips.length === 0) return null;
  const readings = [], alarms = [];
  for (const chip of chips) {
    const root = dir + chip + '/';
    const files = await entries(io, root, /^temp\d{1,3}_input$/);
    if (!files) return null;
    for (const name of files) {
      const value = await read(io, root + name);
      const n = value && /^-?\d{1,6}$/.test(value) ? Number(value) : null;
      if (n === null || n < -40000 || n > 150000) return null;
      readings.push(n);
      alarms.push(oneOf(await read(io, root + name.replace(/_input$/, '_crit_alarm')), ['0', '1']));
    }
  }
  if (!readings.length) return null;
  return { sensorCount: readings.length, maxMilliC: Math.max(...readings),
    criticalAlarm: alarms.includes('1') ? true : alarms.every((a) => a === '0') ? false : null };
}

// Unknown observations are null, never inferred as healthy or compatible.
export async function inspect(io = fs) {
  const [product, board, biosVendor, biosVersion, biosDate, cpuText, memory] = await Promise.all([
    read(io, dmi + 'product_name'), read(io, dmi + 'board_name'),
    read(io, dmi + 'bios_vendor'), read(io, dmi + 'bios_version'), read(io, dmi + 'bios_date'),
    read(io, proc + 'cpuinfo'), read(io, proc + 'meminfo'),
  ]);
  const model = cpuText?.match(/^model name\s*:\s*Intel\(R\) Xeon\(R\) CPU\s+(E5-\d{4}(?: v[234])?)\b/m)?.[1] ?? null;
  const logical = cpuText?.match(/^processor\s*:\s*\d+$/gm)?.length ?? null;
  const [boot, controllers, thermal] = await Promise.all([bootMode(io), storage(io), temperatures(io)]);
  return {
    advisoryOnly: true, model: oneOf(product, [candidate.model]), board: oneOf(board, knownBoards),
    biosVendor: oneOf(biosVendor, ['Dell Inc.', 'Dell Computer Corporation']),
    biosVersion: finiteVersion(biosVersion), biosDate: date(biosDate),
    cpuModel: model, logicalProcessors: logical,
    memoryTotalKiB: memValue(memory, 'MemTotal'), memoryAvailableKiB: memValue(memory, 'MemAvailable'),
    swapTotalKiB: memValue(memory, 'SwapTotal'), swapFreeKiB: memValue(memory, 'SwapFree'),
    bootMode: boot, storageControllers: controllers, thermal,
    fullIdracVersion: null, psuHealth: null,
    firmwareCompatibility: 'operator-confirmation-required',
  };
}

const protectedFields = Object.freeze({
  bootMode: ['uefi', 'legacy'], storageMode: ['raid', 'ahci', 'ata', 'hba'],
  tpmEnabled: [true, false], secureBootEnabled: [true, false],
  eccEnabled: [true, false], patrolScrubEnabled: [true, false],
  thermalProtectionEnabled: [true, false], virtualizationEnabled: [true, false],
  ioVirtualizationEnabled: [true, false],
});
const targetProfiles = Object.freeze({
  balanced: 'Performance Per Watt Optimized (DAPC)', performance: 'Performance',
});
const profileValues = Object.values(targetProfiles);
const own = (record, key) => record !== null && typeof record === 'object' &&
  !Array.isArray(record) && Object.hasOwn(record, key) ? record[key] : null;

// These are operator-transcribed observations, not a BIOS configuration format.
export function compare(profile, before, after) {
  if (!Object.hasOwn(targetProfiles, profile)) throw new Error('unsupported profile');
  const target = targetProfiles[profile];
  const actual = oneOf(own(after, 'systemProfile'), profileValues);
  const preservation = Object.fromEntries(Object.entries(protectedFields).map(([key, values]) => {
    const a = oneOf(own(before, key), values), b = oneOf(own(after, key), values);
    return [key, a === null || b === null ? 'unknown' : a === b ? 'same' : 'different'];
  }));
  return {
    advisoryOnly: true, targetProfile: target,
    profile: actual === null ? 'unknown' : actual === target ? 'match' : 'different',
    preservation, approval: 'not-granted',
  };
}

// Read only a bounded regular file; no symlinks, device files or arbitrary streams.
async function withFile(path, io, limit, cb) {
  const listed = await io.lstat(path);
  if (!listed.isFile() || listed.size < 1 || listed.size > limit) throw new Error('invalid file');
  const fh = await io.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const first = await fh.stat();
    if (!first.isFile() || first.size !== listed.size || first.dev !== listed.dev || first.ino !== listed.ino)
      throw new Error('invalid or replaced file');
    const value = await cb(fh, first.size);
    const last = await fh.stat();
    if (last.size !== first.size || last.mtimeMs !== first.mtimeMs || last.ctimeMs !== first.ctimeMs)
      throw new Error('file changed');
    return value;
  } finally { await fh.close(); }
}
export function digestStatus(actual) { return actual === candidate.sha256 ? 'match' : 'mismatch'; }

export async function verifyPackage(path, io = fs) {
  if (basename(path) !== candidate.filename) throw new Error('unexpected package filename');
  return withFile(path, io, 128 * 1024 * 1024, async (fh, size) => {
    const hash = createHash('sha256');
    const buf = Buffer.alloc(64 * 1024);
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, size - offset), offset);
      if (bytesRead <= 0 || bytesRead > size - offset) throw new Error('incomplete read');
      hash.update(buf.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return { advisoryOnly: true, candidate, checksum: digestStatus(hash.digest('hex')),
      compatibility: 'not-verified', approval: 'not-granted' };
  });
}

async function readConfig(path, io) {
  return withFile(path, io, 16 * 1024, async (fh, size) => {
    const buf = Buffer.alloc(size);
    for (let pos = 0; pos < size;) {
      const { bytesRead } = await fh.read(buf, pos, size - pos, pos);
      if (bytesRead <= 0 || bytesRead > size - pos) throw new Error('incomplete read');
      pos += bytesRead;
    }
    const data = JSON.parse(buf.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('invalid config');
    return data;
  });
}

export async function run(args, io = fs) {
  if (args.length === 1 && args[0] === 'inspect') return { value: await inspect(io), exit: 0 };
  if (args.length === 2 && args[0] === 'verify-package') {
    const value = await verifyPackage(args[1], io);
    return { value, exit: value.checksum === 'match' ? 0 : 1 };
  }
  if (args.length === 4 && args[0] === 'compare' && Object.hasOwn(targetProfiles, args[1])) {
    const value = compare(args[1], await readConfig(args[2], io), await readConfig(args[3], io));
    return { value, exit: 0 };
  }
  throw new Error('invalid command');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { value, exit } = await run(process.argv.slice(2));
    console.log(JSON.stringify(value, null, 2));
    process.exitCode = exit;
  } catch {
    // Never log input paths or exception contents (which may contain credentials or identifiers).
    console.error('BIOS evidence unavailable or invalid; no action taken.');
    process.exitCode = 2;
  }
}
