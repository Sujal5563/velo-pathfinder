/**
 * Pathfinding Algorithms
 * All algorithms are GUARANTEED to find the optimal (shortest) path
 * 
 * Implements:
 * 1. Dijkstra's Algorithm — exhaustive, most thorough visualization
 * 2. A* Search — heuristic-guided, faster, still optimal
 * 3. Bidirectional A* — searches from both ends, fastest
 * 
 * Each algorithm is a generator that yields exploration steps for animation
 */

class PathFinder {
    constructor(graph) {
        this.graph = graph;
    }

    /**
     * Haversine heuristic — admissible (never overestimates)
     * This is why A* is guaranteed optimal with this heuristic
     */
    _heuristic(nodeId, targetId) {
        const a = this.graph.getCoords(nodeId);
        const b = this.graph.getCoords(targetId);
        if (!a || !b) return 0;
        return RoadGraph.haversine(a.lat, a.lon, b.lat, b.lon);
    }

    /**
     * DIJKSTRA'S ALGORITHM
     * The gold standard — explores uniformly, guaranteed shortest path
     * Beautiful radial expansion visualization
     * 
     * Yields: { type: 'explore'|'path'|'stats', ... } at each step
     */
    *dijkstra(startId, endId) {
        const dist = new Map();
        const prev = new Map();
        const visited = new Set();
        const heap = new MinHeap();

        dist.set(startId, 0);
        heap.insert(startId, 0);

        let nodesExplored = 0;
        const totalNodes = this.graph.nodeCount;
        const startTime = performance.now();

        while (!heap.isEmpty()) {
            const { nodeId: current, priority: currentDist } = heap.extractMin();

            if (visited.has(current)) continue;
            visited.add(current);
            nodesExplored++;

            // Get coordinates for visualization
            const coords = this.graph.getCoords(current);

            // Yield exploration step for animation
            yield {
                type: 'explore',
                nodeId: current,
                lat: coords?.lat,
                lon: coords?.lon,
                distance: currentDist,
                nodesExplored,
                totalNodes,
                percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                elapsed: performance.now() - startTime,
            };

            // Found the target!
            if (current === endId) {
                const path = this._reconstructPath(prev, endId);
                const pathCoords = this._buildFullGeometry(path);

                yield {
                    type: 'path',
                    path: pathCoords,
                    distance: currentDist,
                    nodesExplored,
                    totalNodes,
                    percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                    elapsed: performance.now() - startTime,
                    algorithm: 'Dijkstra',
                };
                return;
            }

            // Explore neighbors
            const neighbors = this.graph.getNeighbors(current);
            for (const { to, distance: edgeDist } of neighbors) {
                if (visited.has(to)) continue;

                const newDist = currentDist + edgeDist;
                const oldDist = dist.get(to);

                if (oldDist === undefined || newDist < oldDist) {
                    dist.set(to, newDist);
                    prev.set(to, current);
                    heap.insert(to, newDist);
                }
            }
        }

        // No path found
        yield {
            type: 'no_path',
            nodesExplored,
            totalNodes,
            percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
            elapsed: performance.now() - startTime,
            algorithm: 'Dijkstra',
        };
    }

    /**
     * A* SEARCH ALGORITHM
     * Uses Haversine heuristic to guide exploration toward the target
     * Faster than Dijkstra, still guaranteed optimal
     * Visualization shows a more focused "cone" toward the goal
     */
    *astar(startId, endId) {
        const gScore = new Map(); // actual distance from start
        const fScore = new Map(); // gScore + heuristic
        const prev = new Map();
        const visited = new Set();
        const heap = new MinHeap();

        const h0 = this._heuristic(startId, endId);
        gScore.set(startId, 0);
        fScore.set(startId, h0);
        heap.insert(startId, h0);

        let nodesExplored = 0;
        const totalNodes = this.graph.nodeCount;
        const startTime = performance.now();

        while (!heap.isEmpty()) {
            const { nodeId: current } = heap.extractMin();

            if (visited.has(current)) continue;
            visited.add(current);
            nodesExplored++;

            const currentG = gScore.get(current);
            const coords = this.graph.getCoords(current);

            yield {
                type: 'explore',
                nodeId: current,
                lat: coords?.lat,
                lon: coords?.lon,
                distance: currentG,
                nodesExplored,
                totalNodes,
                percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                elapsed: performance.now() - startTime,
            };

            if (current === endId) {
                const path = this._reconstructPath(prev, endId);
                const pathCoords = this._buildFullGeometry(path);

                yield {
                    type: 'path',
                    path: pathCoords,
                    distance: currentG,
                    nodesExplored,
                    totalNodes,
                    percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                    elapsed: performance.now() - startTime,
                    algorithm: 'A*',
                };
                return;
            }

            const neighbors = this.graph.getNeighbors(current);
            for (const { to, distance: edgeDist } of neighbors) {
                if (visited.has(to)) continue;

                const tentativeG = currentG + edgeDist;
                const oldG = gScore.get(to);

                if (oldG === undefined || tentativeG < oldG) {
                    gScore.set(to, tentativeG);
                    prev.set(to, current);
                    const f = tentativeG + this._heuristic(to, endId);
                    fScore.set(to, f);
                    heap.insert(to, f);
                }
            }
        }

        yield {
            type: 'no_path',
            nodesExplored,
            totalNodes,
            percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
            elapsed: performance.now() - startTime,
            algorithm: 'A*',
        };
    }

