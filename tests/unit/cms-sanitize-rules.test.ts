/**
 * Rule-level tests for $lib/cms/sanitize: URL schemes, embed props limits,
 * rel/target/size attribute handling. Complements cms-sanitize.test.ts.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { sanitizeCmsUrl, sanitizeHtml, sanitizeRichtextFields } from '../../src/lib/cms/sanitize';

const esc = (o: unknown) => JSON.stringify(o).replace(/"/g, '&quot;');
const embed = (props: unknown) => `<div data-svelte-embed="demo" data-props="${esc(props)}"></div>`;

describe('sanitizeCmsUrl', () => {
	it('rejects empty, protocol-relative and control-only values', () => {
		expect(sanitizeCmsUrl('')).toBeNull();
		expect(sanitizeCmsUrl('  \u0001\u0002 ')).toBeNull();
		expect(sanitizeCmsUrl('//evil.example/x')).toBeNull();
		expect(sanitizeCmsUrl('\\\\evil.example')).toBeNull();
	});

	it('allows mailto/tel for links but not for images', () => {
		expect(sanitizeCmsUrl('mailto:a@b.co')).toBe('mailto:a@b.co');
		expect(sanitizeCmsUrl('tel:+15551234')).toBe('tel:+15551234');
		expect(sanitizeCmsUrl('mailto:a@b.co', true)).toBeNull();
		expect(sanitizeCmsUrl('https://x.test/a.png', true)).toBe('https://x.test/a.png');
	});

	it('treats a colon after the path start as part of a relative path', () => {
		expect(sanitizeCmsUrl('/a:b')).toBe('/a:b');
		expect(sanitizeCmsUrl('?q=javascript:1')).toBe('?q=javascript:1');
	});

	it('decodes numeric and named entities before judging the scheme', () => {
		expect(sanitizeCmsUrl('&#106;avascript:alert(1)')).toBeNull();
		expect(sanitizeCmsUrl('&#x6A;avascript&colon;alert(1)')).toBeNull();
		expect(sanitizeCmsUrl('java&Tab;script:alert(1)')).toBeNull();
		expect(sanitizeCmsUrl('&#0;&#x110000;javascript:1')).toBeNull();
		expect(sanitizeCmsUrl('/a&amp;b&lt;&gt;&quot;&apos;&NewLine;')).not.toBeNull();
	});

	it('property: no accepted URL ever resolves to a script-capable scheme', () => {
		const schemes = ['javascript', 'data', 'vbscript', 'file'];
		fc.assert(
			fc.property(
				fc.constantFrom(...schemes),
				fc.array(fc.constantFrom('\t', '\n', '\u0000', ' '), { maxLength: 3 }),
				fc.string({ maxLength: 12 }),
				(scheme, junk, rest) => {
					const mixed = scheme
						.split('')
						.map((c, i) => (i % 2 ? c.toUpperCase() : c) + (i === 2 ? junk.join('') : ''))
						.join('');
					const out = sanitizeCmsUrl(`${mixed}:${rest}`);
					if (out !== null) {
						const normal = out.replace(/\s/g, '').toLowerCase();
						expect(normal.startsWith(`${scheme}:`)).toBe(false);
					}
				}
			)
		);
	});
});

describe('sanitizeHtml attribute rules', () => {
	it('returns empty string for non-strings and empty input', () => {
		expect(sanitizeHtml('')).toBe('');
		expect(sanitizeHtml(undefined as unknown as string)).toBe('');
		expect(sanitizeHtml(5 as unknown as string)).toBe('');
	});

	it('drops unsafe href/src but keeps safe ones', () => {
		expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
		expect(sanitizeHtml('<a href="https://ok.test/?a=1&b=2">x</a>')).toContain(
			'href="https://ok.test'
		);
		expect(sanitizeHtml('<img src="mailto:a@b.co" alt="x">')).not.toContain('src=');
	});

	it('only keeps target=_blank and forces noopener noreferrer on it', () => {
		expect(sanitizeHtml('<a href="/x" target="_self">x</a>')).not.toContain('target');
		const out = sanitizeHtml('<a href="/x" target="_BLANK">x</a>');
		expect(out).toContain('target="_blank"');
		expect(out).toContain('rel="noopener noreferrer"');
	});

	it('filters rel tokens, dedupes them and merges with the forced ones', () => {
		const out = sanitizeHtml('<a href="/x" target="_blank" rel="Nofollow evil nofollow ugc">x</a>');
		expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
		expect(sanitizeHtml('<a href="/x" rel="evil bogus">x</a>')).not.toContain('rel=');
		expect(sanitizeHtml('<a href="/x" rel="sponsored">x</a>')).toContain('rel="sponsored"');
	});

	it('validates width/height and ol start as bounded integers', () => {
		expect(sanitizeHtml('<img src="/a.png" width="100" height="50">')).toContain('width="100"');
		expect(sanitizeHtml('<img src="/a.png" width="0">')).not.toContain('width');
		expect(sanitizeHtml('<img src="/a.png" width="4097">')).not.toContain('width');
		expect(sanitizeHtml('<img src="/a.png" height="1.5">')).not.toContain('height');
		expect(sanitizeHtml('<img src="/a.png" height="abc">')).not.toContain('height');
		expect(sanitizeHtml('<ol start="5"><li>a</li></ol>')).toContain('start="5"');
		expect(sanitizeHtml('<ol start="999999"><li>a</li></ol>')).toContain('start="999999"');
		expect(sanitizeHtml('<ol start="1000001"><li>a</li></ol>')).not.toContain('start');
	});

	it('property: width is kept iff it is an integer in 1..4096', () => {
		fc.assert(
			fc.property(fc.integer({ min: -10, max: 5000 }), (n) => {
				const out = sanitizeHtml(`<img src="/a.png" width="${n}">`);
				expect(out.includes('width=')).toBe(n >= 1 && n <= 4096);
			})
		);
	});
});

describe('sanitizeHtml embeds', () => {
	it('keeps a valid embed and normalizes its props', () => {
		const out = sanitizeHtml(embed({ a: 1, b: [true, null, 'x'], c: { d: 2 } }));
		expect(out).toContain('data-svelte-embed="demo"');
		expect(out).toContain('data-props=');
	});

	it('drops an invalid embed name', () => {
		expect(sanitizeHtml('<div data-svelte-embed="bad name!"></div>')).not.toContain(
			'data-svelte-embed'
		);
	});

	it('drops props that are not a plain object', () => {
		expect(sanitizeHtml(embed([1, 2]))).not.toContain('data-props');
		expect(sanitizeHtml(embed('str'))).not.toContain('data-props');
		expect(sanitizeHtml(embed(null))).not.toContain('data-props');
		expect(sanitizeHtml('<div data-svelte-embed="demo" data-props="{nope"></div>')).not.toContain(
			'data-props'
		);
	});

	it('drops props with forbidden keys, bad keys, deep nesting or oversize values', () => {
		expect(
			sanitizeHtml(`<div data-svelte-embed="demo" data-props="{&quot;__proto__&quot;:1}"></div>`)
		).not.toContain('data-props');
		expect(sanitizeHtml(embed({ '1bad': 1 }))).not.toContain('data-props');
		expect(sanitizeHtml(embed({ constructor: 1 }))).not.toContain('data-props');
		let deep: unknown = 1;
		for (let i = 0; i < 8; i++) deep = { k: deep };
		expect(sanitizeHtml(embed(deep))).not.toContain('data-props');
		expect(sanitizeHtml(embed({ a: 'x'.repeat(4097) }))).not.toContain('data-props');
		expect(sanitizeHtml(embed({ a: Array.from({ length: 65 }, (_, i) => i) }))).not.toContain(
			'data-props'
		);
		const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, i]));
		expect(sanitizeHtml(embed(many))).not.toContain('data-props');
	});

	it('drops props whose serialized form is oversize even if each part passes', () => {
		const props = Object.fromEntries(
			Array.from({ length: 4 }, (_, i) => [`k${i}`, 'y'.repeat(1500)])
		);
		expect(sanitizeHtml(embed(props))).not.toContain('data-props');
	});

	it('drops a raw data-props attribute longer than the limit', () => {
		const big = `<div data-svelte-embed="demo" data-props="${'a'.repeat(5000)}"></div>`;
		expect(sanitizeHtml(big)).not.toContain('data-props');
	});

	it('drops data-props that has no embed name beside it', () => {
		const out = sanitizeHtml(`<div data-props="${esc({ a: 1 })}"></div>`);
		expect(out).not.toContain('data-props');
	});
});

describe('sanitizeRichtextFields', () => {
	it('sanitizes only richtext string fields and copies the rest', () => {
		const fields = { body: '<script>x</script><p>a</p>', title: '<b>t</b>', n: 3 };
		const out = sanitizeRichtextFields(fields, [
			{ name: 'body', type: 'richtext' },
			{ name: 'n', type: 'richtext' },
			{ name: 'title', type: 'text' }
		] as never);
		expect(out.body).toBe('<p>a</p>');
		expect(out.title).toBe('<b>t</b>');
		expect(out.n).toBe(3);
		expect(fields.body).toContain('script');
	});
});
