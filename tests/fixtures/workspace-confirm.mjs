import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const exec = childProcess.execFileSync;
childProcess.execFileSync = (file, args, options) => {
  if (file !== '/usr/bin/osascript' && !args?.includes('oner-confirm')) return exec(file, args, options);
  if (process.env.DIALOG_LOG) appendFileSync(process.env.DIALOG_LOG, args.at(-1) + '\n');
  if (process.env.DIALOG_CANCEL) throw new Error('Cancel');
  return '';
};
syncBuiltinESMExports();
