'use strict';
// Worker thread: menjalankan optimasi foto di luar thread UI.
const { parentPort } = require('worker_threads');
const { optimizeImage } = require('./optimizer');

parentPort.on('message', async ({ id, input, output, options }) => {
  try {
    parentPort.postMessage({ id, result: await optimizeImage(input, output, options) });
  } catch (err) {
    parentPort.postMessage({ id, error: String((err && err.message) || err) });
  }
});
