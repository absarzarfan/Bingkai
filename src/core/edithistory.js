'use strict';
// Riwayat undo/redo tak terbatas untuk Edit Foto. State diperlakukan immutable: simpan state baru, jangan ubah yang lama.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EditHistory = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  class History {
    constructor(initial) { this.stack = [initial]; this.index = 0; }
    get current() { return this.stack[this.index]; }
    get canUndo() { return this.index > 0; }
    get canRedo() { return this.index < this.stack.length - 1; }
    get size() { return this.stack.length; }
    push(state) {
      this.stack.length = this.index + 1; // aksi baru membuang jalur redo
      this.stack.push(state);
      this.index++;
      return state;
    }
    undo() { if (this.canUndo) this.index--; return this.current; }
    redo() { if (this.canRedo) this.index++; return this.current; }
    // Kembali ke keadaan awal sebagai satu langkah baru, jadi Reset pun bisa di-undo.
    reset(initial) { return this.push(initial); }
  }
  return { History };
});
