// Detects whether the data folder survives container re-creation.
// Inside Docker, /data must be a bind mount or a named volume: an anonymous volume (or no mount at all)
// is silently replaced by an empty one on the next "docker run" / image update, and the family is gone.
const fs = require('node:fs');
const path = require('node:path');

function unescapeMount(s) { return s.replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))); }

function inDocker() {
  try {
    return fs.existsSync('/.dockerenv') || /docker|containerd|kubepods/.test(fs.readFileSync('/proc/1/cgroup', 'utf8'));
  } catch { return fs.existsSync('/.dockerenv'); }
}

// `opts` lets tests pass a fake mount table instead of reading the real one.
function storageStatus(dataDir, opts = {}) {
  const dir = path.resolve(dataDir);
  if (!(opts.docker ?? inDocker())) return { persistent: true, kind: 'host', dataDir: dir };
  let mounts = [];
  try {
    mounts = (opts.mountinfo ?? fs.readFileSync('/proc/self/mountinfo', 'utf8')).trim().split('\n').map(line => {
      const f = line.split(' ');
      return { root: unescapeMount(f[3]), point: unescapeMount(f[4]) };
    });
  } catch { return { persistent: true, kind: 'unknown', dataDir: dir }; }
  // The mount that holds the data folder (longest matching mount point)
  const m = mounts.filter(x => dir === x.point || dir.startsWith(x.point.endsWith('/') ? x.point : `${x.point}/`))
    .sort((a, b) => b.point.length - a.point.length)[0];
  if (!m || m.point === '/') return { persistent: false, kind: 'container', dataDir: dir };
  if (/\/volumes\/[0-9a-f]{64}\/_data$/.test(m.root)) return { persistent: false, kind: 'anonymous-volume', dataDir: dir };
  return { persistent: true, kind: /\/volumes\/[^/]+\/_data$/.test(m.root) ? 'named-volume' : 'bind-mount', dataDir: dir };
}

module.exports = { storageStatus };
