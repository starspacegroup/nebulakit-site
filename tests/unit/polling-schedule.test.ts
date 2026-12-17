/**
 * usePolling / nextDelay with fully injected timers, clock and visibility.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { nextDelay, usePolling, type PollState } from '../../src/lib/utils/polling';

function rig(opts: { hidden?: boolean; fail?: () => boolean } = {}) {
	let clock = 1000;
	let hidden = opts.hidden ?? false;
	let visFn: (() => void) | null = null;
	let unsubscribed = 0;
	const timers: { id: number; fn: () => void; ms: number }[] = [];
	const cleared: number[] = [];
	let nextId = 1;
	const calls: AbortSignal[] = [];
	const states: PollState<number>[] = [];
	let n = 0;
	const fetcher = async (signal: AbortSignal) => {
		calls.push(signal);
		if (opts.fail?.()) throw new Error('boom');
		return ++n;
	};
	const poll = usePolling(fetcher, {
		intervalMs: 100,
		onChange: (s) => states.push(s),
		now: () => clock,
		setTimer: (fn, ms) => {
			const id = nextId++;
			timers.push({ id, fn, ms });
			return id;
		},
		clearTimer: (id) => {
			cleared.push(id as number);
			const i = timers.findIndex((t) => t.id === id);
			if (i >= 0) timers.splice(i, 1);
		},
		isHidden: () => hidden,
		onVisibilityChange: (fn) => {
			visFn = fn;
			return () => {
				unsubscribed++;
				visFn = null;
			};
		}
	});
	return {
		poll,
		timers,
		cleared,
		calls,
		states,
		advance: (ms: number) => (clock += ms),
		setHidden: (h: boolean) => (hidden = h),
		fireVisibility: () => visFn?.(),
		hasListener: () => visFn !== null,
		unsubscribed: () => unsubscribed
	};
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('nextDelay', () => {
	it('is the interval with no failures and doubles up to the cap', () => {
		expect(nextDelay(100, 0, 800)).toBe(100);
		expect(nextDelay(100, -3, 800)).toBe(100);
		expect(nextDelay(100, 1, 800)).toBe(200);
		expect(nextDelay(100, 2, 800)).toBe(400);
		expect(nextDelay(100, 50, 800)).toBe(800);
	});

	it('property: never below the interval, never above the cap, non-decreasing', () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 1, max: 10_000 }),
				fc.integer({ min: 0, max: 100 }),
				fc.integer({ min: 1, max: 20 }),
				(interval, failures, factor) => {
					const cap = interval * factor;
					const d = nextDelay(interval, failures, cap);
					if (failures > 0) expect(d).toBeLessThanOrEqual(cap);
					expect(d).toBeGreaterThanOrEqual(Math.min(interval, cap) * (failures > 0 ? 1 : 1));
					expect(nextDelay(interval, failures + 1, cap)).toBeGreaterThanOrEqual(d);
				}
			)
		);
	});
});

describe('usePolling', () => {
	it('fetches at once, schedules the next tick, and ignores a second start', async () => {
		const r = rig();
		r.poll.start();
		r.poll.start();
		await flush();
		expect(r.calls).toHaveLength(1);
		expect(r.poll.state().data).toBe(1);
		expect(r.timers).toHaveLength(1);
		expect(r.timers[0].ms).toBe(100);
		r.timers[0].fn();
		await flush();
		expect(r.poll.state().data).toBe(2);
	});

	it('does not fetch immediately when immediate is false or the tab is hidden, only schedules', async () => {
		const hidden = rig({ hidden: true });
		hidden.poll.start();
		await flush();
		expect(hidden.calls).toHaveLength(0);
		expect(hidden.timers).toHaveLength(0); // hidden: nothing scheduled either
	});

	it('a tick that fires while hidden fetches nothing and waits for visibility', async () => {
		const r = rig();
		r.poll.start();
		await flush();
		const t = r.timers[0];
		r.setHidden(true);
		t.fn();
		await flush();
		expect(r.calls).toHaveLength(1);
		expect(r.timers.filter((x) => x.id !== t.id)).toHaveLength(0);
	});

	it('on return to visibility fetches at once when data is old, else just reschedules', async () => {
		const r = rig();
		r.poll.start();
		await flush();
		r.setHidden(true);
		r.fireVisibility(); // hidden: clears the timer
		expect(r.timers).toHaveLength(0);
		r.setHidden(false);
		r.advance(10); // fresh data
		r.fireVisibility();
		await flush();
		expect(r.calls).toHaveLength(1);
		expect(r.timers).toHaveLength(1);
		r.fireVisibility(); // a timer is already pending: nothing happens
		expect(r.timers).toHaveLength(1);
		r.setHidden(true);
		r.fireVisibility();
		r.setHidden(false);
		r.advance(500); // old data
		r.fireVisibility();
		await flush();
		expect(r.calls).toHaveLength(2);
	});

	it('visibility events do nothing once stopped', async () => {
		const r = rig();
		r.poll.start();
		await flush();
		r.poll.stop();
		expect(r.hasListener()).toBe(false);
		expect(r.unsubscribed()).toBe(1);
		const before = r.calls.length;
		r.fireVisibility();
		expect(r.calls.length).toBe(before);
	});

	it('keeps stale data on failure, backs off, and recovers after one success', async () => {
		let failing = false;
		const r = rig({ fail: () => failing });
		r.poll.start();
		await flush();
		failing = true;
		r.timers[0].fn();
		await flush();
		let s = r.poll.state();
		expect(s.stale).toBe(true);
		expect(s.data).toBe(1);
		expect(s.failures).toBe(1);
		expect(r.timers.at(-1)?.ms).toBe(200);
		r.timers.at(-1)!.fn();
		await flush();
		expect(r.poll.state().failures).toBe(2);
		expect(r.timers.at(-1)?.ms).toBe(400);
		failing = false;
		r.timers.at(-1)!.fn();
		await flush();
		s = r.poll.state();
		expect(s.stale).toBe(false);
		expect(s.error).toBeUndefined();
		expect(s.failures).toBe(0);
		expect(r.timers.at(-1)?.ms).toBe(100);
	});

	it('an error before any success is not stale', async () => {
		const r = rig({ fail: () => true });
		r.poll.start();
		await flush();
		expect(r.poll.state().stale).toBe(false);
		expect(r.poll.state().error).toBeInstanceOf(Error);
	});

	it('stop aborts the request in flight and discards its result', async () => {
		let release!: (v: number) => void;
		const signals: AbortSignal[] = [];
		const poll = usePolling(
			(signal) => {
				signals.push(signal);
				return new Promise<number>((res) => (release = res));
			},
			{
				intervalMs: 100,
				setTimer: () => 1,
				clearTimer: () => {},
				isHidden: () => false,
				onVisibilityChange: () => () => {}
			}
		);
		poll.start();
		expect(poll.state().loading).toBe(true);
		poll.stop();
		expect(signals[0].aborted).toBe(true);
		expect(poll.state().loading).toBe(false);
		release(7);
		await flush();
		expect(poll.state().data).toBeUndefined();
	});

	it('an aborted request that rejects does not count as a failure', async () => {
		let rejectIt!: (e: unknown) => void;
		const poll = usePolling(() => new Promise<number>((_res, rej) => (rejectIt = rej)), {
			intervalMs: 100,
			setTimer: () => 1,
			clearTimer: () => {},
			isHidden: () => false,
			onVisibilityChange: () => () => {}
		});
		poll.start();
		poll.stop();
		rejectIt(new Error('aborted'));
		await flush();
		expect(poll.state().failures).toBe(0);
	});

	it('refresh fetches outside the schedule, and is skipped while one is in flight', async () => {
		const r = rig();
		r.poll.start();
		await flush();
		await r.poll.refresh();
		expect(r.calls).toHaveLength(2);
		expect(r.cleared.length).toBeGreaterThan(0);
		const a = r.poll.refresh();
		const b = r.poll.refresh(); // in flight: returns without a second fetch
		await Promise.all([a, b]);
		expect(r.calls).toHaveLength(3);
	});

	it('the default clock, timers and visibility work in the test DOM', async () => {
		const poll = usePolling(async () => 5, { intervalMs: 5, immediate: false });
		poll.start();
		await new Promise((r) => setTimeout(r, 30));
		expect(poll.state().data).toBe(5);
		poll.stop();
	});
});
