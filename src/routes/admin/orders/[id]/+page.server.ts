import { error, fail } from '@sveltejs/kit';
import {
	CommerceConflictError,
	formatMoney,
	getOrder,
	giftOwnerOf,
	listOrderPaymentEvents,
	transitionOrder
} from '@nebulakit/commerce';
import { requirePermission } from '$lib/server/auth-guards';
import { adminMoves, notifyOrderStatus } from '$lib/server/order-moves';
import {
	isPiiRevealed,
	maskEmail,
	maskGeneric,
	maskName,
	PII_REVEAL_COOKIE
} from '$lib/server/pii-mask';
import type { Actions, PageServerLoad } from './$types';

/**
 * /admin/orders/[id]: one order — its lines, the server's totals, the regional pricing audit, and
 * its payment history as Stripe reported it (payments, declines, cancellations, refunds). The one
 * write is moving the status (`?/status`, the same moves and emails as PATCH /api/v1/orders/[id]);
 * refunds are made in Stripe (the link opens its search on the payment reference). Email and address
 * are masked unless PII is revealed.
 */
export const load: PageServerLoad = async ({ params, locals, platform, cookies }) => {
	requirePermission(locals, 'shop');
	const db = platform?.env?.DB;
	if (!db) throw error(503, 'The site database is not available');
	const order = await getOrder(db, params.id);
	if (!order) throw error(404, 'Order not found');
	const reveal = isPiiRevealed(locals.user, cookies.get(PII_REVEAL_COOKIE));
	const money = (minor: number, currency = order.currency) => formatMoney(minor, currency);
	const events = await listOrderPaymentEvents(db, order.id);
	const address = order.shippingAddress;
	// A digital gift has no address: staff deliver it to the list owner's account email.
	let digitalGiftTo: string | null = null;
	if (order.wishlistId && !address) {
		const gift = await giftOwnerOf(db, order.id);
		const owner = gift
			? await db
					.prepare('SELECT email FROM users WHERE id = ?')
					.bind(gift.ownerId)
					.first<{ email: string | null }>()
			: null;
		if (owner?.email) digitalGiftTo = reveal ? owner.email : maskEmail(owner.email);
	}
	return {
		order: {
			id: order.id,
			ref: order.id.slice(0, 8),
			status: order.status,
			moves: adminMoves(order.status, order.paymentProvider),
			fulfillmentReference: order.fulfillmentReference,
			isGift: !!order.wishlistId,
			email: reveal ? order.email : maskEmail(order.email),
			digitalGiftTo,
			created: order.createdAt,
			updated: order.updatedAt,
			address: address
				? {
						name: reveal ? address.name : maskName(address.name),
						lines: reveal
							? [address.line1, address.line2, address.city, address.state, address.postalCode]
									.filter(Boolean)
									.join(', ')
							: maskGeneric(address.line1),
						country: address.country
					}
				: null,
			items: order.items.map((i) => ({
				id: i.id,
				name: i.name,
				options: Object.entries(i.options ?? {})
					.map(([k, v]) => `${k}: ${v}`)
					.join(', '),
				quantity: i.quantity,
				unit: money(i.unitPriceCents),
				total: money(i.lineTotalCents)
			})),
			subtotal: money(order.subtotalCents),
			shipping: money(order.shippingCents),
			tax: money(order.taxCents),
			total: money(order.totalCents),
			regional: order.regional
				? {
						percent: Math.round(order.regional.multiplier * 100),
						base: money(order.regional.baseSubtotalCents),
						countries: Object.entries(order.regional.countries)
							.map(([source, country]) => `${source}: ${country ?? 'unknown'}`)
							.join(', ')
					}
				: null,
			paymentProvider: order.paymentProvider,
			paymentReference: order.paymentReference,
			stripeUrl:
				order.paymentProvider === 'stripe' && order.paymentReference
					? `https://dashboard.stripe.com/search?query=${encodeURIComponent(order.paymentReference)}`
					: null
		},
		events: events.map((e) => ({
			id: e.eventId,
			type: e.type,
			outcome: e.outcome,
			amount: e.amountMinor !== null && e.currency ? formatMoney(e.amountMinor, e.currency) : null,
			received: e.receivedAt
		}))
	};
};

export const actions: Actions = {
	status: async ({ params, locals, platform, request }) => {
		requirePermission(locals, 'shop');
		const db = platform?.env?.DB;
		if (!db) return fail(503, { message: 'The site database is not available' });
		const form = await request.formData();
		const reference = String(form.get('reference') ?? '').trim();
		if (reference.length > 200) {
			return fail(422, { message: 'The tracking reference is longer than 200 characters' });
		}
		const current = await getOrder(db, params.id);
		if (!current) return fail(404, { message: 'Order not found' });
		const to = adminMoves(current.status, current.paymentProvider).find(
			(move) => move === form.get('status')
		);
		if (!to) {
			return fail(409, { message: `This order is ${current.status} and cannot be moved there` });
		}
		try {
			const order = await transitionOrder(db, current.id, to, {
				fulfillmentReference: to === 'shipped' && reference ? reference : undefined
			});
			if (!order) return fail(404, { message: 'Order not found' });
			notifyOrderStatus(platform, order);
		} catch (err) {
			if (err instanceof CommerceConflictError) return fail(409, { message: err.message });
			throw err;
		}
		return { moved: to };
	}
};
