import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export function pressure() {
  const forced = process.env.DEVSERVERS_PRESSURE;
  if (forced) return forced;
  if (process.platform === 'darwin') {
    const level = Number(spawnSync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8' }).stdout);
    return level >= 4 ? 'critical' : level >= 2 ? 'warning' : 'normal';
  }
  try {
    const psi = readFileSync('/proc/pressure/memory', 'utf8');
    const avg = (kind) => Number(new RegExp(`^${kind} avg10=\\S+ avg60=(\\S+)`, 'm').exec(psi)?.[1] ?? 0);
    const info = readFileSync('/proc/meminfo', 'utf8');
    const kb = (key) => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(info)?.[1] ?? 0);
    const available = kb('MemAvailable') / (kb('MemTotal') || 1);
    if (avg('full') >= 5 || available < 0.05) return 'critical';
    if (avg('some') >= 10 || available < 0.15) return 'warning';
  } catch {}
  return 'normal';
}
