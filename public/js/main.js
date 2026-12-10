/* Boot: wires simulation, map and UI, runs the animation loop. */
(function (AS) {
  'use strict';
  const sim = new AS.Sim('flood');
  const mapEl = document.getElementById('map');
  const ui = new AS.UI(sim);
  const map = new AS.MapView(mapEl, sim, (sel) => ui.onSelect(sel));
  ui.attach(map);
  const weather = new AS.Weather(sim);
  sim.on((t, d) => { if (t === 'toast') ui.toast(d); });
  ui.update(true);

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.25, (now - last) / 1000); last = now;
    if (!sim.paused) sim.step(dt * sim.speed);
    map.updateVehicles();
    ui.frame(now);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  setInterval(() => ui.update(false), 400);
  AS.sim = sim; AS.map = map; AS.ui = ui; AS.weather = weather;
})(globalThis.AS = globalThis.AS || {});
