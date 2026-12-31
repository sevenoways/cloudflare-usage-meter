// What changed recently, from daily figures per Worker and per D1 database. Pure functions, no calls.
//
// A day is unusual when it used more than 3 times that Worker's or database's usual day, meaning the median
// of the 14 days before it, and also enough more to be worth looking at.

export const USUAL_DAYS = 14;
const MIN_DAYS_SEEN = 7;
const TIMES = 3;

// `price` is dollars per unit and only ranks one finding against another. `floor` ignores small change.
export const METRICS = {
  cpuMs: { name: "CPU time", price: 0.02 / 1e6, floor: 100_000 },
  requests: { name: "requests", price: 0.3 / 1e6, floor: 100_000 },
  rowsRead: { name: "rows read", price: 0.001 / 1e6, floor: 10_000_000 },
  rowsWritten: { name: "rows written", price: 1 / 1e6, floor: 100_000 },
};

const median = (values) => {
  const v = [...values].sort((a, b) => a - b), mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};
const sum = (values) => values.reduce((a, v) => a + v, 0);

/** `items` are {kind, name, metric, values}, with one value for each of `days`, oldest first. */
export function findSpikes(items, days, lookback) {
  const found = [];
  for (const { kind, name, metric, values } of items) {
    const { price, floor } = METRICS[metric];
    let worst = null;
    for (let i = Math.max(USUAL_DAYS, days.length - lookback); i < days.length; i++) {
      const before = values.slice(i - USUAL_DAYS, i);
      // Something new has no usual day to be set against.
      if (before.filter(Boolean).length < MIN_DAYS_SEEN) continue;
      const usual = median(before), value = values[i];
      if (value <= usual * TIMES || value - usual < floor) continue;
      const weight = (value - usual) * price;
      if (!worst || weight > worst.weight) worst = { kind, name, metric, date: days[i], value, usual, weight };
    }
    if (worst) found.push(worst);
  }
  return found.sort((a, b) => b.weight - a.weight).map(({ weight, ...spike }) => spike);
}

/** The last 7 days against the 7 before, largest difference in list price first. */
export function weekChanges(items, limit = 4) {
  return items.map(({ kind, name, metric, values }) => {
    const before = sum(values.slice(-14, -7)), after = sum(values.slice(-7));
    return { kind, name, metric, before, after, weight: Math.abs(after - before) * METRICS[metric].price };
  }).filter((c) => Math.abs(c.after - c.before) >= METRICS[c.metric].floor && Math.abs(c.after - c.before) >= c.before * 0.1)
    .sort((a, b) => b.weight - a.weight).slice(0, limit).map(({ weight, ...change }) => change);
}
