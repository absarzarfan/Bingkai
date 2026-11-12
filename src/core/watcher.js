'use strict';
// Watch folder: file baru yang masuk otomatis dioptimasi memakai preset yang dipilih.
const path = require('path');
const chokidar = require('chokidar');
const media = require('./media');

const OUT_DIRNAME = 'Bingkai-optimized';

class WatchManager {
  /**
   * process(file, rule) -> Promise<{ok, sizeIn, sizeOut, saving, skipped, error}>
   * emit(event) dipanggil untuk tiap perubahan status.
   */
  constructor({ process, emit }) {
    this.process = process;
    this.emit = emit;
    this.watchers = new Map(); // ruleId -> { watcher, busy:Set }
    this.chain = Promise.resolve();
  }

  outDirOf(rule) { return rule.outDir || path.join(rule.folder, OUT_DIRNAME); }

  isRunning(id) { return this.watchers.has(id); }

  start(rule) {
    this.stop(rule.id);
    if (!rule.enabled) return;
    const outDir = this.outDirOf(rule);
    const handled = new Set();
    const watcher = chokidar.watch(rule.folder, {
      ignoreInitial: !rule.processExisting,
      depth: rule.recursive ? 8 : 0,
      awaitWriteFinish: { stabilityThreshold: 1500, pollInterval: 200 },
      ignored: (p) => p === outDir || p.startsWith(outDir + path.sep) || /(^|[\\/])\./.test(path.relative(rule.folder, p)),
    });
    const onFile = (file) => {
      const kind = media.kindOf(file);
      if (!kind || (kind === 'video' && !rule.includeVideo)) return;
      if (handled.has(file)) return;
      handled.add(file);
      this.emit({ ruleId: rule.id, file, status: 'queued' });
      this.chain = this.chain.then(async () => {
        this.emit({ ruleId: rule.id, file, status: 'working' });
        try {
          const r = await this.process(file, rule);
          this.emit({ ruleId: rule.id, file, status: r.ok ? 'done' : 'error', ...r });
        } catch (e) {
          this.emit({ ruleId: rule.id, file, status: 'error', error: String(e.message || e) });
        }
      });
    };
    watcher.on('add', onFile);
    watcher.on('error', (e) => this.emit({ ruleId: rule.id, status: 'watch-error', error: String(e.message || e) }));
    this.watchers.set(rule.id, { watcher });
  }

  stop(id) {
    const w = this.watchers.get(id);
    if (w) { w.watcher.close(); this.watchers.delete(id); }
  }

  async closeAll() { await Promise.all([...this.watchers.values()].map((w) => w.watcher.close())); this.watchers.clear(); }
}

module.exports = { WatchManager, OUT_DIRNAME };
