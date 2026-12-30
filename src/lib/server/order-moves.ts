/**
 * Moving an order along: which moves the admin order page offers, and the email a move sends.
 * The moves themselves are decided by packages/commerce/src/orders.ts; this only narrows them.
 */
import { nextStatuses, type Order, type OrderStatus } from '@nebulakit/commerce';
import { sendOrderReceipt, sendOrderShipped } from '$lib/server/order-emails';

/**
 * The moves a person may make by hand from /admin/orders/[id].
 *
 * A pending Stripe order has none: Stripe can still take the money, so only its webhook marks the
 * order paid, and cancelling here would leave the payment open (the shopper's own cancel closes it
 * first, see /api/v1/checkout/cancel).
 */
export function adminMoves(
	status: OrderStatus,
	paymentProvider: string | null
): readonly OrderStatus[] {
	if (status === 'pending' && paymentProvider === 'stripe') return [];
	return nextStatuses(status);
}

/** Send what the order's new status calls for. Once per order (`email_log`); never throws. */
export function notifyOrderStatus(platform: App.Platform | undefined, order: Order): void {
	if (order.status === 'paid') void sendOrderReceipt(platform, order);
	if (order.status === 'shipped') void sendOrderShipped(platform, order);
}
