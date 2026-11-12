// Decode HEIC/HEIF di thread terpisah supaya jendela aplikasi tidak macet.
const { parentPort } = require('worker_threads');
const fs = require('fs');
const decode = require('heic-decode');

parentPort.on('message', async ({ id, file }) => {
  try {
    const buffer = await fs.promises.readFile(file);
    const { width, height, data } = await decode({ buffer });
    const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    parentPort.postMessage({ id, width, height, data: ab }, [ab]);
  } catch (err) {
    parentPort.postMessage({ id, error: String((err && err.message) || err) });
  }
});
