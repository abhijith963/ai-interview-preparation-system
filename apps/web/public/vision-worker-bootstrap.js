// A classic worker can use the MediaPipe runtime's importScripts loader.
// Loading the application module dynamically keeps Vite development and production compatible.
self.onmessage = async ({ data }) => {
  try {
    await import(data.moduleUrl);
    self.onmessage({ data: { type: 'init', assetBase: data.assetBase } });
  } catch {
    self.postMessage({ type: 'ready', face: false, pose: false });
  }
};