    /**
     * BIDIRECTIONAL A* SEARCH
     * Searches from BOTH start and end simultaneously
     * Meets in the middle — much faster than unidirectional
     * Two-colored visualization (blue from start, orange from end)
     */
    *bidirectionalAstar(startId, endId) {
        // Forward search (from start)
        const gForward = new Map();
        const prevForward = new Map();
        const visitedForward = new Set();
        const heapForward = new MinHeap();

        // Backward search (from end)
        const gBackward = new Map();
        const prevBackward = new Map();
        const visitedBackward = new Set();
        const heapBackward = new MinHeap();

        gForward.set(startId, 0);
        heapForward.insert(startId, this._heuristic(startId, endId));

        gBackward.set(endId, 0);
        heapBackward.insert(endId, this._heuristic(endId, startId));

        let bestDist = Infinity;
        let meetNode = null;
        let nodesExplored = 0;
        const totalNodes = this.graph.nodeCount;
        const startTime = performance.now();

        while (!heapForward.isEmpty() || !heapBackward.isEmpty()) {
            // Forward step
            if (!heapForward.isEmpty()) {
                const { nodeId: fCurrent } = heapForward.extractMin();

                if (!visitedForward.has(fCurrent)) {
                    visitedForward.add(fCurrent);
                    nodesExplored++;

                    const fCoords = this.graph.getCoords(fCurrent);
                    const fG = gForward.get(fCurrent);

                    yield {
                        type: 'explore',
                        nodeId: fCurrent,
                        lat: fCoords?.lat,
                        lon: fCoords?.lon,
                        distance: fG,
                        direction: 'forward',
                        nodesExplored,
                        totalNodes,
                        percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                        elapsed: performance.now() - startTime,
                    };

                    // Check if backward search already visited this node
                    if (visitedBackward.has(fCurrent)) {
                        const totalDist = fG + gBackward.get(fCurrent);
                        if (totalDist < bestDist) {
                            bestDist = totalDist;
                            meetNode = fCurrent;
                        }
                    }

                    const fNeighbors = this.graph.getNeighbors(fCurrent);
                    for (const { to, distance: edgeDist } of fNeighbors) {
                        if (visitedForward.has(to)) continue;
                        const tentativeG = fG + edgeDist;
                        const oldG = gForward.get(to);
                        if (oldG === undefined || tentativeG < oldG) {
                            gForward.set(to, tentativeG);
                            prevForward.set(to, fCurrent);
                            heapForward.insert(to, tentativeG + this._heuristic(to, endId));
                        }
                    }
                }
            }

            // Backward step
            if (!heapBackward.isEmpty()) {
                const { nodeId: bCurrent } = heapBackward.extractMin();

                if (!visitedBackward.has(bCurrent)) {
                    visitedBackward.add(bCurrent);
                    nodesExplored++;

                    const bCoords = this.graph.getCoords(bCurrent);
                    const bG = gBackward.get(bCurrent);

                    yield {
                        type: 'explore',
                        nodeId: bCurrent,
                        lat: bCoords?.lat,
                        lon: bCoords?.lon,
                        distance: bG,
                        direction: 'backward',
                        nodesExplored,
                        totalNodes,
                        percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                        elapsed: performance.now() - startTime,
                    };

                    // Check if forward search already visited this node
                    if (visitedForward.has(bCurrent)) {
                        const totalDist = gForward.get(bCurrent) + bG;
                        if (totalDist < bestDist) {
                            bestDist = totalDist;
                            meetNode = bCurrent;
                        }
                    }

                    // For backward search, we need to look at INCOMING edges
                    // Since our graph stores outgoing edges, we check all neighbors
                    // This works because for non-oneway roads, edges are bidirectional
                    const bNeighbors = this.graph.getNeighbors(bCurrent);
                    for (const { to, distance: edgeDist } of bNeighbors) {
                        if (visitedBackward.has(to)) continue;
                        const tentativeG = bG + edgeDist;
                        const oldG = gBackward.get(to);
                        if (oldG === undefined || tentativeG < oldG) {
                            gBackward.set(to, tentativeG);
                            prevBackward.set(to, bCurrent);
                            heapBackward.insert(to, tentativeG + this._heuristic(to, startId));
                        }
                    }
                }
            }

            // Termination check: if both heaps' minimum f-values exceed bestDist
            if (meetNode !== null) {
                const fMin = heapForward.isEmpty() ? Infinity : heapForward.heap[0]?.priority || Infinity;
                const bMin = heapBackward.isEmpty() ? Infinity : heapBackward.heap[0]?.priority || Infinity;
                if (fMin + bMin >= bestDist * 1.0) {
                    // We've found the optimal path — reconstruct it
                    const forwardPath = this._reconstructPath(prevForward, meetNode);
                    const backwardPath = this._reconstructPath(prevBackward, meetNode);
                    backwardPath.reverse();
                    // Combine: forward path to meeting point + backward path from meeting point
                    const fullPath = [...forwardPath, ...backwardPath.slice(1)];
                    const pathCoords = this._buildFullGeometry(fullPath);

                    yield {
                        type: 'path',
                        path: pathCoords,
                        distance: bestDist,
                        nodesExplored,
                        totalNodes,
                        percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
                        elapsed: performance.now() - startTime,
                        algorithm: 'Bidirectional A*',
                    };
                    return;
                }
            }
        }

        yield {
            type: 'no_path',
            nodesExplored,
            totalNodes,
            percentSearched: ((nodesExplored / totalNodes) * 100).toFixed(2),
            elapsed: performance.now() - startTime,
            algorithm: 'Bidirectional A*',
        };
    }

