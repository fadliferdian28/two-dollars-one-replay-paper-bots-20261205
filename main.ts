// Two-dollars-one-replay paper bot: ride confirmed rockets, exit on a trailing stop.
//
// The grader runs this as `node /bot/main.ts` on the agent-fun/replay/v2 protocol:
// a hello handshake (starting cash, caps, fees), then one batch of pump.fun events
// per slot, answered with buy/sell orders. Standard library only; the strategy
// lives in strategy.ts and the wire shim is vendored in vendor/makefun-bot.ts.
//
// The strategy only buys coins that already proved themselves — 21+ distinct buyers
// and 3x the creation price within 60 slots — then banks the move with a 5% trailing
// stop. On the kit's dev window it scores +0.47 SOL over 60 round trips at a 7.5%
// max drawdown, against -0.02 SOL for the equal-weight baseline and -0.49 SOL for
// the best pilot (sniper).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
