// Gives each new Amp thread what the SessionStart hook gives Claude Code: a rebuild when the
// sources changed, a pending update, and the checkout's Oner context, such as its task home.
import type { PluginAPI } from '@ampcode/plugin'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const targetDir = fileURLToPath(new URL('..', import.meta.url))

export default function (amp: PluginAPI) {
	const started = new Set<string>()
	amp.on('agent.start', (event) => {
		if (started.has(event.thread.id)) return {}
		started.add(event.thread.id)
		const root = amp.system.workspaceRoot?.toString()
		const cwd = root?.startsWith('file:') ? fileURLToPath(root) : process.cwd()
		const run = spawnSync(
			'node',
			['{{repo_dir_abs}}/bin/session-start.mjs', 'json', targetDir, '{{skills_dir_abs}}'],
			{ input: JSON.stringify({ cwd, source: 'startup' }), encoding: 'utf8', timeout: 120000 },
		)
		try {
			const content = JSON.parse(run.stdout).hookSpecificOutput.additionalContext
			return content ? { message: { content } } : {}
		} catch {
			return {}
		}
	})
}
