export function safeNext(next: string | null | undefined, fallback = '/'): string {
	if (typeof next !== 'string') return fallback;
	if (!next.startsWith('/') || next.startsWith('//')) return fallback;
	if (next.includes('\\')) return fallback;
	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
	return next;
}
