import { goto } from '$app/navigation';
import { showCommandPalette } from '$lib/stores/commandPalette';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from '../../src/routes/+page.svelte';

// Mock $app/navigation
vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

// The page reads `$page.url.searchParams` to surface auth error toasts. Outside a
// SvelteKit runtime there is no page store to subscribe to, which is what kept this
// whole file skipped. A plain readable store satisfies the contract the component
// actually uses, so the landing page can be tested like any other component.
vi.mock('$app/stores', async () => {
	const { readable } = await import('svelte/store');
	return {
		page: readable({ url: new URL('http://localhost/') })
	};
});

// This is the marketing site's front door — the copy here is the product pitch, so
// it is asserted rather than left to drift.
describe('Home Page Hero', () => {
	beforeEach(() => {
		// Reset the command palette store before each test
		showCommandPalette.set(false);
	});

	afterEach(() => {
		showCommandPalette.set(false);
	});

	it('should render the main title', () => {
		render(Page);
		const title = screen.getByText('NebulaKit');
		expect(title).toBeTruthy();
	});

	it('should declare a canonical url for the landing page', () => {
		render(Page);
		// This is the page most likely to be linked and shared, so it needs to say
		// which URL is the real one.
		const canonical = document.querySelector('link[rel="canonical"]');
		expect(canonical?.getAttribute('href')).toBe('https://nebulakit.starspace.group');
	});

	it('should render the subtitle with correct text', () => {
		render(Page);
		// The subhead is broken up by inline tech icons, so match the container's
		// text rather than a single text node.
		const subtitle = document.querySelector('.subtitle');
		expect(subtitle?.textContent).toMatch(/A production-ready/i);
		expect(subtitle?.textContent).toMatch(/SvelteKit template powered by/i);
		expect(subtitle?.textContent).toMatch(/Cloudflare's full stack/i);
	});

	it('should lead with the "Use this template" call to action', () => {
		render(Page);
		const cta = screen.getAllByRole('link', { name: /Use this template/i })[0];
		expect(cta).toBeTruthy();
		// Must point at the template repo's generate flow, not this marketing repo —
		// sending people here would hand them the site instead of the starter.
		expect(cta.getAttribute('href')).toBe('https://github.com/starspacegroup/NebulaKit/generate');
	});

	it('sends "Read the docs" to this site\'s own documentation page', () => {
		// It pointed at the GitHub repo root, which is a file listing rather than
		// documentation, and took the reader off the site to find it.
		render(Page);

		expect(screen.getByRole('link', { name: /read the docs/i })).toHaveAttribute(
			'href',
			'/documentation'
		);
	});

	it('points at the sites built with NebulaKit from the hero', () => {
		render(Page);

		expect(screen.getByRole('link', { name: /see sites built with it/i })).toHaveAttribute(
			'href',
			'#built-with'
		);
		expect(document.getElementById('built-with')).toBeTruthy();
	});

	it('gives drag-and-drop a feature card that is itself the link', () => {
		render(Page);

		const card = screen.getByRole('link', { name: /drag & drop/i });

		expect(card).toHaveAttribute('href', '/components');
		expect(card).toHaveTextContent(/see the components/i);
	});

	it('lists every capability ported from the template as a feature card', () => {
		const { container } = render(Page);
		const titles = [...container.querySelectorAll('.feature-card .feature-title')].map((t) =>
			t.textContent?.trim()
		);
		for (const title of [
			'Page Builder',
			'Site API and API Keys',
			'Shop with Stripe',
			'Transactional Email',
			'Regional Pricing',
			'Roles and Permissions',
			'Audit Log and Sign-in Tracking',
			'Scheduled Jobs',
			'SEO Toolkit',
			'Security Hardening',
			'Encrypted Secrets'
		]) {
			expect(titles, title).toContain(title);
		}
	});

	it('keeps the feature grid even in two, three and four columns', () => {
		const { container } = render(Page);
		// 24 divides by 2, 3 and 4, so no breakpoint ends on a short row.
		expect(container.querySelectorAll('.features-grid > .feature-card')).toHaveLength(24);
	});

	it('gives every feature card an icon, a title and a description', () => {
		const { container } = render(Page);
		for (const card of container.querySelectorAll('.feature-card')) {
			expect(card.querySelector('.feature-icon svg')).toBeTruthy();
			expect(card.querySelector('.feature-title')?.textContent?.trim()).toBeTruthy();
			expect(card.querySelector('.feature-description')?.textContent?.trim()).toBeTruthy();
		}
	});

	it('says off by default for the features that are off by default', () => {
		const { container } = render(Page);
		const text = (title: string) =>
			[...container.querySelectorAll('.feature-card')].find(
				(c) => c.querySelector('.feature-title')?.textContent?.trim() === title
			)?.textContent ?? '';
		expect(text('Regional Pricing')).toMatch(/off by default/i);
		expect(text('Audit Log and Sign-in Tracking')).toMatch(/off by default/i);
	});

	it('colours the new cards only with CSS variables', () => {
		const { container } = render(Page);
		for (const el of container.querySelectorAll('.feature-card [fill], .feature-card [stroke]')) {
			for (const attr of ['fill', 'stroke']) {
				const v = el.getAttribute(attr);
				if (v && v !== 'none') expect(v).toMatch(/^var\(--color-/);
			}
		}
	});

	it('should render the value propositions', () => {
		render(Page);
		expect(screen.getByText('Deploy in minutes')).toBeTruthy();
		expect(screen.getByText('Real auth, not a stub')).toBeTruthy();
		expect(screen.getByText('Tested by default')).toBeTruthy();
		expect(screen.getByText('Complete, not a skeleton')).toBeTruthy();
	});

	it('should render the search input with placeholder', () => {
		render(Page);
		const searchInput = screen.getByPlaceholderText('Start typing or ask something...');
		expect(searchInput).toBeTruthy();
	});

	it('should render all command options', () => {
		render(Page);
		expect(screen.getByText('Log in')).toBeTruthy();
		expect(screen.getByText('Sign up')).toBeTruthy();
		expect(screen.getByText('Ask something...')).toBeTruthy();
	});

	it('should navigate to login page when Log in is clicked', async () => {
		render(Page);
		const loginButton = screen.getByText('Log in').closest('button');
		expect(loginButton).toBeTruthy();

		if (loginButton) {
			await fireEvent.click(loginButton);
			expect(goto).toHaveBeenCalledWith('/auth/login');
		}
	});

	it('should navigate to signup page when Sign up is clicked', async () => {
		render(Page);
		const signupButton = screen.getByText('Sign up').closest('button');
		expect(signupButton).toBeTruthy();

		if (signupButton) {
			await fireEvent.click(signupButton);
			expect(goto).toHaveBeenCalledWith('/auth/signup');
		}
	});

	it('should navigate to chat page when Ask something is clicked', async () => {
		render(Page);
		const askButton = screen.getByText('Ask something...').closest('button');
		expect(askButton).toBeTruthy();

		if (askButton) {
			await fireEvent.click(askButton);
			expect(goto).toHaveBeenCalledWith('/chat');
		}
	});

	it('should open command palette when search input is clicked', async () => {
		render(Page);
		const searchInput = screen.getByPlaceholderText(
			'Start typing or ask something...'
		) as HTMLInputElement;

		await fireEvent.click(searchInput);

		// Check if command palette store is set to true
		expect(get(showCommandPalette)).toBe(true);
	});

	it('should open command palette when search input is focused', async () => {
		render(Page);
		const searchInput = screen.getByPlaceholderText('Start typing or ask something...');

		await fireEvent.focus(searchInput);

		// Check if command palette store is set to true
		expect(get(showCommandPalette)).toBe(true);
	});

	it('should open command palette when typing in search input', async () => {
		render(Page);
		const searchInput = screen.getByPlaceholderText('Start typing or ask something...');

		await fireEvent.keyDown(searchInput, { key: 'a' });

		// Check if command palette store is set to true
		expect(get(showCommandPalette)).toBe(true);
	});

	it('should render cosmic background elements', () => {
		const { container } = render(Page);

		// Check for cosmic background
		const cosmicBg = container.querySelector('.cosmic-bg');
		expect(cosmicBg).toBeTruthy();

		// The live field, server-rendered as a still SVG first and hidden from
		// assistive technology as decoration.
		const field = container.querySelector('.cosmic-bg .hero-field');
		expect(field).toBeTruthy();
		expect(field?.getAttribute('aria-hidden')).toBe('true');
		expect(field?.querySelectorAll('svg.still .stars circle').length).toBeGreaterThan(50);
		expect(field?.querySelectorAll('svg.still .dust circle').length).toBeGreaterThan(20);
		expect(field?.querySelector('canvas')).toBeTruthy();

		// Check for planets
		const planets = container.querySelectorAll('.planet');
		expect(planets.length).toBeGreaterThan(0);
	});

	it('should render AI indicator with animation bars', () => {
		const { container } = render(Page);
		const bars = container.querySelectorAll('.bar');
		expect(bars.length).toBe(3);
	});

	it('should have accessible search input', () => {
		render(Page);
		const searchInput = screen.getByLabelText('Search or ask a question');
		expect(searchInput).toBeTruthy();
	});
});

/**
 * The Lighthouse scorecard.
 *
 * The reports are static files that Cloudflare Pages serves; they are not
 * SvelteKit routes. That distinction is invisible until it bites, so it is
 * asserted here rather than discovered in production again.
 */
describe('Home Page Lighthouse scores', () => {
	it('computes the headline from the floor, not an average', () => {
		// An average of 100 and a floor of 100 are the same number today. Only
		// the floor stays honest the day one page slips, so that is the one the
		// headline is wired to.
		const { container } = render(Page);
		const headline = container.querySelector('.lh-floor-num')?.textContent?.trim();
		const dials = [...container.querySelectorAll('.lh-cat .ring')].map((r) =>
			Number(r.textContent?.trim())
		);
		expect(Number(headline)).toBe(Math.min(...dials));
	});

	it('states the coverage rather than apologising for it', () => {
		// The figure being a floor is a reason to compute it that way, not copy.
		// "The lowest score anywhere" under a 100 reads as a hedge; while every
		// audit is perfect the label says what the number actually covers.
		const { container } = render(Page);
		const label = container.querySelector('.lh-floor-label')?.textContent ?? '';
		expect(label).toMatch(/every page/i);
		expect(label).toMatch(/every category/i);
		expect(label).not.toMatch(/lowest/i);
	});

	it('draws one dial per category rather than one per cell', () => {
		// The old version printed eleven pages times four categories as
		// forty-four cells that all said 100. Four is the whole point.
		const { container } = render(Page);
		expect(container.querySelectorAll('.lh-cat .ring')).toHaveLength(4);
	});

	it('names each category and its destination to a screen reader', () => {
		// The name lives on the link, not on the dial inside it: with both, a
		// screen reader reads the category twice. The label also has to say the
		// link opens a LIVE analysis — the dial is our stored aggregate, and
		// nobody should be told they are opening the number they just clicked.
		const { container } = render(Page);
		const named = [...container.querySelectorAll('.lh-cat-link')].map((a) =>
			a.getAttribute('aria-label')
		);
		expect(named).toHaveLength(4);
		for (const [i, category] of [
			'Performance',
			'Accessibility',
			'Best practices',
			'SEO'
		].entries()) {
			expect(named[i]).toContain(category);
			expect(named[i]).toContain('out of 100');
			expect(named[i]).toMatch(/live PageSpeed Insights/i);
		}
		// The dial itself stays silent, so the category is announced once.
		for (const ring of container.querySelectorAll('.lh-cat .ring')) {
			expect(ring.getAttribute('aria-label')).toBe('100 out of 100');
		}
	});

	it('links every dial to a live PageSpeed Insights run of this origin', () => {
		const { container } = render(Page);
		const links = [...container.querySelectorAll('.lh-cat-link')];
		expect(links).toHaveLength(4);
		for (const link of links) {
			const href = link.getAttribute('href') ?? '';
			expect(href).toContain('https://pagespeed.web.dev/analysis');
			// The origin the reader is on, so a preview links to itself.
			expect(href).toContain(encodeURIComponent('http://localhost/'));
			// The preset the stored run used, so what opens is comparable.
			expect(href).toContain('form_factor=desktop');
			expect(link).toHaveAttribute('target', '_blank');
			expect(link).toHaveAttribute('rel', 'noopener noreferrer');
		}
	});

	it('carries no per-page links any more', () => {
		// The eleven report chips were removed. The reports themselves are still
		// deployed and still reachable by URL; nothing on this page points at
		// them, and the footnote now says to reproduce the run rather than
		// implying a row to click.
		const { container } = render(Page);
		expect(container.querySelectorAll('.lh-chip')).toHaveLength(0);
		expect(container.querySelectorAll('a[href^="/lighthouse/"]')).toHaveLength(0);
	});

	it('counts the audits instead of asserting them in prose', () => {
		// If a score drops the sentence has to change on its own, without
		// anyone remembering to edit the copy.
		const { container } = render(Page);
		const coverage = container.querySelector('.lh-coverage')?.textContent ?? '';
		// 12 pages (6 template, 6 site) x 4 categories, every one at 100.
		expect(coverage).toMatch(/\b48\b[\s\S]*\b48\b/);
		expect(coverage).toContain('12 public pages');
	});
});

// Real sites made with the template are the strongest proof on the page. Each
// ships a light and a dark capture, and the one shown follows data-theme
// (AGENTS.md §10), so both must be in the markup with matching sizes.
describe('Home Page Built With section', () => {
	it('links every live site built with NebulaKit', async () => {
		const { builtWith } = await import('../../src/lib/built-with');
		render(Page);
		expect(screen.getByRole('heading', { name: /built with nebulakit/i })).toBeTruthy();
		for (const entry of builtWith) {
			const link = document.querySelector(`.built-with a[href="${entry.url}"]`);
			expect(link, entry.url).toBeTruthy();
		}
	});

	it('ships a light and a dark capture of the same size for each site', async () => {
		const { builtWith } = await import('../../src/lib/built-with');
		render(Page);
		for (const entry of builtWith) {
			const light = document.querySelector(`img[src^="/built-with/${entry.slug}-light.webp?v="]`);
			const dark = document.querySelector(`img[src^="/built-with/${entry.slug}-dark.webp?v="]`);
			expect(light, entry.slug).toBeTruthy();
			expect(dark, entry.slug).toBeTruthy();
			expect(light?.getAttribute('width')).toBe(dark?.getAttribute('width'));
			expect(light?.getAttribute('height')).toBe(dark?.getAttribute('height'));
			expect(light?.getAttribute('alt')).toBe(dark?.getAttribute('alt'));
			expect(light?.getAttribute('loading')).toBe('lazy');
		}
	});

	it('has a capture on disk for every listed site', async () => {
		const { builtWith } = await import('../../src/lib/built-with');
		const { existsSync } = await import('node:fs');
		for (const entry of builtWith) {
			for (const mode of ['light', 'dark']) {
				expect(
					existsSync(`static/built-with/${entry.slug}-${mode}.webp`),
					`${entry.slug}-${mode}`
				).toBe(true);
			}
		}
	});
});

// Lighthouse's own audit of this page flagged both of these (accessibility 96):
// a link's accessible name must contain its visible text, in order
// (label-content-name-mismatch), and a link inside a sentence needs more than
// colour to stand out (link-in-text-block).
describe('Home Page Lighthouse section accessibility', () => {
	it('names each score dial starting with the text it shows', () => {
		const { container } = render(Page);
		const links = [...container.querySelectorAll('.lh-cat-link')];
		expect(links.length).toBeGreaterThan(0);
		for (const link of links) {
			const visible = (link.textContent ?? '').replace(/\s+/g, ' ').trim();
			expect(link.getAttribute('aria-label')?.startsWith(visible), visible).toBe(true);
		}
	});

	it('puts a big link to the module library straight under the hero', () => {
		render(Page);
		const link = screen.getByRole('link', { name: /browse the modules/i });
		expect(link).toHaveAttribute('href', '/modules');
		const band = link.closest('section');
		const features = document.querySelector('section.features');
		expect(
			band && features && band.compareDocumentPosition(features) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	});
});
