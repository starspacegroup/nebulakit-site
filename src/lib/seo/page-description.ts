/**
 * The search and share description of a builder page. The editor has no field for one, so it
 * is the first paragraph a reader sees. Pure: no `$app`, no DOM.
 */
import { BLOCK_LIBRARY, BREAKPOINTS } from '@nebulakit/builder/schema';

/** About what a search result shows before it cuts the text itself. */
export const MAX_DESCRIPTION = 160;

/** The minimum of a builder block this needs. */
interface BlockLike {
	type: string;
	props?: object;
	children?: BlockLike[];
	hide?: readonly string[];
}

/** At most {@link MAX_DESCRIPTION} characters, cut between words where there is a space. */
function shorten(value: string): string {
	// By code point, so a cut never leaves half a surrogate pair.
	const chars = [...value];
	if (chars.length <= MAX_DESCRIPTION) return value;
	const room = chars.slice(0, MAX_DESCRIPTION).join('');
	const space = room.lastIndexOf(' ');
	const kept = space > 0 ? room.slice(0, space) : chars.slice(0, MAX_DESCRIPTION - 1).join('');
	return `${kept.trimEnd()}…`;
}

/** The first paragraph in reading order (depth first), or '' when the page has none. */
export function documentDescription(document: { blocks: BlockLike[] }): string {
	const visit = (blocks: BlockLike[]): string => {
		for (const block of blocks) {
			if (BREAKPOINTS.every((b) => block.hide?.includes(b))) continue;
			const raw = (block.props as { text?: unknown } | undefined)?.text;
			if (block.type === 'text' && typeof raw === 'string') {
				const flat = raw.replace(/\s+/g, ' ').trim();
				// The starter text is an unfinished block, not a description of the page.
				if (flat && flat !== BLOCK_LIBRARY.text.defaults.text) return shorten(flat);
			}
			const inner = block.children ? visit(block.children) : '';
			if (inner) return inner;
		}
		return '';
	};
	return visit(document.blocks);
}
