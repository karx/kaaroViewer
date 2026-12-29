/** canvas/reset.mjs — the one way to empty the canvas before loading something else. */

import { graph } from '../pipeline/graph.mjs';
import { clearAllNodes, clearNodeColorOverrides } from './nodes.mjs';
import { clearAllEdges } from './edges.mjs';
import { clearLayout }   from './layout.mjs';
import { clearCrumbs }   from './breadcrumb.mjs';

export function resetCanvas() {
  clearAllNodes();
  clearAllEdges();
  graph.clear();
  clearCrumbs();
  clearLayout();
  clearNodeColorOverrides();
  document.dispatchEvent(new CustomEvent('kaaro:overlay-reset'));
}
