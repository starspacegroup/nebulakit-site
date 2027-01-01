/**
 * Saving an edit form must leave the saved values on screen.
 *
 * SvelteKit's enhance calls `form.reset()` after a successful action unless the
 * form asks it not to, and Svelte sets field values as properties, so a reset
 * empties every field whose data did not change. The next Save would then send
 * those blanks. The mock below follows that part of enhance's contract.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';

vi.mock('$app/forms', () => ({
	enhance: (form: HTMLFormElement, submit?: (input: unknown) => unknown) => {
		const onSubmit = async (event: Event) => {
			event.preventDefault();
			const update = async (options: { reset?: boolean } = {}) => {
				if (options.reset !== false) HTMLFormElement.prototype.reset.call(form);
			};
			const done = (await submit?.({
				formElement: form,
				submitter: null,
				cancel: () => {}
			})) as ((input: unknown) => Promise<void>) | undefined;
			if (done) await done({ result: { type: 'success' }, update });
			else await update();
		};
		form.addEventListener('submit', onSubmit);
		return { destroy: () => form.removeEventListener('submit', onSubmit) };
	}
}));

import { BLANK_GOOGLE_VALUES } from '../../src/lib/shop/google-form';
import AuctionsPage from '../../src/routes/admin/auctions/+page.svelte';
import ProductsPage from '../../src/routes/admin/products/+page.svelte';
import GooglePage from '../../src/routes/admin/products/google/+page.svelte';
import RedirectsPage from '../../src/routes/admin/redirects/+page.svelte';
import PricingPage from '../../src/routes/admin/settings/pricing/+page.svelte';
import SignInsPage from '../../src/routes/admin/sign-ins/+page.svelte';

/** What the form would send. */
function fields(form: Element): [string, string][] {
	return [...new FormData(form as HTMLFormElement)].map(([k, v]) => [k, String(v)]);
}

async function save(form: Element) {
	await fireEvent.submit(form);
	await new Promise((resolve) => setTimeout(resolve, 0));
}

const product = {
	id: 'p1',
	slug: 'blue-mug',
	active: true,
	price: '$12.50',
	values: {
		name: 'Blue mug',
		slug: 'blue-mug',
		description: 'Holds coffee.',
		price: '12.50',
		currency: 'usd',
		imageUrl: 'https://example.com/mug.jpg',
		type: 'digital',
		printfulVariantId: '42',
		active: true,
		google: { ...BLANK_GOOGLE_VALUES, brand: 'Acme', excluded: true }
	}
};

describe('saving keeps what is on screen', () => {
	it('a product edit', async () => {
		const { container } = render(ProductsPage, {
			data: { products: [product] } as never,
			form: null
		});
		const form = container.querySelector('form.edit')!;
		const before = fields(form);
		await save(form);
		expect(fields(form)).toEqual(before);
	});

	it('adding a product leaves the next one with its defaults', async () => {
		const { container } = render(ProductsPage, { data: { products: [] } as never, form: null });
		const form = container.querySelector('form.card')!;
		const defaults = fields(form);
		(form.querySelector('[name="name"]') as HTMLInputElement).value = 'Tote';
		await save(form);
		expect(fields(form)).toEqual(defaults);
	});

	it('a redirect edit', async () => {
		const { container } = render(RedirectsPage, {
			data: {
				redirects: [{ id: 'r1', fromPath: '/old', toPath: '/new', status: 301, hits: 2 }]
			} as never,
			form: null
		});
		const form = container.querySelector('form.row')!;
		const before = fields(form);
		await save(form);
		expect(fields(form)).toEqual(before);
	});

	it('starting an auction leaves the next one with its defaults', async () => {
		const { container } = render(AuctionsPage, {
			data: { products: [], auctions: [], timeZone: 'UTC' } as never,
			form: null
		});
		const form = container.querySelector('form.card')!;
		const defaults = fields(form);
		expect(defaults).toContainEqual(['pay_within_hours', '72']);
		await save(form);
		expect(fields(form)).toEqual(defaults);
	});

	it('Google listing settings', async () => {
		const { container } = render(GooglePage, {
			data: {
				feedUrls: { rss: '/f.xml', tsv: '/f.tsv' },
				audit: { site: [], problems: [], valid: 0, invalid: 0, withWarnings: 0, checked: 0 },
				settings: {
					defaultBrand: 'Acme',
					contentLanguage: 'en',
					shipCountries: 'US, CA',
					handlingDaysMin: '1',
					handlingDaysMax: '2',
					transitDaysMin: '3',
					transitDaysMax: '4',
					returnCategory: '',
					returnDays: '30',
					returnFees: 'free',
					returnFeeAmount: '5.00',
					returnMethods: ['mail'],
					returnCountries: 'US'
				},
				merchant: { accountId: '123', dataSourceId: '456', feedLabel: 'US' },
				serviceAccount: { configured: false },
				isOwner: true,
				problemLimit: 40
			} as never,
			form: null
		});
		for (const action of ['?/settings', '?/sync']) {
			const form = container.querySelector(`form[action="${action}"]`)!;
			const before = fields(form);
			await save(form);
			expect(fields(form)).toEqual(before);
		}
	});

	it('regional pricing', async () => {
		const { container } = render(PricingPage, {
			data: {
				settings: {
					enabled: true,
					strength: 0.5,
					maxDiscount: 0.6,
					scope: 'all',
					overrides: { IN: 0.4 }
				},
				yourCountry: 'IN',
				priceLevelIndexUpdated: '2026-01-01'
			} as never,
			form: null
		});
		const form = container.querySelector('form')!;
		const before = fields(form);
		await save(form);
		expect(fields(form)).toEqual(before);
	});

	it('sign-in tracking stays ticked', async () => {
		const { container } = render(SignInsPage, {
			data: {
				tracking: { enabled: true },
				sessions: [],
				events: [],
				summary: { last24h: { success: 0, failure: 0 }, last7d: { success: 0, failure: 0 } },
				retentionDays: 30,
				timeZone: 'UTC'
			} as never,
			form: null
		});
		const form = container.querySelector('form.card')!;
		await save(form);
		expect(fields(form)).toEqual([['enabled', 'on']]);
	});
});
