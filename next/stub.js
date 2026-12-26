// stands in for the 3D stage where a test browser has no 3D: records calls, and shows a still if one was made for this size and screen
export function createStage(cv) {
  const c = cv.getContext('2d'), calls = [], st = { log: [], calls, a: null, m: 'intro' }; const q = new URLSearchParams(parent.location.search); const imgs = {};
  const rec = (n) => (...a) => { calls.push([n, ...a.map((x) => (typeof x === 'object' && x ? Object.keys(x).join() : x))]); if (calls.length > 300) calls.shift(); };
  for (const n of ['palette', 'warm', 'song', 'hook', 'empty', 'vote', 'drag', 'start', 'covers', 'tilt', 'setTier', 'fonts', 'cover']) st[n] = rec(n);
  st.anchor = (x, y, k, l) => { st.a = [x, y, k, l]; }; st.scrim = (...a) => { st.s = a; }; st.ready = async () => {}; st.mode = (m) => { st.m = m; };
  st.resize = (w, h) => { if (cv.width !== w * 2) cv.width = w * 2; if (cv.height !== h * 2) cv.height = h * 2; };
  st.frame = (now, f) => { st.f = f; const name = `${innerWidth}x${innerHeight}-${f.immersive ? 'full' : st.m === 'play' ? 'play' : 'intro'}`; let im = imgs[name];
    if (!im) { im = imgs[name] = new Image(); im.src = `next/s/${name}.jpg`; } c.setTransform(2, 0, 0, 2, 0, 0); c.fillStyle = '#17231c'; c.fillRect(0, 0, innerWidth, innerHeight);
    if (im.complete && im.naturalWidth) c.drawImage(im, 0, 0, innerWidth, innerHeight);
    else if (st.a) { const [x, y, k] = st.a; c.strokeStyle = '#7fd05a'; c.lineWidth = 2; if (f.immersive) { c.beginPath(); c.arc(x, y, k * .94, 0, 7); c.stroke(); } else { c.strokeRect(x - k, y - k, 2 * k, 2 * k); c.beginPath(); c.arc(x + k * .92, y, k * .94, 0, 7); c.stroke(); } } };
  st.info = () => ({}); return st;
}
