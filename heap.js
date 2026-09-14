/**
 * Binary Min-Heap Priority Queue
 * O(log n) insert and extract-min operations
 * Used by Dijkstra/A* for efficient node exploration
 */
class MinHeap {
    constructor() {
        this.heap = [];
        this.positions = new Map(); // nodeId -> index in heap (for decrease-key)
    }

    get size() {
        return this.heap.length;
    }

    isEmpty() {
        return this.heap.length === 0;
    }

    /**
     * Insert a node with a given priority (distance/cost)
     * If the node already exists with a higher priority, update it
     */
    insert(nodeId, priority, data = {}) {
        if (this.positions.has(nodeId)) {
            // Decrease key if new priority is lower
            const idx = this.positions.get(nodeId);
            if (priority < this.heap[idx].priority) {
                this.heap[idx].priority = priority;
                this.heap[idx].data = data;
                this._bubbleUp(idx);
            }
            return;
        }

        const node = { nodeId, priority, data };
        this.heap.push(node);
        const idx = this.heap.length - 1;
        this.positions.set(nodeId, idx);
        this._bubbleUp(idx);
    }

    /**
     * Extract the node with the smallest priority
     */
    extractMin() {
        if (this.isEmpty()) return null;

        const min = this.heap[0];
        const last = this.heap.pop();
        this.positions.delete(min.nodeId);

        if (this.heap.length > 0) {
            this.heap[0] = last;
            this.positions.set(last.nodeId, 0);
            this._sinkDown(0);
        }

        return min;
    }

    /**
     * Check if a node exists in the heap
     */
    has(nodeId) {
        return this.positions.has(nodeId);
    }

    /**
     * Get the priority of a node
     */
    getPriority(nodeId) {
        if (!this.positions.has(nodeId)) return Infinity;
        return this.heap[this.positions.get(nodeId)].priority;
    }

    _bubbleUp(idx) {
        while (idx > 0) {
            const parentIdx = Math.floor((idx - 1) / 2);
            if (this.heap[idx].priority >= this.heap[parentIdx].priority) break;
            this._swap(idx, parentIdx);
            idx = parentIdx;
        }
    }

    _sinkDown(idx) {
        const length = this.heap.length;
        while (true) {
            let smallest = idx;
            const left = 2 * idx + 1;
            const right = 2 * idx + 2;

            if (left < length && this.heap[left].priority < this.heap[smallest].priority) {
                smallest = left;
            }
            if (right < length && this.heap[right].priority < this.heap[smallest].priority) {
                smallest = right;
            }

            if (smallest === idx) break;
            this._swap(idx, smallest);
            idx = smallest;
        }
    }

    _swap(i, j) {
        this.positions.set(this.heap[i].nodeId, j);
        this.positions.set(this.heap[j].nodeId, i);
        [this.heap[i], this.heap[j]] = [this.heap[j], this.heap[i]];
    }

    /**
     * Clear the heap
     */
    clear() {
        this.heap = [];
        this.positions.clear();
    }
}
