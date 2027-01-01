import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { documentDescription, MAX_DESCRIPTION } from '../../src/lib/seo/page-description';

const text = (value: string, extra: object = {}) => ({
	type: 'text',
	props: { text: value },
	...extra
});

describe('documentDescription', () => {
	it('takes the first paragraph, on one line', () => {
		const document = {
			blocks: [
				{ type: 'heading', props: { text: 'About us' } },
				text('  We make\n\nthings   by hand. '),
				text('A second paragraph.')
			]
		};
		expect(documentDescription(document)).toBe('We make things by hand.');
	});

	it('looks inside sections and columns, in reading order', () => {
		const document = {
			blocks: [
				{
					type: 'section',
					props: {},
					children: [
						{
							type: 'columns',
							props: {},
							children: [{ type: 'column', props: {}, children: [text('Nested first.')] }]
						}
					]
				},
				text('Later.')
			]
		};
		expect(documentDescription(document)).toBe('Nested first.');
	});

	it('skips blank text, the untouched starter text and blocks hidden everywhere', () => {
		const everywhere = ['mobile', 'tablet', 'desktop'];
		const document = {
			blocks: [
				text('   '),
				text('Write something here.'),
				text('Nobody sees this.', { hide: everywhere }),
				{
					type: 'section',
					props: {},
					hide: everywhere,
					children: [text('Nor this.')]
				},
				text('Seen on a phone only.', { hide: ['tablet', 'desktop'] })
			]
		};
		expect(documentDescription(document)).toBe('Seen on a phone only.');
	});

	it('is empty for a page with no paragraph', () => {
		expect(documentDescription({ blocks: [] })).toBe('');
		expect(documentDescription({ blocks: [{ type: 'text' }] })).toBe('');
	});

	it('cuts a long paragraph between words and marks the cut', () => {
		const out = documentDescription({ blocks: [text('word '.repeat(100))] });
		expect(out.endsWith('word…')).toBe(true);
		expect([...out].length).toBeLessThanOrEqual(MAX_DESCRIPTION);
	});

	it('cuts inside a run of text that has no space', () => {
		const out = documentDescription({ blocks: [text('a'.repeat(500))] });
		expect(out).toBe(`${'a'.repeat(MAX_DESCRIPTION - 1)}…`);
	});

	it('never exceeds the limit, splits a character or invents text', () => {
		fc.assert(
			fc.property(fc.string({ unit: 'grapheme', maxLength: 600 }), (value) => {
				const out = documentDescription({ blocks: [text(value)] });
				const flat = value.replace(/\s+/g, ' ').trim();
				expect([...out].length).toBeLessThanOrEqual(MAX_DESCRIPTION);
				expect(out.isWellFormed()).toBe(true);
				expect(flat.startsWith(out.replace(/…$/, ''))).toBe(true);
			})
		);
	});
});