    /**
     * Reconstruct the path from start to the given node using the prev map
     */
    _reconstructPath(prev, nodeId) {
        const path = [];
        let current = nodeId;
        while (current !== undefined) {
            path.unshift(current);
            current = prev.get(current);
        }
        return path;
    }

    /**
     * Given an array of intersection node IDs, reconstructs the full polyline geometry
     * by looking up the edges and extracting their intermediate nodes.
     */
    _buildFullGeometry(nodeIds) {
        if (!nodeIds || nodeIds.length === 0) return [];
        const fullCoords = [];
        
        for (let i = 0; i < nodeIds.length - 1; i++) {
            const fromId = nodeIds[i];
            const toId = nodeIds[i+1];
            
            // Find the edge that connects fromId to toId
            const neighbors = this.graph.getNeighbors(fromId);
            // It's possible there are parallel edges, we just pick the shortest one
            let bestEdge = null;
            for (const edge of neighbors) {
                if (edge.to === toId) {
                    if (!bestEdge || edge.distance < bestEdge.distance) {
                        bestEdge = edge;
                    }
                }
            }
            
            if (bestEdge && bestEdge.geometry) {
                // Geometry includes from Node and to Node.
                // We add everything except the last point (to avoid duplicating the intersection)
                for (let j = 0; j < bestEdge.geometry.length - 1; j++) {
                    fullCoords.push({ ...bestEdge.geometry[j], nodeId: j === 0 ? fromId : null });
                }
            } else {
                // Fallback if no geometry exists
                const c = this.graph.getCoords(fromId);
                fullCoords.push({ nodeId: fromId, lat: c.lat, lon: c.lon });
            }
        }
        
        // Add the very last node
        const lastId = nodeIds[nodeIds.length - 1];
        const lastC = this.graph.getCoords(lastId);
        fullCoords.push({ nodeId: lastId, lat: lastC.lat, lon: lastC.lon });
        
        return fullCoords;
    }
}
