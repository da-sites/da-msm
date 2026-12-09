export const MAX_INHERITANCE_DEPTH = 6;

export function getAncestorChain(mapping, site) {
  const chain = [];
  const visited = new Set();
  let current = site;

  while (chain.length < MAX_INHERITANCE_DEPTH) {
    const base = mapping.get(current);
    if (!base) break;
    if (visited.has(base)) break;
    visited.add(base);
    chain.push(base);
    current = base;
  }

  return chain;
}
