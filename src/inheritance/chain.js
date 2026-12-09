export function getAncestorChain(mapping, site, maxDepth) {
  const chain = [];
  const visited = new Set();
  let current = site;

  while (chain.length < maxDepth) {
    const base = mapping.get(current);
    if (!base) break;
    if (visited.has(base)) break;
    visited.add(base);
    chain.push(base);
    current = base;
  }

  return chain;
}
