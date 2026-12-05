// Two-dollars-one-replay paper bot: ride confirmed rockets, exit on a trailing stop.
//
// Design (from the dev-window data, not from a baseline): a fresh pump.fun coin pumps
// in its first seconds and then decays — the median peak arrives ~26 slots after
// creation. The early tape predicts the peak: at age 10 slots, coins with 21+ distinct
// buyers reach a 2x peak 91% of the time, while coins with 0-2 buyers do so 3% of the
// time, and coins already up 1.6x keep running far more often than flat ones. So the
// bot buys ONLY confirmed rockets — 21+ buyers, price already 3x its creation price,
// within 60 slots of creation, with net buy flow — and never chases anything weaker.
// It sizes 0.5 SOL per coin (capped by the 1%-of-real-reserve size cap), and exits on
// a tight 5% trailing give-back from the position's peak value, a -15% stop, or a
// 2000-slot max hold; there is no fixed take-profit because the trailing stop is what
// banks the fat tail. With only 5 open positions allowed, slots recycle quickly.
//
// All decisions use bigint ratios only (no floats, no clock, no randomness), so two
// runs on the same data produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput } from './vendor/makefun-bot.ts';

export interface Params {
  /** Target SOL per buy, in lamports (capped by the 1%-of-real-reserve size cap). */
  stakeLamports: bigint;
  /** Smallest buy worth placing (a counted round trip needs >= 0.01 SOL). */
  minBuyLamports: bigint;
  /** Only consider a coin this many slots after its CreateEvent, at most. */
  entryMaxAgeSlots: number;
  /** Distinct buyers a coin needs before it is buyable. */
  minBuyers: number;
  /** Distinct trades a coin needs before it is buyable. */
  minTrades: number;
  /** Net buy flow (buy SOL minus sell SOL) a coin needs, in lamports. */
  minNetFlowLamports: bigint;
  /** Buy only while the price multiple since creation is inside this band (bps). */
  minRunupBps: number;
  maxRunupBps: number;
  /** Sell the whole position when its value reaches this share of its cost (bps). */
  takeProfitBps: number;
  /** Sell the whole position when its value falls to this share of its cost (bps). */
  stopLossBps: number;
  /** Sell when the position's value gives back this much from its peak (bps). */
  trailingDropBps: number;
  /** Sell whatever is left after this many slots in the position, at most. */
  maxHoldSlots: number;
  /** Sell a stale loser when it has not traded for this many slots. */
  staleSlots: number;
  buySlippageBps: number;
  sellSlippageBps: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeLamports: 500_000_000n,
  minBuyLamports: 10_000_000n,
  entryMaxAgeSlots: 60,
  minBuyers: 21,
  minTrades: 3,
  minNetFlowLamports: 200_000_000n,
  minRunupBps: 30_000,
  maxRunupBps: 100_000,
  takeProfitBps: 1_000_000,
  stopLossBps: 8_500,
  trailingDropBps: 500,
  maxHoldSlots: 2000,
  staleSlots: 600,
  buySlippageBps: 200,
  sellSlippageBps: 1_000,
};

const BPS = 10_000n;

interface Tape {
  createdSlot: number;
  /** Creation reserves, for the runup multiple (price = vq / vt). */
  vq0: bigint;
  vt0: bigint;
  buyers: Set<string>;
  trades: number;
  buyVol: bigint;
  sellVol: bigint;
  lastTradeSlot: number;
  /** Highest runup multiple seen, in bps vs creation price. */
  peakRunupBps: number;
}

interface Held {
  entrySlot: number;
  /** Highest value-vs-cost seen, in bps. */
  peakValueBps: number;
}

/** Price multiple of a curve vs the tape's creation reserves, in bps (10_000 = 1.00x). */
function runupBps(curve: { virtual_quote_reserves: bigint; virtual_token_reserves: bigint }, tape: Tape): number {
  if (tape.vt0 === 0n || curve.virtual_token_reserves === 0n) return 10_000;
  const m = (curve.virtual_quote_reserves * tape.vt0 * BPS) / (curve.virtual_token_reserves * tape.vq0);
  return m > 9_999_999n ? 9_999_999 : Number(m);
}

/** Current value of a holding as a share of its cost, in bps. */
function valueBps(tokens: bigint, curve: { virtual_quote_reserves: bigint; virtual_token_reserves: bigint }, cost: bigint): number {
  if (cost === 0n || curve.virtual_token_reserves === 0n) return 0;
  const v = (tokens * curve.virtual_quote_reserves * BPS) / (curve.virtual_token_reserves * cost);
  return v > 9_999_999n ? 9_999_999 : Number(v);
}

