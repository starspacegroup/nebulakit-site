import type { PlaywrightTestConfig } from '@playwright/test';
import { site } from './src/lib/site.config';

const config: PlaywrightTestConfig = {
	webServer: {
		command: 'npm run dev',
		port: site.devPort,
		reuseExistingServer: !process.env.CI
	},
	testDir: 'tests/e2e',
	testMatch: /(.+\.)?(test|spec)\.[jt]s/,
	// CI runs the accessibility gate as its own step (docs/ACCESSIBILITY.md), so it skips it here.
	testIgnore: process.env.E2E_SKIP_A11Y ? /accessibility.*\.test\.ts/ : undefined,
	use: {
		baseURL: `http://localhost:${site.devPort}`,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure'
	},
	retries: process.env.CI ? 2 : 0,
	reporter: process.env.CI ? 'github' : 'list'
};

export default config;
