/**
 * Search Animation Engine — v2
 * 
 * FIXES: Canvas is now placed on the map CONTAINER (not inside the map pane),
 * and uses latLngToContainerPoint for correct positioning at all zoom levels.
 * The final path uses a native Leaflet Polyline so it stays locked to the map
 * during zoom/pan without any drift.
 *
 * Features:
 * - Color-coded exploration wavefront (blue → purple → red)
 * - Bidirectional coloring (blue from start, orange from end)
 * - Permanent Leaflet Polyline for final path (zoom-stable)
 * - Canvas used only during animation for explored-node dots
 * - Live statistics overlay
 */

class SearchAnimator {
    constructor(map) {
        this.map = map;
        this.canvas = null;
        this.ctx = null;
        this.exploredNodes = [];
        this.pathNodes = [];
        this.pathLine = null;       // Leaflet Polyline – zoom-stable
        this.pathGlow = null;       // Leaflet Polyline glow layer
        this.animationId = null;
        this.isAnimating = false;
        this.speed = 50;
        this.maxDistance = 0;
        this.nodesVisible = true;   // toggle explored-nodes visibility

        this._initCanvas();

        // Redraw explored dots whenever the map view changes
        this.map.on('moveend zoomend resize', () => this._redraw());
    }

    /**
     * Create a canvas overlay OUTSIDE the map pane, directly on the container.
     * This means latLngToContainerPoint coordinates map 1-to-1 to canvas pixels.
     */
    _initCanvas() {
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'search-canvas';
        this.canvas.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            z-index: 450;
            pointer-events: none;
        `;

        // Append to the map container itself – NOT inside .leaflet-map-pane
        this.map.getContainer().appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d');
        this._resizeCanvas();
        this.map.on('resize', () => this._resizeCanvas());
    }

    _resizeCanvas() {
        const c = this.map.getContainer();
        this.canvas.width = c.clientWidth;
        this.canvas.height = c.clientHeight;
    }

    /**
     * Color for an explored node based on distance and direction
     */
    _getNodeColor(node, maxDist) {
        if (node.direction === 'backward') {
            const t = Math.min(node.distance / (maxDist || 1), 1);
            return `rgba(255,${Math.floor(140 + (1 - t) * 115)},${Math.floor(50 * (1 - t))},0.55)`;
        }
        const t = Math.min(node.distance / (maxDist || 1), 1);
        return `rgba(${Math.floor(50 + t * 200)},${Math.floor(100 * (1 - t))},${Math.floor(255 - t * 100)},0.55)`;
    }

    /**
     * Redraw explored-node dots onto the canvas.
     * The final path is NOT drawn here — it's a Leaflet Polyline.
     */
    _redraw() {
        if (!this.ctx) return;

        const c = this.map.getContainer();
        this.canvas.width = c.clientWidth;
        this.canvas.height = c.clientHeight;

        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        if (this.exploredNodes.length === 0 || !this.nodesVisible) return;

        const zoom = this.map.getZoom();
        const r = Math.max(1.5, Math.min(4, zoom - 11));

        // Batch draw for performance
        const bounds = this.map.getBounds();
        // Batch nodes by color for much faster rendering
        const colorBuckets = new Map();
        for (const node of this.exploredNodes) {
            if (node.lat == null || node.lon == null) continue;
            if (node.lat < bounds.getSouth() || node.lat > bounds.getNorth() ||
                node.lon < bounds.getWest()  || node.lon > bounds.getEast()) continue;

            const color = this._getNodeColor(node, this.maxDistance);
            if (!colorBuckets.has(color)) colorBuckets.set(color, []);
            colorBuckets.get(color).push(this.map.latLngToContainerPoint([node.lat, node.lon]));
        }

        for (const [color, points] of colorBuckets) {
            ctx.beginPath();
            ctx.fillStyle = color;
            for (const pt of points) {
                ctx.moveTo(pt.x + r, pt.y);
                ctx.arc(pt.x, pt.y, r, 0, 6.2832);
            }
            ctx.fill();
        }
    }

    /**
     * Add the final path as a native Leaflet Polyline.
     * Leaflet manages its position during zoom/pan automatically.
     */
    _addPathPolyline(pathCoords) {
        if (!this.pathLines) this.pathLines = [];
        if (!this.pathGlows) this.pathGlows = [];

        const latlngs = pathCoords.map(n => [n.lat, n.lon]);

        const glow = L.polyline(latlngs, {
            color: 'rgba(0, 255, 200, 0.25)',
            weight: 14,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
            className: 'path-glow-animated',
        }).addTo(this.map);
        this.pathGlows.push(glow);

        const line = L.polyline(latlngs, {
            color: '#00ffc8',
            weight: 6,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
            className: 'path-line-animated',
        }).addTo(this.map);
        this.pathLines.push(line);
    }

    _removePathPolyline() {
        if (this.pathGlows) {
            this.pathGlows.forEach(l => this.map.removeLayer(l));
            this.pathGlows = [];
        }
        if (this.pathLines) {
            this.pathLines.forEach(l => this.map.removeLayer(l));
            this.pathLines = [];
        }
    }

    /**
     * Run the pathfinding algorithm with animation
     */
    async animate(generator, onStats, speed = 50, keepPrevious = false) {
        if (!keepPrevious) this.clear();
        this.isAnimating = true;
        this.speed = speed;

        return new Promise((resolve) => {
            const step = () => {
                if (!this.isAnimating) { resolve(null); return; }

                const n = this.speed;
                for (let i = 0; i < n; i++) {
                    const result = generator.next();

                    if (result.done) {
                        this.isAnimating = false;
                        this._redraw();
                        resolve(null);
                        return;
                    }

                    const v = result.value;

                    if (v.type === 'explore') {
                        this.exploredNodes.push(v);
                        if (v.distance > this.maxDistance) this.maxDistance = v.distance;
                        if (onStats) onStats(v);
                    } else if (v.type === 'path') {
                        this.pathNodes = v.path;
                        this._addPathPolyline(v.path);   // Leaflet-managed polyline
                        // Auto-hide explored nodes for a clean view
                        this.nodesVisible = false;
                        this._redraw();
                        if (onStats) onStats(v);
                        this.isAnimating = false;
                        resolve(v);
                        return;
                    } else if (v.type === 'no_path') {
                        if (onStats) onStats(v);
                        this.isAnimating = false;
                        resolve(v);
                        return;
                    }
                }

                this._redraw();
                this.animationId = requestAnimationFrame(step);
            };

            this.animationId = requestAnimationFrame(step);
        });
    }

    stop() {
        this.isAnimating = false;
        if (this.animationId) { cancelAnimationFrame(this.animationId); this.animationId = null; }
    }

    clear() {
        this.stop();
        this.exploredNodes = [];
        this.pathNodes = [];
        this.maxDistance = 0;
        this._removePathPolyline();
        if (this.ctx) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    setSpeed(speed) { this.speed = speed; }

    /** Toggle explored-nodes visibility */
    toggleNodes() {
        this.nodesVisible = !this.nodesVisible;
        this._redraw();
        return this.nodesVisible;
    }
}
