import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

export function pressure() {
  const forced = process.env.DEVSERVERS_PRESSURE;
  if (forced) return forced;
  if (process.platform === 'darwin') {
    const { stdout, status } = spawnSync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8' });
    if (status !== 0 || !stdout?.trim()) return 'unknown';
    const level = Number(stdout);
    return level >= 4 ? 'critical' : level >= 2 ? 'warning' : level === 1 ? 'normal' : 'unknown';
  }
  const psi = read('/proc/pressure/memory');
  const avg = (kind) => {
    const match = new RegExp(`^${kind} avg10=(\\d+(?:\\.\\d+)?) avg60=(\\d+(?:\\.\\d+)?)`, 'm').exec(psi);
    return match ? Math.max(Number(match[1]), Number(match[2])) : undefined;
  };
  const full = avg('full');
  const some = avg('some');
  const info = read('/proc/meminfo');
  const kb = (key) => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(info)?.[1]);
  const available = kb('MemAvailable') / kb('MemTotal');
  if (full >= 5 || available < 0.05) return 'critical';
  if (some >= 10 || available < 0.15) return 'warning';
  return full !== undefined || some !== undefined || Number.isFinite(available) ? 'normal' : 'unknown';
}
