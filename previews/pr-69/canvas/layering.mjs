/**
 * canvas/layering.mjs — pure, cycle-safe layer assignment for the causal layout.
 *
 * Briefs routinely contain feedback loops (A → B → A). Longest-path layering
 * never terminates on those, so back-edges are dropped first (depth-first) and
 * the remaining acyclic graph is layered in topological order.
 */

/**
 * @param {string[]} nodeIds
 * @param {Iterable<{from:string,to:string}>} edges
 * @returns {Map<string, number>} node id → layer (0 = left-most)
 */
export function computeLayers(nodeIds, edges) {
  const out = new Map(nodeIds.map(id => [id, new Set()]));
  const inDegree = new Map(nodeIds.map(id => [id, 0]));
  for (const { from, to } of edges) {
    if (from === to || !out.has(from) || !out.has(to) || out.get(from).has(to)) continue;
    out.get(from).add(to);
    inDegree.set(to, inDegree.get(to) + 1);
  }

  // True roots first, so the edge dropped from a loop is the one pointing back
  // towards the cause rather than an arbitrary one.
  const order = [...nodeIds].sort((a, b) => inDegree.get(a) - inDegree.get(b));

  const ACTIVE = 1, DONE = 2;
  const mark     = new Map();
  const acyclic  = new Map(nodeIds.map(id => [id, []]));
  const postOrder = [];

  for (const root of order) {
    if (mark.has(root)) continue;
    mark.set(root, ACTIVE);
    const stack = [{ id: root, it: out.get(root).values() }];
    while (stack.length) {
      const top  = stack[stack.length - 1];
      const next = top.it.next();
      if (next.done) {
        mark.set(top.id, DONE);
        postOrder.push(top.id);
        stack.pop();
        continue;
      }
      const child = next.value;
      if (mark.get(child) === ACTIVE) continue;       // back-edge: closes a loop
      acyclic.get(top.id).push(child);
      if (!mark.has(child)) {
        mark.set(child, ACTIVE);
        stack.push({ id: child, it: out.get(child).values() });
      }
    }
  }

  const layer = new Map(nodeIds.map(id => [id, 0]));
  for (const id of postOrder.reverse()) {
    for (const child of acyclic.get(id)) {
      layer.set(child, Math.max(layer.get(child), layer.get(id) + 1));
    }
  }
  return layer;
}
