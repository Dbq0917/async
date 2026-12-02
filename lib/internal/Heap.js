// Binary min-heap implementation used for priority queue.
// Implementation is stable, i.e. push time is considered for equal priorities
export default class Heap {
    constructor(aging = {}) {
        this.heap = [];
        this.pushCount = Number.MIN_SAFE_INTEGER;

        // Priority aging: the effective score of a waiting task is lowered
        // over time so a low-priority task can never be starved forever.
        this.agingEnabled = aging.enabled === true;
        this.agingInterval = aging.interval != null ? aging.interval : 1000;
        this.agingDecay = aging.decay != null ? aging.decay : 1;
    }

    get length() {
        return this.heap.length;
    }

    empty () {
        this.heap = [];
        return this;
    }

    percUp(index) {
        let p;

        while (index > 0 && smaller(this.heap[index], this.heap[p=parent(index)])) {
            let t = this.heap[index];
            this.heap[index] = this.heap[p];
            this.heap[p] = t;

            index = p;
        }
    }

    percDown(index) {
        let l;

        while ((l=leftChi(index)) < this.heap.length) {
            if (l+1 < this.heap.length && smaller(this.heap[l+1], this.heap[l])) {
                l = l+1;
            }

            if (smaller(this.heap[index], this.heap[l])) {
                break;
            }

            let t = this.heap[index];
            this.heap[index] = this.heap[l];
            this.heap[l] = t;

            index = l;
        }
    }

    push(node) {
        node.pushCount = ++this.pushCount;
        node.enqueuedAt = Date.now();
        node.score = node.priority;
        this.heap.push(node);
        this.percUp(this.heap.length-1);
    }

    // Recompute the score of every waiting node from its waiting time and
    // rebuild the heap. Only queued nodes are touched; running tasks have
    // already left the heap and are never re-ranked.
    refresh () {
        if (!this.agingEnabled) {
            return this;
        }

        for (let i = 0; i < this.heap.length; i++) {
            this.heap[i].score = effectiveScore(this.heap[i], this);
        }

        for (let i = parent(this.heap.length - 1); i >= 0; i--) {
            this.percDown(i);
        }

        return this;
    }

    unshift(node) {
        return this.heap.push(node);
    }

    shift() {
        let [top] = this.heap;

        this.heap[0] = this.heap[this.heap.length-1];
        this.heap.pop();
        this.percDown(0);

        return top;
    }

    toArray() {
        return [...this];
    }

    *[Symbol.iterator] () {
        for (let i = 0; i < this.heap.length; i++) {
            yield this.heap[i].data;
        }
    }

    remove (testFn) {
        let j = 0;
        for (let i = 0; i < this.heap.length; i++) {
            if (!testFn(this.heap[i])) {
                this.heap[j] = this.heap[i];
                j++;
            }
        }

        this.heap.splice(j);

        for (let i = parent(this.heap.length-1); i >= 0; i--) {
            this.percDown(i);
        }

        return this;
    }
}

function leftChi(i) {
    return (i<<1)+1;
}

function parent(i) {
    return ((i+1)>>1)-1;
}

function smaller(x, y) {
    const xScore = x.score != null ? x.score : x.priority;
    const yScore = y.score != null ? y.score : y.priority;

    if (xScore !== yScore) {
        return xScore < yScore;
    }
    else if (x.priority !== y.priority) {
        return x.priority < y.priority;
    }
    else {
        return x.pushCount < y.pushCount;
    }
}

function effectiveScore(node, heap) {
    const waitedTicks = (Date.now() - node.enqueuedAt) / heap.agingInterval;
    return node.priority - waitedTicks * heap.agingDecay;
}

