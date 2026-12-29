// The camera screen: outlines the sheet live, focuses on it and takes a photo at full size.
import { h, dialog, ibtn, icon, pickFiles, toast } from './ui.js';
import { findSheet } from './detect.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const inTime = (p, ms) => Promise.race([p, wait(ms).then(() => { throw new Error('camera took too long'); })]);

// How crisp is the middle of this picture? Used to keep the better of two photos
async function crispness(blob) {
  const b = await createImageBitmap(blob), n = Math.min(1200, b.width, b.height), c = h('canvas', { width: n, height: n }), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(b, (n - b.width) / 2, (n - b.height) / 2); b.close();
  const D = x.getImageData(0, 0, n, n).data; let s = 0;
  for (let y = 2; y < n - 2; y += 2) for (let i = 2; i < n - 2; i++) { const o = (y * n + i) * 4 + 1, d = 2 * D[o] - D[o - 8] - D[o + 8]; s += d * d; }
  return s;
}

// Resolves with the photo as a list of files (empty when cancelled), just like pickFiles
export async function photograph() {
  const other = () => pickFiles('image/*', { camera: true });
  if (!navigator.mediaDevices?.getUserMedia) return other();
  const still = 'ImageCapture' in window; // without it the photo is a frame of the video, so the video must be as large as possible
  let stream, closed = false;
  const stop = () => stream?.getTracks().forEach(t => t.stop());
  const video = h('video', { muted: true, playsInline: true, autoplay: true }), over = h('canvas'), hint = h('p', { role: 'status' }, 'Starting the camera…');
  const shot = await dialog('Quick scan', close => {
    const wrap = h('div', { class: 'scanwrap cam' }, video, over);
    const light = ibtn('light', 'Light', () => { lamp = !lamp; tune(); light.setAttribute('aria-pressed', String(lamp)); }, { hidden: true, 'aria-pressed': 'false' });
    const fire = h('button', { type: 'button', class: 'shutter', 'aria-label': 'Take photo', disabled: true, onclick: take });
    let track, caps = {}, lamp = false, spot = null, tuned = null, quad = null, seen = 0, lost = 0, busy = false;

    // All camera settings go in one call, because each call replaces the one before
    async function tune(focus = 'continuous') {
      const o = {};
      if (caps.focusMode?.includes(focus)) o.focusMode = focus;
      if (spot && navigator.mediaDevices.getSupportedConstraints().pointsOfInterest) o.pointsOfInterest = [spot];
      if (caps.torch) o.torch = lamp;
      if (Object.keys(o).length) try { await inTime(track.applyConstraints({ advanced: [o] }), 1500); } catch (e) { console.warn('camera setting', e); }
    }
    async function start() {
      const size = still ? { width: { ideal: 1920 }, height: { ideal: 1440 } } : { width: { ideal: 4096 }, height: { ideal: 3072 } };
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, ...size } }); }
      catch (e) { console.warn(e); hint.textContent = e.name === 'NotAllowedError' ? 'Heft may not use the camera. Allow it in the browser settings, or use the camera app.' : 'The camera could not be started. Use the camera app instead.'; return; }
      if (closed) return stop();
      track = stream.getVideoTracks()[0]; caps = track.getCapabilities?.() || {}; light.hidden = !caps.torch;
      video.srcObject = stream; try { await video.play(); } catch {}
      fire.disabled = false; tune(); look();
    }
    function draw() {
      const r = wrap.getBoundingClientRect(), dpr = devicePixelRatio || 1, x = over.getContext('2d'); over.width = r.width * dpr; over.height = r.height * dpr; if (!quad) return;
      const k = Math.min(r.width / video.videoWidth, r.height / video.videoHeight), ox = (r.width - video.videoWidth * k) / 2, oy = (r.height - video.videoHeight * k) / 2, ready = seen > 3;
      x.scale(dpr, dpr); x.beginPath(); quad.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](p[0] * k + ox, p[1] * k + oy)); x.closePath();
      x.fillStyle = ready ? 'rgba(60,200,110,.16)' : 'rgba(91,131,255,.14)'; x.fill(); x.lineWidth = 4; x.lineJoin = 'round'; x.strokeStyle = ready ? '#3cc86e' : '#5b83ff'; x.stroke();
    }
    async function look() {
      while (!closed) {
        if (!busy && video.videoWidth) {
          const W = video.videoWidth, H = video.videoHeight, f = findSheet(video, W, H);
          if (f.q) {
            const far = quad ? Math.max(...f.q.map((p, i) => Math.hypot(p[0] - quad[i][0], p[1] - quad[i][1]))) / Math.max(W, H) : 1;
            quad = far < .06 ? quad.map((p, i) => [p[0] + (f.q[i][0] - p[0]) * .5, p[1] + (f.q[i][1] - p[1]) * .5]) : f.q; seen = far < .06 ? seen + 1 : 0; lost = 0;
            spot = { x: quad.reduce((s, p) => s + p[0], 0) / 4 / W, y: quad.reduce((s, p) => s + p[1], 0) / 4 / H };
            if (seen === 3 && (!tuned || Math.hypot(spot.x - tuned.x, spot.y - tuned.y) > .12)) { tuned = spot; tune(); } // focus on the sheet, not on the desk
          } else if (++lost > 4) { quad = null; seen = 0; }
          hint.textContent = f.light < 60 ? (caps.torch && !lamp ? 'It is dark here. Turn on the light for a sharper photo.' : 'It is dark here. More light makes the photo sharper.')
            : !quad ? 'Point the camera at the whole sheet' : f.area < .4 ? 'Move closer, so the sheet fills the picture' : seen > 3 ? 'Sheet found. Hold still and take the photo' : 'Hold still';
          draw();
        }
        await wait(110);
      }
    }
    async function frame() {
      const c = h('canvas', { width: video.videoWidth, height: video.videoHeight }); c.getContext('2d').drawImage(video, 0, 0);
      return new Promise(r => c.toBlob(r, 'image/jpeg', .96));
    }
    async function take() {
      if (busy) return; busy = true; fire.disabled = true; hint.textContent = 'Focusing. Hold still…';
      try {
        if (caps.focusMode?.includes('single-shot')) { await tune('single-shot'); await wait(700); }
        hint.textContent = 'Taking the photo. Hold still…'; const shots = [];
        if (still) try {
          const cam = new ImageCapture(track), can = await inTime(cam.getPhotoCapabilities(), 3000).catch(() => ({})), big = {};
          if (can.imageWidth?.max && can.imageHeight?.max) { big.imageWidth = can.imageWidth.max; big.imageHeight = can.imageHeight.max; }
          for (let i = 0; i < 2; i++) shots.push(await inTime(cam.takePhoto(big), 8000));
        } catch (e) { console.warn('photo', e); }
        if (!shots.length) {
          if (still) try { await inTime(track.applyConstraints({ width: { ideal: 4096 }, height: { ideal: 3072 } }), 3000); await wait(600); } catch {}
          for (let i = 0; i < 3; i++) { shots.push(await frame()); await wait(120); }
        }
        if (closed) return;
        let best = shots[0], top = -1; if (shots.length > 1) for (const s of shots) { const v = await crispness(s); if (v > top) { top = v; best = s; } }
        close(new File([best], 'photo.jpg', { type: best.type || 'image/jpeg' }));
      } catch (e) { console.error(e); toast('The photo did not work. Try again or use the camera app'); busy = false; fire.disabled = false; tune(); }
    }
    new ResizeObserver(() => draw()).observe(wrap); start();
    return [wrap, h('div', { class: 'scanbar cambar' }, hint, h('div', { class: 'camkeys' }, h('div', {}, light), fire, h('div', {}, h('button', { type: 'button', class: 'btn', onclick: () => close('app') }, icon('camera'), 'Camera app'))))];
  }, 'full');
  closed = true; stop(); video.srcObject = null;
  return shot === 'app' ? other() : shot ? [shot] : [];
}
