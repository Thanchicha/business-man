/**
 * Dev-only helpers for the browser tests (e2e/): put the game in a state where any screen can be
 * opened directly, and make a day's log for the summary and night screens.
 */
import { G, resetGame, setMenus, type DayLog } from '../sim/GameState';
import { MENUS } from '../data/menus';
import { addPurchase, closeDay, emptyTally } from '../sim/economy';

/** A game a few steps in: a shop at the university with three drinks and some stock. */
export function midGame(): void {
  resetGame('player_f');
  G.playerName = 'ทดสอบ';
  G.location = 'university';
  G.strategy = 'speed';
  setMenus(MENUS.slice(0, 3).map((m) => m.id));
  for (const ing of ['tea_black', 'milk', 'pearls', 'syrup', 'cups', 'ice', 'tea_thai', 'creamer']) addPurchase(G.inventory, ing, 2, 1);
}

/** Closes a quiet day so the summary and night screens have something to show. */
export function dayLog(): DayLog {
  const t = emptyTally();
  t.revenue = 1800;
  t.cupsSold = 40;
  t.served = 40;
  t.visitors = 46;
  t.lost = 6;
  return closeDay(G, t);
}
