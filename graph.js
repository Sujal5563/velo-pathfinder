/**
 * Graph Construction Engine
 * Fetches complete road network from OpenStreetMap via Overpass API
 * Builds an adjacency-list graph with Haversine-weighted edges
 * Includes ALL road types — narrow lanes, galiyan, service roads, footpaths
 */

class RoadGraph {
    constructor() {
        // adjacency list: nodeId -> [{ to, distance, wayId, roadType }]
        this.adjacency = new Map();
        // node coordinates: nodeId -> { lat, lon }
        this.nodes = new Map();
        // metadata
        this.totalWays = 0;
        this.totalEdges = 0;
        this.bbox = null;
    }

    get nodeCount() {
        return this.nodes.size;
    }

    get edgeCount() {
        return this.totalEdges;
    }

    /**
     * Haversine formula — accurate distance between two lat/lon points in meters
     * Accounts for Earth's curvature (unlike Euclidean which Google sometimes uses for simplification)
     */
    static haversine(lat1, lon1, lat2, lon2) {
        const R = 6371000; // Earth's radius in meters
        const toRad = (deg) => (deg * Math.PI) / 180;

        const dLat = toRad(lat2 - lat1);
        const dLon = toRad(lon2 - lon1);
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    /**
     * Calculate bounding box with padding around an array of points
     * Padding ensures we capture all possible routes (not just the straight line)
     */
    static calculateBBox(points, paddingFactor = 0.3) {
        if (!points || points.length === 0) return null;
        
        let minLat = points[0].lat;
        let maxLat = points[0].lat;
        let minLon = points[0].lng;
        let maxLon = points[0].lng;

        for (const p of points) {
            if (p.lat < minLat) minLat = p.lat;
            if (p.lat > maxLat) maxLat = p.lat;
            if (p.lng < minLon) minLon = p.lng;
            if (p.lng > maxLon) maxLon = p.lng;
        }

        // Calculate padding based on distance, but cap it to ~5.5km (0.05 deg) 
        // to prevent massive routes (50km+) from requesting gigabytes of data from Overpass
        const latPad = Math.min((maxLat - minLat) * paddingFactor, 0.05) + 0.005; 
        const lonPad = Math.min((maxLon - minLon) * paddingFactor, 0.05) + 0.005;

        return {
            south: minLat - latPad,
            west: minLon - lonPad,
            north: maxLat + latPad,
            east: maxLon + lonPad,
        };
    }

    /**
     * Fetch the complete road network from Overpass API
     * Downloads EVERY road type — this is why we beat Google Maps
     */
    async fetchRoadNetwork(bbox, onProgress) {
        this.bbox = bbox;
        const { south, west, north, east } = bbox;

        if (onProgress) onProgress('building_query', 'Building Overpass query for ALL road types...');

        // This query fetches EVERY highway type — narrow galiyan, service roads, footpaths, everything
        // Increased timeout for very large areas like Delhi -> Gurgaon
        const query = `
            [out:json][timeout:900];
            (
                way["highway"](${south},${west},${north},${east});
            );
            out body;
            >;
            out skel qt;
        `;

        if (onProgress) onProgress('fetching', 'Downloading road network... (this may take a minute for large areas)');

        const endpoints = [
            'https://lz4.overpass-api.de/api/interpreter',
            'https://overpass-api.de/api/interpreter',
            'https://z.overpass-api.de/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter'
        ];

        let response = null;
        let lastError = null;

        for (const url of endpoints) {
            try {
                if (onProgress) onProgress('fetching', `Connecting to Overpass server: ${new URL(url).hostname}...`);
                
                response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: `data=${encodeURIComponent(query)}`,
                });

                if (response.ok) {
                    break; // Success!
                } else {
                    lastError = new Error(`Server ${new URL(url).hostname} returned ${response.status}`);
                }
            } catch (e) {
                lastError = e;
            }
        }

        if (!response || !response.ok) {
            throw new Error(`Overpass API error: All servers failed or timed out. Try a slightly shorter route. Last error: ${lastError.message}`);
        }

        const data = await response.json();

        if (onProgress) onProgress('parsing', `Received ${data.elements.length} elements. Parsing...`);

        await this._buildGraph(data.elements, onProgress);

        if (onProgress) onProgress('complete', `Graph built: ${this.nodeCount} nodes, ${this.totalEdges} edges from ${this.totalWays} roads`);

