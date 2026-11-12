'use strict';
// Pool worker sederhana untuk optimasi foto (paralel, bisa dibatalkan).
const path = require('path');
const os = require('os');
const { Worker } = require('worker_threads');

class OptimizerPool {
  constructor(size = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)))) {
    this.size = size;
    this.workers = [];   // { worker, busy, jobId, reject }
    this.waiting = [];   // antrean { job, resolve, reject }
    this.seq = 0;
  }

  _spawn() {
    const slot = { worker: new Worker(path.join(__dirname, 'optimizer-worker.js')), busy: false, jobId: null, pending: null };
    slot.worker.on('message', (m) => {
      const p = slot.pending;
      if (!p || p.id !== m.id) return;
      slot.pending = null; slot.busy = false;
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.result);
      this._next();
    });
    slot.worker.on('error', (err) => {
      const p = slot.pending;
      slot.pending = null; slot.busy = false;
      this.workers = this.workers.filter((s) => s !== slot);
      if (p) p.reject(err);
      this._next();
    });
    this.workers.push(slot);
    return slot;
  }

  _next() {
    while (this.waiting.length) {
      let slot = this.workers.find((s) => !s.busy);
      if (!slot && this.workers.length < this.size) slot = this._spawn();
      if (!slot) return;
      const w = this.waiting.shift();
      slot.busy = true;
      slot.pending = { id: w.id, resolve: w.resolve, reject: w.reject, key: w.key };
      slot.worker.postMessage({ id: w.id, ...w.job });
    }
  }

  /** key dipakai untuk pembatalan. */
  run(key, job) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ id: ++this.seq, key, job, resolve, reject });
      this._next();
    });
  }

  cancel(key) {
    let hit = false;
    this.waiting = this.waiting.filter((w) => {
      if (w.key !== key) return true;
      w.reject(Object.assign(new Error('cancelled'), { cancelled: true })); hit = true; return false;
    });
    for (const slot of [...this.workers]) {
      if (slot.pending && slot.pending.key === key) {
        const p = slot.pending;
        slot.pending = null;
        this.workers = this.workers.filter((s) => s !== slot);
        slot.worker.terminate();
        p.reject(Object.assign(new Error('cancelled'), { cancelled: true }));
        hit = true;
      }
    }
    this._next();
    return hit;
  }

  async close() {
    this.waiting = [];
    await Promise.all(this.workers.map((s) => s.worker.terminate()));
    this.workers = [];
  }
}

module.exports = { OptimizerPool };
