/* UI: header, controls, swarm network, agent cards, log, details, orders and inventory panels. */
(function (AS) {
  'use strict';
  const D = AS.data, KM = AS.KM, fc = AS.fmtClock;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Math.round(n).toLocaleString('en-US');
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SK = (id) => D.SKUS.find((s) => s.id === id);

  function setHTML(el, html) {
    if (el._h === html) return;
    const ae = document.activeElement;
    const key = ae && el.contains(ae) ? ae.getAttribute('data-k') : null;
    el.innerHTML = html; el._h = html;
    if (key) { const n = el.querySelector(`[data-k="${key}"]`); if (n) n.focus({ preventScroll: true }); }
  }
  const stClass = (s) => 'st-' + s.toLowerCase();
  const NET = { orch: [190, 107], weather: [64, 40], inventory: [316, 40], route: [64, 174], fleet: [316, 174] };
  const LINKS = [['weather', 'route'], ['weather', 'orch'], ['orch', 'inventory'], ['inventory', 'route'], ['route', 'fleet'], ['fleet', 'orch'], ['route', 'orch']];
  const SHORT = { weather: 'Weather', inventory: 'Inventory', route: 'Route', fleet: 'Fleet', orch: 'Orchestrator' };
  const KEYS = Object.keys(SHORT);

  class UI {
    constructor(sim) {
      this.sim = sim; this.filter = null; this.ordFilter = 'active'; this.sel = null; this.pulses = []; this.map = null;
      this.bind();
      const inv = $('#inv-cat'); inv.innerHTML = '<option value="">All supplies</option>' + D.SKUS.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    }
    attach(map) { this.map = map; }

    /* ---------- events ---------- */
    bind() {
      const s = () => this.sim;
      $('#btn-guided-demo').addEventListener('click', () => this.runGuidedDemo());
      $('#scenario').addEventListener('change', (e) => this.switchScenario(e.target.value));
      $('#btn-order').addEventListener('click', () => { const o = s().randomOrder(); this.toast(`${o.id} (${o.pri}) received for ${s().nodes[o.drop].name}.`); this.update(true); });
      $('#btn-weather').addEventListener('click', () => { const h = s().triggerHazard('weather'); this.map.select({ type: 'hazard', id: h.id }); this.update(true); });
      $('#btn-block').addEventListener('click', () => { const h = s().triggerHazard('roadblock'); this.map.select({ type: 'hazard', id: h.id }); this.update(true); });
      $('#btn-clear').addEventListener('click', () => { s().clearTriggered(); if (this.sel && this.sel.type === 'hazard' && !s().hazards.find((h) => h.id === this.sel.id)) this.map.clear(); this.update(true); });
      $('#btn-batch').addEventListener('click', () => { s().dispatchBatch(); this.update(true); });
      $('#auto-p1').addEventListener('change', (e) => { s().autoP1 = e.target.checked; this.toast(`P1 auto-dispatch ${e.target.checked ? 'on' : 'off'}.`); });
      $('#btn-pause').addEventListener('click', (e) => { s().paused = !s().paused; e.currentTarget.setAttribute('aria-pressed', s().paused); e.currentTarget.textContent = s().paused ? 'Resume' : 'Pause'; this.update(true); });
      $('#speed').addEventListener('change', (e) => { s().speed = +e.target.value; this.update(true); });
      $('#btn-reset').addEventListener('click', () => { s().load(s().id); this.afterLoad(); this.toast('Scenario reset to its starting state.'); });
      $('#z-in').addEventListener('click', () => this.map.zoom(1.4));
      $('#z-out').addEventListener('click', () => this.map.zoom(1 / 1.4));
      $('#z-reset').addEventListener('click', () => this.map.reset());
      ['#inv-q', '#inv-cat', '#inv-hub', '#inv-low'].forEach((q) => $(q).addEventListener('input', () => this.update(true)));
      document.querySelectorAll('.seg-b').forEach((b) => b.addEventListener('click', () => {
        this.ordFilter = b.dataset.f; document.querySelectorAll('.seg-b').forEach((x) => x.setAttribute('aria-pressed', x === b)); this.update(true);
      }));
      document.addEventListener('click', (e) => {
        const t = e.target.closest('[data-act]'); if (!t) return;
        const a = t.dataset.act, id = t.dataset.id;
        if (a === 'agent') { this.filter = this.filter === id ? null : id; this.update(true); }
        else if (a === 'order') this.map.select({ type: 'order', id });
        else if (a === 'veh') this.map.select({ type: 'vehicle', id });
        else if (a === 'hub') this.map.select({ type: 'hub', id });
        else if (a === 'drop') this.map.select({ type: 'drop', id });
        else if (a === 'hz') this.map.select({ type: 'hazard', id });
        else if (a === 'clearhz') { this.sim.clearHazard(id); this.map.clear(); this.update(true); }
        else if (a === 'dismiss') this.map.clear();
        else if (a === 'dispatch1') { const o = this.sim.order(id); if (o) this.sim.dispatch(o); this.update(true); }
      });
    }
    runGuidedDemo() {
      const s = this.sim;
      s.load(s.id); s.autoP1 = false; s.paused = false; s.speed = 2;
      this.afterLoad();
      $('#speed').value = '2'; $('#auto-p1').checked = false;

      const reachable = s.drops().filter((d) => s.hubs().some((h) =>
        s.vehicles.some((v) => v.home === h.id && v.state === 'idle' && v.kind === 'truck') && s.path('road', h.id, d.id, false)
      ));
      const drop = reachable.sort((a, b) => b.pop - a.pop)[0] || s.drops()[0];
      const order = s.createOrder({ drop: drop.id, pri: 'P1', items: { med: 8, water: 48 } });
      const matched = s.matchOrder(order);
      const verified = matched && s.verifyOrder(order);

      if (verified && order.status === 2 && order.route && order.route.ok) {
        s.triggerHazard('roadblock', order.id);
        s.paused = true;
        $('#demo-status').textContent = `${order.id} is route-verified and paused for your dispatch approval. Review the route explanation, then choose Approve & dispatch.`;
        this.map.select({ type: 'order', id: order.id });
        this.toast('Guided demo ready: route recalculated after a road closure. Review and approve dispatch.');
      } else {
        s.paused = true;
        $('#demo-status').textContent = `${order.id} could not be fully verified with this scenario’s current simulated stock or fleet. Reset and try again, or inspect the order details.`;
        this.map.select({ type: 'order', id: order.id });
        this.toast(`${order.id} needs review; the simulation could not verify a safe dispatch.`);
      }
      this.update(true);
    }
    switchScenario(id) {
      this.sim.load(id); this.afterLoad();
      this.toast(`Scenario switched to ${this.sim.scn.name}. Telemetry and hazards updated.`);
    }
    afterLoad() {
      this.sel = null; this.filter = null; $('#scenario').value = this.sim.id; $('#auto-p1').checked = this.sim.autoP1;
      $('#demo-status').textContent = 'Scenario ready. Run the guided demo to create a verified relief order and review a route change before dispatch.';
      $('#btn-pause').textContent = 'Pause'; $('#btn-pause').setAttribute('aria-pressed', 'false');
      $('#inv-hub').innerHTML = '<option value="">All depots</option>' + this.sim.hubs().map((h) => `<option value="${h.id}">${esc(h.id + ' ' + h.name)}</option>`).join('');
      $('#inv-hub').value = '';
      this.map.setSim(this.sim); this.net = null; this.update(true);
    }
    toast(msg) {
      const t = $('#toast'); t.textContent = msg; t.classList.add('on');
      clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.remove('on'), 3800);
    }
    onSelect(sel) { this.sel = sel; this.renderDetail(); this.renderQuick(); }

    /* ---------- render ---------- */
    update(force) {
      const s = this.sim;
      if (!this._hubOpts) { this._hubOpts = true; $('#inv-hub').innerHTML = '<option value="">All depots</option>' + s.hubs().map((h) => `<option value="${h.id}">${esc(h.id + ' ' + h.name)}</option>`).join(''); }
      this.renderOverview(); this.renderHeader(); this.renderAgents(); this.renderLog(); this.renderQuick(); this.renderDetail();
      this.renderOrders(); this.renderInventory();
      this.map && this.map.sync(s.rev);
      const ready = s.orders.filter((o) => o.status === 2 && o.route && o.route.ok).length;
      $('#batch-n').textContent = ready; $('#btn-batch').setAttribute('aria-label', `Dispatch Relief Batch, ${ready} orders ready`);
      $('#btn-batch').classList.toggle('ready', ready > 0);
      const hs = s.drainHandoffs(); const now = performance.now();
      hs.slice(-4).forEach((h, i) => this.pulses.push({ from: h.from, to: h.to, t0: now + i * 180, kind: h.kind }));
    }
    renderOverview() {
      const s = this.sim;
      $('#ov-orders').textContent = num(s.openOrders().length);
      $('#ov-fleet').textContent = `${s.vehicles.filter((v) => v.state === 'enroute').length} / ${s.vehicles.length}`;
      $('#ov-hazards').textContent = num(s.activeHazards().length);
      $('#ov-delivered').textContent = num(s.orders.filter((o) => o.status === 4).length);
    }
    renderHeader() {
      const s = this.sim, sev = s.severity(), [lab, cls] = s.sevLabel(sev);
      setHTML($('#sev'), `<span class="lbl">Simulated severity</span><span class="sev-row"><span class="sev-bar sev-${cls}" aria-hidden="true"><i style="width:${sev}%"></i></span><b class="mono">${sev}</b><span class="chip c-${cls}">${lab}</span></span>`);
      setHTML($('#tele'), `<span class="tele-disclaimer">SIMULATED TELEMETRY</span>` + s.tele.map((t) => `<div class="t"><span>${esc(t.label)}</span><b class="mono">${t.value.toFixed(t.dp)}<small>${esc(t.unit)}</small></b></div>`).join(''));
      setHTML($('#clock'), `<span class="lbl">Demo clock</span><b class="mono">${fc(s.clock)}</b><span class="mono sp">${s.paused ? 'PAUSED' : s.speed + '×'}</span>`);
      $('#swarm-sub').textContent = `${s.openOrders().length} open orders`;
    }
    renderAgents() {
      const s = this.sim;
      setHTML($('#agents'), KEYS.map((k) => {
        const a = s.agents[k]; const on = this.filter === k;
        return `<li><button type="button" class="agent ${stClass(a.status)}" data-act="agent" data-id="${k}" data-k="ag:${k}" aria-pressed="${on}">
          <span class="a-top"><span class="a-name">${esc(a.name)}</span><span class="chip ${stClass(a.status)}">${a.status}</span></span>
          <span class="a-task">${esc(a.task)}</span>
          <span class="a-m"><span>Load <b class="mono">${Math.round(a.load)}%</b></span><span class="bar" aria-hidden="true"><i style="width:${a.load}%"></i></span>
          <span>Confidence <b class="mono">${Math.round(a.conf)}%</b></span><span class="bar cf" aria-hidden="true"><i style="width:${a.conf}%"></i></span></span></button></li>`;
      }).join(''));
      this.renderNet();
    }
    renderNet() {
      const s = this.sim, svg = $('#net');
      if (!this.net) {
        svg.innerHTML = '<g id="net-l"></g><g id="net-p"></g><g id="net-n"></g>';
        $('#net-l').innerHTML = LINKS.map(([a, b]) => `<line x1="${NET[a][0]}" y1="${NET[a][1]}" x2="${NET[b][0]}" y2="${NET[b][1]}" class="nl"/>`).join('');
        this.net = true;
      }
      setHTML($('#net-n'), KEYS.map((k) => {
        const a = s.agents[k], [x, y] = NET[k];
        return `<g class="nn ${stClass(a.status)}" transform="translate(${x} ${y})"><rect x="-56" y="-19" width="112" height="38" rx="7"/><text y="-3" class="n1" text-anchor="middle">${SHORT[k]}</text><text y="11" class="n2" text-anchor="middle">${a.status.toUpperCase()}</text></g>`;
      }).join(''));
    }
    frame(now) {
      if (!this.pulses.length || reduced()) { if (this.pulses.length) this.pulses = []; return; }
      const g = $('#net-p'); if (!g) return;
      let html = '';
      this.pulses = this.pulses.filter((p) => now - p.t0 < 900);
      this.pulses.forEach((p) => {
        const t = (now - p.t0) / 900; if (t < 0 || !NET[p.from] || !NET[p.to]) return;
        const [x1, y1] = NET[p.from], [x2, y2] = NET[p.to];
        html += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="pl ${p.kind}"/><circle cx="${x1 + (x2 - x1) * t}" cy="${y1 + (y2 - y1) * t}" r="5" class="pd ${p.kind}"/>`;
      });
      g.innerHTML = html;
    }
    renderLog() {
      const s = this.sim; const f = this.filter;
      const rows = s.logs.filter((l) => !f || l.from === f || l.to === f).slice(0, 40);
      $('#log-filter').textContent = f ? `Filtered: ${SHORT[f]} (select agent again to clear)` : 'All agents';
      setHTML($('#log'), rows.length ? rows.map((l) => `<li class="li ${l.kind}"><time class="mono">${fc(l.t)}</time><span class="rt"><b>${SHORT[l.from]}</b><i aria-hidden="true">→</i><span class="sr">to</span><b>${SHORT[l.to]}</b></span><span class="msg">${esc(l.msg)}</span></li>`).join('') : '<li class="li empty">No handoffs for this agent yet.</li>');
    }
    renderQuick() {
      const s = this.sim; const sel = this.sel;
      const b = (act, id, label, cls, pressed) => `<button type="button" class="qb ${cls || ''}" data-act="${act}" data-id="${id}" data-k="q:${act}:${id}" aria-pressed="${!!pressed}">${esc(label)}</button>`;
      const is = (t, id) => sel && sel.type === t && sel.id === id;
      setHTML($('#quick'), `<div class="qg"><span>Vehicles</span>${s.vehicles.map((v) => b('veh', v.id, v.id, 'v-' + v.state, is('vehicle', v.id))).join('')}</div>
        <div class="qg"><span>Hubs</span>${s.hubs().map((h) => b('hub', h.id, h.id, '', is('hub', h.id))).join('')}</div>
        <div class="qg"><span>Drop zones</span>${s.drops().map((d) => b('drop', d.id, d.id, '', is('drop', d.id))).join('')}</div>
        <div class="qg"><span>Hazards</span>${s.activeHazards().map((h) => b('hz', h.id, h.name, 'hz' + h.sev, is('hazard', h.id))).join('') || '<em>None active</em>'}</div>`);
    }

    /* ---------- details ---------- */
    chain(nodes) { return nodes.map((n) => `<span class="pill">${n}</span>`).join('<i class="arr" aria-hidden="true">›</i>'); }
    coord(x, y) {
      const o = this.sim.scn.origin; const la = o.lat - y * 0.00054, lo = o.lon + x * 0.00057;
      return `${la.toFixed(4)}°N ${lo.toFixed(4)}°E · Grid ${this.sim.gridRef(x, y)}`;
    }
    items(o) { return Object.entries(o.items).map(([k, q]) => `<span class="it"><b class="mono">${q}</b> ${SK(k).name}</span>`).join(''); }
    why(r, label) {
      if (!r) return '';
      return `<div class="why"><h4>${label || 'Why this route'}</h4><p>${esc(r.reason)}</p>
        <div class="ch"><span class="cl">Chosen</span>${r.nodes.length ? this.chain(r.nodes) : '<em>none</em>'}</div>
        ${r.rerouted ? `<div class="ch alt"><span class="cl">Original</span>${this.chain(r.primary)}</div>` : ''}
        <div class="rm mono">${(r.len * KM).toFixed(1)} km · ${r.ok ? 'verified clear' : 'NO SAFE PATH'}</div></div>`;
    }
    renderDetail() {
      const s = this.sim, sel = this.sel, el = $('#detail');
      let html = '';
      const head = (title, chip, cls) => `<div class="dh"><h3>${title}</h3>${chip ? `<span class="chip ${cls}">${chip}</span>` : ''}<button type="button" class="btn sm" data-act="dismiss">Close</button></div>`;
      if (!sel) {
        const hz = s.activeHazards(); const moving = s.vehicles.filter((v) => v.state === 'enroute').length;
        html = `<div class="dh"><h3>Situation summary</h3></div><p class="hint">${esc(s.scn.blurb)} Select a vehicle, depot, drop zone, hazard or route on the map to see why it was chosen or rerouted.</p>
        <dl class="kv"><div><dt>Active hazards</dt><dd class="mono">${hz.length}</dd></div><div><dt>Blocking</dt><dd class="mono">${hz.filter((h) => h.blocks.length).length}</dd></div><div><dt>Vehicles en route</dt><dd class="mono">${moving}</dd></div><div><dt>Delivered</dt><dd class="mono">${s.orders.filter((o) => o.status === 4).length}</dd></div></dl>`;
      } else if (sel.type === 'vehicle') {
        const v = s.vehicle(sel.id); const o = v && s.order(v.orderId);
        if (v) {
          const eta = o ? s.etaMin(o) : null;
          const stLabel = { idle: 'Idle', assigned: 'Loaded, awaiting dispatch', enroute: 'En route', returning: 'Returning', hold: 'Holding, no safe path' }[v.state];
          html = head(`${v.id} <small>${v.kind}</small>`, stLabel, v.state === 'hold' ? 'c-crit' : v.state === 'enroute' ? 'c-safe' : 'c-idle') +
            `<dl class="kv"><div><dt>Home depot</dt><dd>${v.home} ${esc(s.nodes[v.home].name)}</dd></div>
            <div><dt>Cargo</dt><dd>${o ? `<button type="button" class="lnk" data-act="order" data-id="${o.id}" data-k="d:o">${o.id}</button> ${Math.round(AS.weightOf(o.reserved || o.items))} kg` : 'Empty'}</dd></div>
            <div><dt>Capacity</dt><dd class="mono">${num(v.cap)} kg</dd></div>
            <div><dt>Ground speed</dt><dd class="mono">${Math.round(v.speed * KM * 60 * s.slowFactor(v))} km/h</dd></div>
            <div><dt>Position</dt><dd class="mono">${this.coord(v.pos.x, v.pos.y)}</dd></div>
            <div><dt>Next waypoint</dt><dd class="mono">${v.wp[0] || '—'}</dd></div>
            <div><dt>ETA</dt><dd class="mono">${eta != null ? `${Math.round(eta)} min · ${fc(s.clock + eta)}` : '—'}</dd></div></dl>` +
            (v.route ? this.why(v.route, v.state === 'returning' ? 'Why this return route' : 'Why this route') : '<p class="hint">Standing by at depot. No route assigned.</p>');
        }
      } else if (sel.type === 'order') {
        const o = s.order(sel.id);
        if (o) {
          const eta = s.etaMin(o);
          html = head(`${o.id} <small>${o.pri}</small>`, AS.STAGES[o.status], 'c-info') +
            `<div class="its">${this.items(o)}</div><dl class="kv"><div><dt>Destination</dt><dd>${o.drop} ${esc(s.nodes[o.drop].name)}</dd></div>
            <div><dt>Source depot</dt><dd>${o.hub ? o.hub + ' ' + esc(s.nodes[o.hub].name) : 'Not matched'}</dd></div>
            <div><dt>Vehicle</dt><dd>${o.vehicle ? `<button type="button" class="lnk" data-act="veh" data-id="${o.vehicle}" data-k="d:v">${o.vehicle}</button>` : '—'}</dd></div>
            <div><dt>ETA</dt><dd class="mono">${o.status === 4 ? 'Delivered ' + fc(o.delivered) : eta != null ? `${Math.round(eta)} min · ${fc(s.clock + eta)}` : '—'}</dd></div></dl>` +
            (o.status === 2 && o.route && o.route.ok ? `<p class="approval-note">Route verified in simulation. Dispatch waits for operator approval.</p><p><button type="button" class="btn go sm" data-act="dispatch1" data-id="${o.id}">Approve &amp; dispatch</button></p>` : '') +
            (o.route ? this.why(o.route) : '<p class="hint">Route is verified after stock is matched and a vehicle is assigned.</p>');
        }
      } else if (sel.type === 'hub') {
        const n = s.nodes[sel.id], st = s.hubStatus(sel.id);
        html = head(`${n.id} ${esc(n.name)}`, st.cut ? 'Cut off by road' : st.lowSkus.length ? 'Low stock' : 'Operational', st.cut ? 'c-crit' : st.lowSkus.length ? 'c-warn' : 'c-safe') +
          `<dl class="kv"><div><dt>Position</dt><dd class="mono">${this.coord(n.x, n.y)}</dd></div><div><dt>Road links open</dt><dd class="mono">${st.open} of ${st.roads}</dd></div>
          <div><dt>Vehicles</dt><dd>${st.vehicles.map((v) => `<button type="button" class="lnk" data-act="veh" data-id="${v.id}" data-k="d:${v.id}">${v.id}</button> <small>${v.state}</small>`).join(', ')}</dd></div>
          <div><dt>Orders sourced</dt><dd class="mono">${s.openOrders().filter((o) => o.hub === n.id).length}</dd></div></dl>
          <table class="mini"><tbody>${D.SKUS.map((k) => { const a = s.available(n.id, k.id), c = s.inv[n.id][k.id].cap, ss = s.stockState(n.id, k.id); return `<tr><th scope="row">${k.name}</th><td class="mono r">${num(a)} / ${num(c)}</td><td><span class="chip c-${ss}">${{ ok: 'OK', low: 'Low', crit: 'Critical' }[ss]}</span></td></tr>`; }).join('')}</tbody></table>
          <p class="hint">${st.cut ? 'Every road out of this depot is blocked. Trucks hold here; drones can still use air corridors unless wind blocks them.' : 'Routes from this depot are planned on the live hazard map.'}</p>`;
      } else if (sel.type === 'drop') {
        const n = s.nodes[sel.id]; const open = s.orders.filter((o) => o.drop === n.id && o.status < 4);
        const reach = s.hubs().filter((h) => s.path('road', h.id, n.id, false)).length;
        const air = s.hubs().filter((h) => s.path('air', h.id, n.id, false)).length;
        html = head(`${n.id} ${esc(n.name)}`, reach || air ? 'Reachable' : 'Cut off', reach || air ? 'c-safe' : 'c-crit') +
          `<dl class="kv"><div><dt>Position</dt><dd class="mono">${this.coord(n.x, n.y)}</dd></div><div><dt>Population served</dt><dd class="mono">${num(n.pop)}</dd></div>
          <div><dt>Primary needs</dt><dd>${esc(n.need)}</dd></div><div><dt>Safe access</dt><dd class="mono">${reach}/4 depots by road · ${air}/4 by air</dd></div></dl>` +
          (open.length ? `<ul class="ol">${open.map((o) => `<li><button type="button" class="lnk" data-act="order" data-id="${o.id}" data-k="d:${o.id}">${o.id}</button> <span class="chip pri-${o.pri}">${o.pri}</span> ${AS.STAGES[o.status]}</li>`).join('')}</ul>` : '<p class="hint">No open orders for this drop zone.</p>');
      } else if (sel.type === 'hazard') {
        const h = s.hazards.find((x) => x.id === sel.id);
        if (h) {
          const aff = s.orders.filter((o) => o.status >= 2 && o.status < 4 && o.route).map((o) => {
            const v = s.vehicle(o.vehicle), mode = v && v.kind === 'drone' ? 'air' : 'road';
            const crosses = o.route.primary.some((n, i, a) => i < a.length - 1 && s.edgeInfo(mode, n, a[i + 1]).by.includes(h));
            return crosses ? `<li><button type="button" class="lnk" data-act="order" data-id="${o.id}" data-k="d:${o.id}">${o.id}</button> ${o.route.ok ? (o.route.rerouted ? `rerouted, +${Math.max(1, o.route.extraMin)} min` : 'unaffected') : 'holding for safe path'}</li>` : '';
          }).join('');
          html = head(esc(h.name), ['', 'Advisory', 'Warning', 'Critical'][h.sev], ['', 'c-warn', 'c-orange', 'c-crit'][h.sev]) +
            `<p class="hint">${esc(h.desc)}</p><dl class="kv"><div><dt>Type</dt><dd>${esc(h.kind)}</dd></div><div><dt>Radius</dt><dd class="mono">${(h.r * KM).toFixed(1)} km</dd></div>
            <div><dt>Blocks</dt><dd>${h.blocks.length ? h.blocks.join(' + ') : 'Nothing (caution only)'}</dd></div><div><dt>Slows</dt><dd>${[...new Set([...h.slows, ...h.blocks])].join(' + ') || '—'}<small> within 1.35× radius</small></dd></div>
            <div><dt>Position</dt><dd class="mono">${this.coord(h.x, h.y)}</dd></div><div><dt>Age</dt><dd class="mono">${Math.max(0, Math.round(s.clock - h.bornAt))} min</dd></div></dl>
            <div class="why"><h4>Routes affected</h4>${aff ? `<ul class="ol">${aff}</ul>` : '<p>No active route had this zone on its original path.</p>'}</div>
            <p><button type="button" class="btn sm" data-act="clearhz" data-id="${h.id}">Mark hazard cleared</button></p>`;
        }
      }
      if (!html) { this.sel = null; html = '<div class="dh"><h3>Selection ended</h3></div><p class="hint">That object is no longer on the map.</p>'; }
      setHTML(el, html);
    }

    /* ---------- tables ---------- */
    renderOrders() {
      const s = this.sim; const pr = { P1: 1, P2: 2, P3: 3 };
      let list = s.orders.slice();
      if (this.ordFilter === 'active') list = list.filter((o) => o.status < 4);
      list.sort((a, b) => (a.status === 4) - (b.status === 4) || pr[a.pri] - pr[b.pri] || a.t0 - b.t0);
      const sel = this.sel;
      const rows = list.map((o) => {
        const eta = s.etaMin(o); const d = s.nodes[o.drop];
        const v = o.vehicle ? s.vehicle(o.vehicle) : null;
        const tags = [];
        if (o.route && o.status >= 2 && o.status < 4) { if (!o.route.ok) tags.push('<span class="tag crit">No safe path</span>'); else if (o.route.rerouted) tags.push(`<span class="tag warn">Rerouted +${Math.max(1, o.route.extraMin)} min</span>`); }
        if (o.short && Object.keys(o.short).length) tags.push('<span class="tag warn">Partial stock</span>');
        const etaTxt = o.status === 4 ? `<span class="mono dim">Done ${fc(o.delivered || s.clock)}</span>` : eta != null ? `<b class="mono">${Math.round(eta)} min</b><br><span class="mono dim">${fc(s.clock + eta)}</span>` : '<span class="dim">Pending</span>';
        const steps = AS.STAGES.map((n, i) => `<li class="${i < o.status ? 'done' : i === o.status ? 'cur' : ''}" title="${n}"></li>`).join('');
        const isSel = sel && sel.type === 'order' && sel.id === o.id;
        return `<tr class="${isSel ? 'sel' : ''} ${o.status === 4 ? 'fin' : ''}"><th scope="row"><button type="button" class="lnk id" data-act="order" data-id="${o.id}" data-k="o:${o.id}" aria-label="${o.id}, show on map">${o.id}</button><span class="sm dim mono">${fc(o.t0)}</span></th>
          <td><span class="chip pri-${o.pri}">${o.pri} ${{ P1: 'Critical', P2: 'Urgent', P3: 'Standard' }[o.pri]}</span></td>
          <td><span class="dn">${esc(d.name)}</span><span class="sm dim mono">${d.id}</span></td>
          <td><div class="its">${this.items(o)}</div>${tags.join('')}</td>
          <td>${v ? `<button type="button" class="lnk mono" data-act="veh" data-id="${v.id}" data-k="ov:${o.id}">${v.id}</button>` : '<span class="dim">Unassigned</span>'}${o.hub ? `<span class="sm dim mono">from ${o.hub}</span>` : ''}</td>
          <td class="r">${etaTxt}</td>
          <td><ol class="stepper" role="img" aria-label="Status ${AS.STAGES[o.status]}, step ${o.status + 1} of 5">${steps}</ol><span class="stl st-s${o.status}">${AS.STAGES[o.status]}</span></td></tr>`;
      });
      setHTML($('#ord-body'), rows.join('') || '<tr><td colspan="7" class="empty">No active orders. Use Simulate New Emergency Order.</td></tr>');
    }
    renderInventory() {
      const s = this.sim;
      const q = $('#inv-q').value.trim().toLowerCase(), cat = $('#inv-cat').value, hub = $('#inv-hub').value, low = $('#inv-low').checked;
      // network totals
      setHTML($('#inv-sums'), D.SKUS.map((k) => {
        let a = 0, c = 0; s.hubs().forEach((h) => { a += s.available(h.id, k.id); c += s.inv[h.id][k.id].cap; });
        const r = a / c, st = r < 0.15 ? 'crit' : r < 0.35 ? 'low' : 'ok';
        return `<div class="sum ${st}"><span>${k.name}</span><b class="mono">${num(a)}</b><span class="bar" aria-hidden="true"><i style="width:${Math.min(100, r * 100)}%"></i></span><small class="mono">${Math.round(r * 100)}% of ${num(c)} ${k.unit}</small></div>`;
      }).join(''));
      const rows = [];
      s.hubs().forEach((h) => D.SKUS.forEach((k) => {
        if (cat && k.id !== cat) return; if (hub && h.id !== hub) return;
        const st = s.stockState(h.id, k.id); if (low && st === 'ok') return;
        if (q && !`${k.name} ${h.id} ${h.name} ${k.unit}`.toLowerCase().includes(q)) return;
        const inv = s.inv[h.id][k.id], res = s.reserved(h.id, k.id), av = inv.stock - res;
        const rsv = s.orders.filter((o) => (o.status === 1 || o.status === 2) && o.hub === h.id && o.reserved && o.reserved[k.id]).map((o) => `<button type="button" class="lnk mono" data-act="order" data-id="${o.id}" data-k="r:${h.id}${k.id}${o.id}">${o.id}</button> <span class="mono dim">×${o.reserved[k.id]}</span>`);
        rows.push(`<tr><th scope="row">${k.name}<span class="sm dim">${k.unit}</span></th><td><button type="button" class="lnk" data-act="hub" data-id="${h.id}" data-k="ih:${h.id}${k.id}">${h.id}</button> <span class="sm dim">${esc(h.name)}</span></td>
          <td class="r mono">${num(inv.stock)}</td><td class="r mono">${res ? num(res) : '<span class="dim">0</span>'}</td>
          <td><span class="av"><b class="mono">${num(av)}</b><span class="bar ${st}" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, (av / inv.cap) * 100))}%"></i></span></span></td>
          <td><span class="chip c-${st}">${{ ok: 'OK', low: 'Low', crit: 'Critical' }[st]}</span></td>
          <td>${rsv.length ? rsv.join('<br>') : '<span class="dim">None held</span>'}</td></tr>`);
      }));
      setHTML($('#inv-body'), rows.join(''));
      $('#inv-empty').hidden = rows.length > 0;
    }
  }
  AS.UI = UI;
})(globalThis.AS = globalThis.AS || {});
