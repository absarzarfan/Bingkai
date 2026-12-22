'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const INVOKE = [
  'dialog:openFiles', 'dialog:openMixed', 'dialog:pickFolder', 'dialog:saveCsv',
  'paths:expand', 'paths:stat', 'folder:siblings', 'viewer:prepare', 'edit:open', 'edit:export', 'media:probe', 'thumb:get',
  'convert:start', 'convert:cancel', 'optimize:start', 'optimize:cancel',
  'presets:list', 'presets:save', 'presets:delete', 'watch:list', 'watch:save', 'watch:remove',
  'archive:run', 'archive:cancel', 'pdf:info', 'pdf:engines', 'pdf:run', 'pdf:read', 'pdf:saveImage',
  'shell:showItem', 'shell:openPath', 'app:initialFile', 'app:info', 'pdfthumb:status', 'pdfthumb:set',
  'update:check', 'update:openReleases',
];
const EVENTS = ['convert:progress', 'optimize:progress', 'archive:progress', 'watch:event', 'open-file'];

contextBridge.exposeInMainWorld('api', {
  invoke: (channel, ...args) => {
    if (!INVOKE.includes(channel)) throw new Error(`Channel tidak diizinkan: ${channel}`);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel, cb) => {
    if (!EVENTS.includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => cb(data));
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
});
