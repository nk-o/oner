// The guard against destructive git and rm commands, as the PreToolUse hook runs it for
// Claude Code and Codex. See bin/guard.mjs for what it refuses.
import type { PluginAPI } from '@ampcode/plugin'
import { pathToFileURL } from 'node:url'

const guard = import(pathToFileURL('{{repo_dir_abs}}/bin/guard.mjs').href)

export default function (amp: PluginAPI) {
	amp.on('tool.call', async (event) => {
		if (event.tool !== 'shell_command' || typeof event.input.command !== 'string') return { action: 'allow' }
		const cwd = typeof event.input.workdir === 'string' ? event.input.workdir : process.cwd()
		let verdict = null
		try {
			verdict = (await guard).decide(event.input.command, cwd)
		} catch {}
		if (!verdict) return { action: 'allow' }
		return {
			action: 'reject-and-continue',
			message: `Blocked by the oner guard: ${verdict[1]}. Reach the goal another way.`,
		}
	})
}
