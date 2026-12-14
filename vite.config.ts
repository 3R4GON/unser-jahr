import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

// Versionsangaben für „Konto → Über Unser Jahr“ und die HA-Integration.
// Im Docker-Build kommen Commit und Repo als Build-Argumente (release.yml), lokal aus git.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const git = (cmd: string) => {
	try {
		return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
	} catch {
		return '';
	}
};
const commit = (process.env.GIT_SHA || git('git rev-parse HEAD')).slice(0, 7);
const repo = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(process.env.REPO_URL ?? '') ? process.env.REPO_URL : '';

export default defineConfig({
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
		__APP_COMMIT__: JSON.stringify(/^[0-9a-f]{7}$/.test(commit) ? commit : ''),
		__APP_BUILT__: JSON.stringify(new Date().toISOString()),
		__APP_REPO__: JSON.stringify(repo)
	},
	plugins: [
		sveltekit({
			adapter: adapter({ out: 'build' }),
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					// style-Attribute (style:--tilt usw.) brauchen 'unsafe-inline'
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'blob:', 'data:'],
					'font-src': ['self', 'data:'],
					'connect-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'frame-ancestors': ['none']
				}
			}
		})
	]
});