export function createStrategy(p: Params): Bot {
  const tapes = new Map<string, Tape>();
  const held = new Map<string, Held>();
  const done = new Set<string>();
  let orderNo = 0;

  function foldEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        if (!tapes.has(e.mint)) {
          tapes.set(e.mint, {
            createdSlot: e.slot,
            vq0: BigInt(e.virtual_quote_reserves),
            vt0: BigInt(e.virtual_token_reserves),
            buyers: new Set(),
            trades: 0,
            buyVol: 0n,
            sellVol: 0n,
            lastTradeSlot: e.slot,
            peakRunupBps: 10_000,
          });
        }
      } else if (e.event === 'TradeEvent') {
        const t = tapes.get(e.mint);
        if (t === undefined) continue;
        t.trades += 1;
        t.lastTradeSlot = e.slot;
        if (e.is_buy) {
          t.buyVol += BigInt(e.sol_amount);
          t.buyers.add(e.user);
        } else {
          t.sellVol += BigInt(e.sol_amount);
        }
      }
    }
  }

  function hasPending(state: BotState, mint: string, side: 'buy' | 'sell'): boolean {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === side) return true;
    }
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      foldEvents(batch);
      const orders: OrderInput[] = [];
      const caps = state.hello.caps;
      const tx = state.txFeeLamports();
      let free = state.freeCashLamports();
      let open = state.committedPositionCount();

      // Sync held map with the account: a position that appears is a fresh entry,
      // one that disappears closed (sold, completed or flattened) and never re-enters.
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) {
          held.delete(mint);
          done.add(mint);
        }
      }
      for (const [mint, h] of state.positions) {
        if (!held.has(mint)) held.set(mint, { entrySlot: state.slot, peakValueBps: 10_000 });
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const cur = valueBps(h.token_amount, curve, h.cost_lamports);
        if (cur > held.get(mint)!.peakValueBps) held.get(mint)!.peakValueBps = cur;
      }

      // Exits first: free the 5 position slots as soon as a trade is done.
      for (const [mint, h] of state.positions) {
        if (orders.length >= caps.max_orders_per_batch) break;
        if (hasPending(state, mint, 'sell')) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const tape = tapes.get(mint);
        const cur = valueBps(h.token_amount, curve, h.cost_lamports);
        const peak = held.get(mint)?.peakValueBps ?? 10_000;
        const heldFor = state.slot - h.entrySlot;
        const stale = tape !== undefined && state.slot - tape.lastTradeSlot > p.staleSlots;
        const takeProfit = cur >= p.takeProfitBps;
        const stopLoss = cur <= p.stopLossBps;
        const giveBack = peak > 10_000 && cur <= peak - p.trailingDropBps;
        const tooLong = heldFor >= p.maxHoldSlots;
        const staleLoser = stale && cur < 10_000;
        if (takeProfit || stopLoss || giveBack || tooLong || staleLoser) {
          orders.push({ side: 'sell', mint, token_amount: h.token_amount, max_slippage_bps: p.sellSlippageBps, client_id: `s${++orderNo}` });
          free -= tx;
        }
      }

      // Entries: walk this batch's events in chain order, earliest tape first.
      // One buy per mint per batch: recordOrders only runs after onBatch returns,
      // so hasPending cannot see an order this same reply already placed.
      const orderedThisBatch = new Set<string>();
      for (const e of batch.events) {
        if (orders.length >= caps.max_orders_per_batch) break;
        if (open >= caps.max_open_positions) break;
        const mint = e.mint;
        if (orderedThisBatch.has(mint)) continue;
        const tape = tapes.get(mint);
        if (tape === undefined) continue;
        if (done.has(mint) || held.has(mint) || state.positions.has(mint)) continue;
        if (hasPending(state, mint, 'buy')) continue;
        if (state.slot - tape.createdSlot > p.entryMaxAgeSlots) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        // Refresh the tape's peak runup from the latest reserves.
        const runup = runupBps(curve, tape);
        if (runup > tape.peakRunupBps) tape.peakRunupBps = runup;
        if (tape.buyers.size < p.minBuyers) continue;
        if (tape.trades < p.minTrades) continue;
        if (tape.buyVol - tape.sellVol < p.minNetFlowLamports) continue;
        if (runup < p.minRunupBps || runup > p.maxRunupBps) continue;
        const cap = state.maxBuyLamports(mint);
        const amount = p.stakeLamports < cap ? p.stakeLamports : cap;
        if (amount < p.minBuyLamports) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlippageBps, client_id: `b${++orderNo}` });
        orderedThisBatch.add(mint);
        free -= amount + tx;
        open += 1;
      }
      return orders;
    },
  };
}
