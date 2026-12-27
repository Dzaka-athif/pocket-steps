// Browsers slow a hidden tab's timers down to once a minute, but not a worker's.
setInterval(() => postMessage(0), 1000);
