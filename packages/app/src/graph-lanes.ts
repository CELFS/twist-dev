export interface NodeRef { oid: string; parents: string[] }
export interface Link { from: number; to: number; merge: boolean }

// Keep the pending parent IDs at a page boundary, never the earlier commit objects.
export function graphLanes(entries: NodeRef[], incoming: readonly string[] = []) {
  const lanes = [...incoming];
  let width = lanes.length;
  const rows = entries.map(({ oid, parents }) => {
    let lane = lanes.indexOf(oid);
    const continuing = lane >= 0;
    if (lane < 0) lane = lanes.push(oid) - 1;
    const prior = [...lanes];
    lanes.splice(lane, 1);
    const unique = [...new Set(parents)];
    for (const [i, parent] of unique.entries()) {
      if (!lanes.includes(parent)) lanes.splice(Math.min(lane + i, lanes.length), 0, parent);
    }
    if (lanes.length > 128) throw new Error('graphWide');
    const index = new Map(lanes.map((id, i) => [id, i]));
    const edges: Link[] = [];
    prior.forEach((id, from) => {
      if (id !== oid) edges.push({ from, to: index.get(id)!, merge: false });
    });
    unique.forEach((id, i) => edges.push({ from: lane, to: index.get(id)!, merge: i > 0 }));
    width = Math.max(width, prior.length, lanes.length);
    return { lane, edges, continuing };
  });
  return { rows, width, next: lanes };
}
