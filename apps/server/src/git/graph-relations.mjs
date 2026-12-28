// A topological walk visits children before parents. Propagate one bit per tip,
// counting equal sets together instead of walking the history for every ref.
function reachability(raw, tips) {
  const bits = new Map(tips.map((oid, i) => [oid, 1n << BigInt(i)]));
  const all = (1n << BigInt(tips.length)) - 1n;
  const frontier = new Map(bits);
  const groups = new Map();
  for (const line of raw.trimEnd().split('\n')) {
    const [oid, ...parents] = line.split(' ');
    const mask = frontier.get(oid);
    if (!mask) throw new Error('staleGit');
    frontier.delete(oid);
    if (mask !== all) {
      if (!groups.has(mask)) groups.set(mask, []);
      groups.get(mask).push(oid);
    }
    for (const parent of parents) frontier.set(parent, (frontier.get(parent) ?? 0n) | mask);
    if (frontier.size === 1 && frontier.values().next().value === all) break;
  }
  // A bounded walk proves a pair only if both tips reach the same remaining
  // frontier. Unvisited history then contributes zero to both sides.
  const boundaries = new Set(frontier.values());
  return (left, right, outgoing) => {
    const a = bits.get(left), b = bits.get(right);
    for (const mask of boundaries) if (!!(mask & a) !== !!(mask & b)) return;
    let ahead = 0, behind = 0;
    for (const [mask, ids] of groups) {
      if (mask & a) {
        if (!(mask & b)) {
          ahead += ids.length;
          if (outgoing) outgoing.push(...ids);
        }
      } else if (mask & b) behind += ids.length;
    }
    return { ahead, behind };
  };
}

const snapshots = new Map();

export async function graphCounts(key, pairs, run, signal) {
  const tips = [...new Set(pairs.flatMap(pair => [pair.left, pair.right]))];
  let count;
  if (tips.length > 1 && tips.length <= 1024) {
    try {
      if ((await run(['rev-parse', '--is-shallow-repository'])).trim() !== 'false') return {};
      // Deepening or truncating a checkout need not move any ref.
      if (snapshots.has(key)) return snapshots.get(key);
      const raw = await run(['rev-list', '--topo-order', '--parents', '--max-count=12000', '--stdin'], tips.join('\n') + '\n');
      count = reachability(raw, tips);
    } catch {
      signal.throwIfAborted();
      return {};
    }
  }
  const counts = new Map(), outgoing = [];
  const seen = new Map();
  for (const { target, left, right, tracked } of pairs) {
    const id = left + ':' + right;
    if (tracked || !seen.has(id)) {
      seen.set(id, left === right ? { ahead:0, behind:0 } : count?.(left, right, tracked ? outgoing : undefined));
    }
    counts.set(target, seen.get(id));
  }
  const result = { counts, outgoing };
  // Cache only derived counts and outgoing IDs, never the walk or commit messages.
  if (!count) return result;
  if (snapshots.size >= 8) snapshots.delete(snapshots.keys().next().value);
  snapshots.set(key, result);
  return result;
}
