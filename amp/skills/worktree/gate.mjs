#!/usr/bin/env node
// Memory gate for a runner shared by several worktrees: exits 75 while memory pressure is
// critical, so `gate.mjs && <heavy command>` waits instead of pushing the machine into swap.
// Reads only; it starts and stops nothing.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const read = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

function pressure() {
  if (process.env.DEVSERVERS_PRESSURE) return process.env.DEVSERVERS_PRESSURE;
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
  const info = read('/proc/meminfo');
  const kb = (key) => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(info)?.[1]);
  const available = kb('MemAvailable') / kb('MemTotal');
  if (avg('full') >= 5 || available < 0.05) return 'critical';
  if (avg('some') >= 10 || available < 0.15) return 'warning';
  return 'normal';
}

const waitIndex = process.argv.indexOf('--wait');
const deadline = Date.now() + (waitIndex > 0 ? Number(process.argv[waitIndex + 1]) : 0) * 1000;
let level = pressure();
while (level === 'critical' && Date.now() < deadline) {
  spawnSync('sleep', ['10']);
  level = pressure();
}
console.log(`memory pressure: ${level}`);
process.exit(level === 'critical' ? 75 : 0);
