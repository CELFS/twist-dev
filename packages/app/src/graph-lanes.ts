export interface NodeRef { oid: string; parents: string[] }
export interface Link { from: number; to: number; merge: boolean; color: number; active: boolean }

const paletteSize = 10;

// Keep the pending parent IDs at a page boundary, never the earlier commit objects.
export function graphLanes(entries: NodeRef[], incoming: readonly string[] = [], colors: readonly number[] = [], track?: string) {
  const lanes = [...incoming];
  const tracks = new Map(lanes.map((id, i) => [id, colors[i] ?? i % paletteSize]));
  function nextColor() {
    const used = new Set(tracks.values());
    for (let i = 0; i < paletteSize; i++) if (!used.has(i)) return i;
    return tracks.size % paletteSize;
  }
  let width = lanes.length;
  const rows = entries.map(({ oid, parents }) => {
    let lane = lanes.indexOf(oid);
    const continuing = lane >= 0;
    if (lane < 0) lane = lanes.push(oid) - 1;
    const color = tracks.get(oid) ?? nextColor();
    tracks.set(oid, color);
    const prior = [...lanes];
    lanes.splice(lane, 1);
    const unique = [...new Set(parents)];
    for (const [i, parent] of unique.entries()) {
      if (lanes.includes(parent)) continue;
      lanes.splice(Math.min(lane + i, lanes.length), 0, parent);
      tracks.set(parent, i === 0 ? color : nextColor());
    }
    tracks.delete(oid);
    if (lanes.length > 128) throw new Error('graphWide');
    const index = new Map(lanes.map((id, i) => [id, i]));
    const edges: Link[] = [];
    prior.forEach((id, from) => {
      if (id !== oid) edges.push({ from, to: index.get(id)!, merge: false, active: id === track, color: tracks.get(id)! });
    });
    unique.forEach((id, i) => edges.push({ from: lane, to: index.get(id)!, merge: i > 0, active: oid === track && !i, color: i ? tracks.get(id)! : color }));
    width = Math.max(width, prior.length, lanes.length);
    // Follow first parents by identity. Colors can repeat on unrelated lanes.
    const active = oid === track;
    if (active) track = unique[0];
    return { lane, edges, continuing, color, active };
  });
  return { rows, width, track, next: lanes, colors: lanes.map(id => tracks.get(id)!) };
}

// Retain the first-parent continuation of visible tips and incoming lanes.
// A branch can be selected after the user has already paged past its tip.
export function graphContinuations(entries: (NodeRef & { head: boolean; labels: { kind: string }[] })[], lanes: string[]) {
  const starts = new Set(lanes);
  const parents = new Map<string, string>();
  for (const entry of entries.toReversed()) {
    if (entry.head || entry.labels.some(label => label.kind !== 'tags')) starts.add(entry.oid);
    const first = entry.parents[0];
    if (first) parents.set(entry.oid, parents.get(first) ?? first);
  }
  const next: Record<string, string> = {};
  for (const start of starts) {
    const oid = parents.get(start);
    if (oid) next[start] = oid;
  }
  return next;
}