        return {
            nodeCount: this.nodeCount,
            edgeCount: this.totalEdges,
            wayCount: this.totalWays,
        };
    }

    /**
     * Build the adjacency-list graph from raw OSM elements
     */
    async _buildGraph(elements, onProgress) {
        // Step 1: Index all nodes
        const nodeMap = new Map();
        let nodeCount = 0;
        let wayCount = 0;

        for (const el of elements) {
            if (el.type === 'node') {
                nodeMap.set(el.id, { lat: el.lat, lon: el.lon });
                nodeCount++;
            }
        }

        if (onProgress) onProgress('indexing', `Indexed ${nodeCount} intersection points`);

        // Step 2: Count node references to identify intersections
        const nodeRefCount = new Map();
        const ways = [];

        for (const el of elements) {
            if (el.type === 'way' && el.tags && el.tags.highway) {
                ways.push(el);
                for (const nodeId of el.nodes) {
                    nodeRefCount.set(nodeId, (nodeRefCount.get(nodeId) || 0) + 1);
                }
            }
        }

        // Step 3: Build edges from ways
        // We split ways at intersections (nodes referenced by multiple ways)
        // This creates a proper graph where turns are possible at every intersection
        let edgeCount = 0;

        for (const way of ways) {
            const tags = way.tags || {};
            const highway = tags.highway;
            let isOneway = tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout';
            const isReversed = tags.oneway === '-1';
            
            // In many cities, bicycles are legally allowed to go both ways on a car one-way street
            if (tags['oneway:bicycle'] === 'no' || tags['cycleway'] === 'opposite' || tags['cycleway:left'] === 'opposite_lane') {
                isOneway = false;
            }

            // Determine road speed factor for this type
            // We use this to compute a DISTANCE-based weight (not time-based)
            // Lower factor = road geometry might be more winding so we're more careful
            const roadType = highway;

            const nodes = way.nodes;
            let segStartIdx = 0;

            for (let i = 0; i < nodes.length; i++) {
                const nodeId = nodes[i];
                const coord = nodeMap.get(nodeId);
                if (!coord) continue;

                // Store this node in our graph
                if (!this.nodes.has(nodeId)) {
                    this.nodes.set(nodeId, { lat: coord.lat, lon: coord.lon });
                }

                // Split at intersections (nodes used by multiple ways) or at endpoints
                const isIntersection = (nodeRefCount.get(nodeId) || 0) > 1;
                const isEndpoint = i === 0 || i === nodes.length - 1;

                if ((isIntersection || isEndpoint) && i > segStartIdx) {
                    // Calculate the actual distance along this segment
                    let segDist = 0;
                    const segNodes = [];
                    for (let j = segStartIdx; j <= i; j++) {
                        const c = nodeMap.get(nodes[j]);
                        if (c) segNodes.push({ id: nodes[j], ...c });
                    }
                    for (let j = 1; j < segNodes.length; j++) {
                        segDist += RoadGraph.haversine(
                            segNodes[j - 1].lat, segNodes[j - 1].lon,
                            segNodes[j].lat, segNodes[j].lon
                        );
                    }

                    const fromNode = nodes[segStartIdx];
                    const toNode = nodes[i];

                    if (fromNode !== toNode && segDist > 0) {
                        const fwdGeom = segNodes.map(n => ({ lat: n.lat, lon: n.lon }));
                        const revGeom = [...fwdGeom].reverse();
                        
                        // Add edge (and reverse if not one-way)
                        if (!isReversed) {
                            this._addEdge(fromNode, toNode, segDist, way.id, roadType, fwdGeom);
                            edgeCount++;
                        }
                        if (!isOneway || isReversed) {
                            this._addEdge(toNode, fromNode, segDist, way.id, roadType, revGeom);
                            edgeCount++;
                        }
                    }

                    segStartIdx = i;
                }
            }

            wayCount++;
            if (wayCount % 500 === 0) {
                if (onProgress) onProgress('building', `Processing road ${wayCount}/${ways.length}...`);
                // Yield to main thread every 1000 ways to keep UI responsive
                if (wayCount % 1000 === 0) {
                    await new Promise(resolve => setTimeout(resolve, 0));
                }
            }
        }

        this.totalWays = wayCount;
        this.totalEdges = edgeCount;
    }

    /**
     * Add a directed edge to the adjacency list
     */
    _addEdge(from, to, distance, wayId, roadType, geometry) {
        if (!this.adjacency.has(from)) {
            this.adjacency.set(from, []);
        }
        this.adjacency.get(from).push({ to, distance, wayId, roadType, geometry });
    }

    /**
     * Get neighbors of a node
     */
    getNeighbors(nodeId) {
        return this.adjacency.get(nodeId) || [];
    }

    /**
     * Get coordinates of a node
     */
    getCoords(nodeId) {
        return this.nodes.get(nodeId);
    }

    /**
     * Find the closest graph node to a given lat/lon
     * This snaps the user's click to the nearest road
     */
    findClosestNode(lat, lon) {
        let closest = null;
        let minDist = Infinity;

        for (const [nodeId, coords] of this.nodes) {
            // Only consider nodes that have edges (are part of the road network)
            if (!this.adjacency.has(nodeId)) continue;

            const dist = RoadGraph.haversine(lat, lon, coords.lat, coords.lon);
            if (dist < minDist) {
                minDist = dist;
                closest = nodeId;
            }
        }

        return { nodeId: closest, distance: minDist };
    }

    /**
     * Clear the graph
     */
    clear() {
        this.adjacency.clear();
        this.nodes.clear();
        this.totalWays = 0;
        this.totalEdges = 0;
        this.bbox = null;
    }
}
