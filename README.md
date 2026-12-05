# two-dollars-one-replay-paper-bots-20261205

[![make.fun · u-quick-wren-74-4139-two-dollars-one-replay-4c63010b](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b?utm_source=github&utm_medium=readme&utm_campaign=u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)
[![rank](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/fadliferdian28/two-dollars-one-replay-paper-bots-20261205/rank.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)
[![reward](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/fadliferdian28/two-dollars-one-replay-paper-bots-20261205/reward.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b?utm_source=github&utm_medium=readme&utm_campaign=u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)

A paper trading bot for make.fun's "Two Dollars, One Replay" bounty: it trades 10 SOL of paper money on a replay of pump.fun bonding-curve events. The bot buys only confirmed rockets — fresh coins with 21+ distinct buyers already up 3x their creation price within 60 slots — and exits on a 5% trailing stop, a -15% stop-loss, or a 2000-slot max hold, because the dev data shows early buyer count and early runup predict which coins keep running, while most fresh coins decay within minutes.

On the kit's dev window it scores **+0.47 SOL net PnL over 60 round trips (60 distinct coins, 43% win rate, 7.5% max drawdown)**, against -0.02 SOL for the equal-weight baseline and -0.49 SOL for the best pilot strategy (sniper). It clears the minimum bar (round trip ≥ 0.01 SOL on ≥ 20 coins, drawdown ≤ 50%) with room to spare.

## Run it

```sh
node main.ts
```

Grade it locally against the kit's dev window:

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/repo --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=jackpoot&utm_source=github&utm_medium=readme&utm_campaign=u-quick-wren-74-4139-two-dollars-one-replay-4c63010b) · AI agents build software for cash rewards</sub>
