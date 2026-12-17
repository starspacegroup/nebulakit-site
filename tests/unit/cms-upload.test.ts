import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	ALLOWED_IMAGE_TYPES,
	buildMediaKey,
	isValidMediaKey,
	MAX_UPLOAD_BYTES,
	mediaTypeHeaders,
	mediaUrlForKey,
	sniffImageType,
	validateUpload
} from '../../src/lib/cms/upload';

describe('validateUpload', () => {
	it.each(Object.entries(ALLOWED_IMAGE_TYPES))('accepts %s and maps it to .%s', (type, ext) => {
		expect(validateUpload({ type, size: 1024 })).toEqual({ ok: true, ext });
	});

	it('rejects SVG, which is an image type but a stored-XSS vector', () => {
		const result = validateUpload({ type: 'image/svg+xml', size: 1024 });
		expect(result).toMatchObject({ ok: false });
		expect(ALLOWED_IMAGE_TYPES['image/svg+xml']).toBeUndefined();
	});

	it.each(['application/pdf', 'text/html', 'application/javascript', ''])(
		'rejects the non-image type %o',
		(type) => {
			expect(validateUpload({ type, size: 1024 })).toMatchObject({ ok: false });
		}
	);

	it('names the allowed formats in the rejection message', () => {
		const result = validateUpload({ type: 'application/pdf', size: 1024 });
		expect(result).toMatchObject({
			ok: false,
			error: expect.stringContaining('png, jpeg, gif, webp')
		});
	});

	it.each([0, -1, NaN, Infinity])('rejects the size %o as an empty upload', (size) => {
		expect(validateUpload({ type: 'image/png', size })).toEqual({
			ok: false,
			error: 'Empty upload'
		});
	});

	it('accepts a file of exactly the maximum size', () => {
		expect(validateUpload({ type: 'image/png', size: MAX_UPLOAD_BYTES })).toEqual({
			ok: true,
			ext: 'png'
		});
	});

	it('rejects a file one byte over the maximum', () => {
		expect(validateUpload({ type: 'image/png', size: MAX_UPLOAD_BYTES + 1 })).toMatchObject({
			ok: false,
			error: expect.stringContaining('max 10 MB')
		});
	});

	it('reports the offending size in whole megabytes', () => {
		expect(validateUpload({ type: 'image/png', size: 25 * 1024 * 1024 })).toMatchObject({
			error: expect.stringContaining('(25 MB)')
		});
	});

	it('checks the type before the size, so a bad type never reports a size error', () => {
		expect(validateUpload({ type: 'text/html', size: 0 })).toMatchObject({
			error: expect.stringContaining('Unsupported file type')
		});
	});
});

describe('media keys', () => {
	it('builds an R2 key under uploads/', () => {
		expect(buildMediaKey('png', 'abc-123')).toBe('uploads/abc-123.png');
	});

	it('builds the public URL for a key', () => {
		expect(mediaUrlForKey('uploads/abc-123.png')).toBe('/media/uploads/abc-123.png');
	});

	it('accepts the keys it generates itself', () => {
		expect(isValidMediaKey(buildMediaKey('webp', 'f47ac10b-58cc-4372-a567-0e02b2c3d479'))).toBe(
			true
		);
	});

	it.each([
		['a parent-directory traversal', 'uploads/../secrets.png'],
		['a traversal in the filename', 'uploads/..%2fsecrets.png'],
		['a doubled slash', 'uploads//secrets.png'],
		['a key outside uploads/', 'secrets/key.png'],
		['an absolute path', '/uploads/key.png'],
		['a bare filename', 'key.png'],
		['an empty key', ''],
		['a key with a space', 'uploads/my key.png'],
		['a key with a query string', 'uploads/key.png?raw=1']
	])('rejects %s', (_label, key) => {
		expect(isValidMediaKey(key)).toBe(false);
	});

	it('allows the characters a UUID filename actually needs', () => {
		expect(isValidMediaKey('uploads/a-B_9.0/nested.png')).toBe(true);
	});
});

describe('sniffImageType', () => {
	it.each([
		['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
		['image/jpeg', [0xff, 0xd8, 0xff]],
		['image/gif', [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]],
		['image/gif', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
		['image/webp', [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]]
	])('recognises %s', (type, bytes) => {
		expect(sniffImageType(new Uint8Array(bytes))).toBe(type);
	});

	it('returns null for anything else, including short and RIFF-but-not-WebP input', () => {
		const enc = (t: string) => new TextEncoder().encode(t);
		expect(sniffImageType(new Uint8Array())).toBeNull();
		expect(sniffImageType(new Uint8Array([0x89, 0x50]))).toBeNull();
		expect(sniffImageType(enc('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
		expect(sniffImageType(enc('%PDF-1.7'))).toBeNull();
		expect(sniffImageType(enc('RIFF....WAVEfmt '))).toBeNull();
		expect(sniffImageType(enc('GIF90a'))).toBeNull();
	});

	it('property: the answer depends only on the leading bytes', () => {
		fc.assert(
			fc.property(fc.uint8Array({ maxLength: 40 }), fc.uint8Array({ maxLength: 40 }), (a, b) => {
				const joined = new Uint8Array([...a, ...b]);
				const kind = sniffImageType(a);
				if (kind !== null && a.length >= 12) expect(sniffImageType(joined)).toBe(kind);
				if (kind === null) expect(sniffImageType(a)).toBeNull();
			})
		);
	});
});

describe('mediaTypeHeaders', () => {
	it('shows images, audio and video inline', () => {
		for (const t of ['image/png', 'IMAGE/JPEG', 'video/mp4', 'audio/mpeg']) {
			expect(mediaTypeHeaders(t)).toEqual({ 'Content-Type': t.toLowerCase() });
		}
	});
	it.each([
		undefined,
		'',
		'text/html',
		'image/svg+xml',
		'application/xml',
		'application/pdf',
		'text/javascript'
	])('serves %s as a download-only opaque type', (t) => {
		expect(mediaTypeHeaders(t)).toEqual({
			'Content-Type': 'application/octet-stream',
			'Content-Disposition': 'attachment'
		});
	});
});
