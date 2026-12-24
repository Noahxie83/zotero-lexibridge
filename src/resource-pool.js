/* SPDX-License-Identifier: GPL-3.0-or-later */
import { ResourceCancelledError } from './resources.js';

const MAX_POOL_BYTES = 64 * 1024 * 1024;

// Active popups lease their sources. Only a bounded number of idle sources
// survive, so eviction never interrupts a popup's subsequent audio requests.
export class ResourcePool {
  constructor(open, capacity = 6, { maxBytes = MAX_POOL_BYTES } = {}) {
    this.open = open; this.capacity = capacity; this.maxBytes = maxBytes; this.entries = new Map();
  }
  entry(path) {
    let entry = this.entries.get(path);
    if (!entry) {
      entry = { refs: 0, closed: false };
      entry.promise = Promise.resolve().then(() => this.open(path, () => entry.closed)).then(resources => {
        if (entry.closed) { resources.close(); throw new ResourceCancelledError(); }
        entry.resources = resources; this.trim(); return resources;
      }, error => { if (this.entries.get(path) === entry) this.entries.delete(path); throw error; });
    }
    this.entries.delete(path); this.entries.set(path, entry);
    return entry;
  }
  load(path) { return this.entry(path).promise; }
  // Read an already opened source without changing its position in the LRU.
  peek(path) { return this.entries.get(path)?.resources; }
  get bytes() {
    let total = 0;
    for (const { resources } of this.entries.values()) total += resources?.memoryBytes || 0;
    return total;
  }
  async acquire(path) {
    const entry = this.entry(path); entry.refs++;
    let released = false;
    const release = () => { if (!released) { released = true; entry.refs--; this.trim(); } };
    try { return { resources: await entry.promise, release }; } catch (error) { release(); throw error; }
  }
  evict(path, entry) {
    this.entries.delete(path); entry.closed = true;
    entry.promise.then(resources => resources.close()).catch(() => {});
  }
  invalidate(path) {
    const entry = this.entries.get(path);
    if (entry) this.evict(path, entry);
  }
  trim() {
    const idle = [...this.entries].filter(([, entry]) => !entry.refs);
    while (idle.length > this.capacity || (idle.length > 1 && this.bytes > this.maxBytes)) this.evict(...idle.shift());
    // Keep the latest source open, but its decoded blocks can be read again.
    if (idle.length && this.bytes > this.maxBytes) idle[0][1].resources?.clearCache?.();
  }
  clear() { for (const [path, entry] of this.entries) this.evict(path, entry); }
}
