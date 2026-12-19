/**
 * Single source of truth for app identity, branding, and local-dev config.
 *
 * Surfaces that cannot import this module — wrangler.toml, tests, docs,
 * src/app.html, static/site.webmanifest — are updated by hand, in the same
 * change. There is no rebranding script.
 *
 * Everything that runs (Vite, Playwright, and every Svelte component) imports its
 * name/port/URL from here, so these values live in exactly one place.
 *
 * This module must stay dependency-free (no `$app`, no Node APIs) so that
 * vite.config.ts and playwright.config.ts can import it directly.
 */
export const site = {
	/** Product name shown in the UI, page titles, and social meta. */
	name: 'NebulaKit',
	/** Short name for tight spaces (browser tab, PWA `short_name`). */
	shortName: 'NebulaKit',
	/** One-line tagline for the footer and hero. */
	tagline: 'The home of NebulaKit — an independent Cloudflare-native platform.',
	/** Longer description for the meta description and OG/Twitter cards. */
	description:
		'The site for NebulaKit, an independent Cloudflare-native platform for content management, authentication, AI chat, first-party analytics, and agent-ready publishing.',
	/**
	 * URL-safe slug. Drives the Cloudflare resource names in wrangler.toml
	 * (`<slug>-db`, `<slug>-files`, `<slug>-queue`) and the credential form field
	 * identifiers in utils/form-fields.ts.
	 */
	slug: 'nebulakit-site',
	/** Local dev + preview port. Owned here; Vite and Playwright both read it. */
	devPort: 4278,
	/** Production URL, no trailing slash. Used for canonical + OG URLs. */
	url: 'https://nebulakit.starspace.group',
	/** Default share image for OG/Twitter cards: root-relative path, alt text, pixel size. */
	ogImage: {
		src: '/og-image.png',
		alt: 'NebulaKit — The home of NebulaKit, an independent Cloudflare-native platform.',
		width: 1200,
		height: 630
	},
	/** GitHub repository in `owner/name` form. */
	repo: 'starspacegroup/nebulakit-site',
	/** Attribution shown in the footer. */
	author: '*Space',
	/** URL for the footer attribution link. */
	authorUrl: 'https://starspace.group',
	/**
	 * Work offline: register `src/service-worker.ts`, which precaches the build and serves pages
	 * network-first with `/offline.html` as the fallback. Off by default. Turning it back off
	 * unregisters the worker and deletes its caches on the next visit. Never caches `/admin`,
	 * `/api`, `/auth`, `/setup`, `/cart`, or any private response. See docs/OFFLINE.md.
	 */
	offline: false as boolean
} as const;

/**
 * Colours for transactional email (`src/lib/emails/templates.ts`).
 *
 * The one place literal colours are allowed outside `app.css`: email clients
 * ignore CSS custom properties and often strip `<style>`, so a template can
 * only use inlined literals. Keep them here, not in the templates, and set
 * them to the brand in `bun run customize`. Templates also accept a theme
 * argument, so a caller can override per message.
 */
export const emailTheme = {
	/** Page background behind the card. */
	background: '#f4f4f7',
	/** The card the message sits on. */
	surface: '#ffffff',
	/** Header bar behind the site name, and the button. */
	accent: '#3b3f8f',
	/** Text on the accent colour. */
	onAccent: '#ffffff',
	/** Body copy. */
	text: '#1f2230',
	/** Footer and secondary copy. */
	muted: '#6b7080',
	/** Rules between table rows. */
	border: '#e2e4ec'
} as const;

/**
 * The StarSpace Dashboard that the "Add to StarSpace Dashboard" button on `/admin/analytics`
 * sends the owner to. Public, https only; the button never targets any other origin.
 * See docs/ADMIN_STATS.md, "One-click connect".
 */
export const DASHBOARD_URL = 'https://dashboard.starspace.group';

/** Full GitHub URL, derived from {@link site.repo}. */
export const repoUrl = `https://github.com/${site.repo}`;

/** The NebulaKit project itself (the template), not this marketing site's repo. Footer and hero link here. */
export const projectRepoUrl = `https://github.com/${site.repo.split('/')[0]}/NebulaKit`;
