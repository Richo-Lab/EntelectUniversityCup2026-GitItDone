class Town {
  constructor(name, data) {
    this.name = name;
    this.production = data.production || { rate: Infinity, resources: {} };
    this.upgrades = data.upgrades || [];
    this.affinities = data.affinities || [];
    this.itemRates = data['item-rates'] || {};
    this.enteloot = data.enteloot || { rate: Infinity, amount: 0 };
  }

  hasAffinity(type) {
    return this.affinities.includes(type);
  }

  producesResource(resource) {
    return resource in this.production.resources;
  }

  // floor(tick / rate) * amount, per the trickle formula
  accumulatedResource(tick, resource) {
    const amount = this.production.resources[resource];
    if (!amount) return 0;
    const cycles = Math.floor(tick / this.production.rate);
    return cycles * amount;
  }

  accumulatedEnteloot(tick) {
    const cycles = Math.floor(tick / this.enteloot.rate);
    return cycles * this.enteloot.amount;
  }
}

class ResourceNode {
  constructor(id, data) {
    this.id = id;
    this.type = data.type;
    this.resource = data.resource;
    this.yield = data.yield;
    this.gatherTime = data['gather-time'];
  }
}

class Edge {
  constructor(from, to, weight, toll, fast = false) {
    this.from = from;
    this.to = to;
    this.weight = weight;
    this.toll = toll;
    this.fast = fast;
  }
}

class WorldMap {
  constructor(levelConfig) {
    this.towns = {};
    this.nodes = {};
    this.adjacency = {}; // vertex name -> Edge[]

    for (const [name, data] of Object.entries(levelConfig.towns)) {
      this.towns[name] = new Town(name, data);
      this.adjacency[name] = [];
    }
    for (const [id, data] of Object.entries(levelConfig.nodes)) {
      this.nodes[id] = new ResourceNode(id, data);
      this.adjacency[id] = [];
    }
    for (const route of levelConfig.routes) {
      const [a, b] = route.between;
      const fast = !!route.fast;
      this.adjacency[a].push(new Edge(a, b, route.weight, route.toll || 0, fast));
      this.adjacency[b].push(new Edge(b, a, route.weight, route.toll || 0, fast));
    }
  }

  isTown(vertex) {
    return vertex in this.towns;
  }

  isNode(vertex) {
    return vertex in this.nodes;
  }

  getTown(name) {
    const t = this.towns[name];
    if (!t) throw new Error(`Unknown town: ${name}`);
    return t;
  }

  getNode(id) {
    const n = this.nodes[id];
    if (!n) throw new Error(`Unknown node: ${id}`);
    return n;
  }

  getEdges(vertex) {
    return this.adjacency[vertex] || [];
  }

  // Returns the standard or fast edge between two adjacent vertices, or null.
  // Some level data defines multiple routes of the same kind (e.g. two
  // standard routes) between the same pair - we always take the cheapest
  // matching edge, since the action format has no way to name a specific
  // duplicate and a rational traveler would never pick the pricier one.
  findEdge(from, to, fast = false) {
    const candidates = this.getEdges(from).filter((e) => e.to === to && e.fast === fast);
    if (candidates.length === 0) return null;
    return candidates.reduce((best, e) => (e.weight < best.weight ? e : best));
  }

  allVertices() {
    return Object.keys(this.adjacency);
  }

  /**
   * Dijkstra shortest path by ticks. Only considers standard routes unless
   * useFast is true, in which case it always takes whichever edge is cheaper
   * for a given pair (ignoring toll cost in the path metric - callers that
   * care about Enteloot cost should inspect the returned edges).
   */
  shortestPath(start, end, { useFast = false } = {}) {
    if (start === end) return { ticks: 0, edges: [] };

    const dist = { [start]: 0 };
    const prev = {};
    const visited = new Set();
    const remaining = new Set(this.allVertices());

    while (remaining.size) {
      let u = null;
      for (const v of remaining) {
        if (dist[v] !== undefined && (u === null || dist[v] < dist[u])) u = v;
      }
      if (u === null) break;
      remaining.delete(u);
      visited.add(u);
      if (u === end) break;

      for (const edge of this.getEdges(u)) {
        if (edge.fast && !useFast) continue;
        const alt = dist[u] + edge.weight;
        if (dist[edge.to] === undefined || alt < dist[edge.to]) {
          dist[edge.to] = alt;
          prev[edge.to] = { vertex: u, edge };
        }
      }
    }

    if (dist[end] === undefined) return null; // unreachable

    const edges = [];
    let cur = end;
    while (cur !== start) {
      const p = prev[cur];
      edges.unshift(p.edge);
      cur = p.vertex;
    }
    return { ticks: dist[end], edges };
  }
}

module.exports = { Town, ResourceNode, Edge, WorldMap };
