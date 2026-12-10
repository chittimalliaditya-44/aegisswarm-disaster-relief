/* AegisSwarm simulation core: agents, routing, inventory, orders, hazards. No DOM access. */
(function (AS) {
  'use strict';
  const D = AS.data;
  const KM = 0.06;                       // km per map px
  const SPEED = { road: 12, air: 22 };   // px per sim minute
  const STAGES = ['Pending', 'Agent Matched', 'Route Verified', 'In Transit', 'Delivered'];
  const rand = (a, b) => a + Math.random() * (b - a);
  const ri = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function segDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  const weightOf = (items) => Object.entries(items || {}).reduce((s, [k, q]) => s + q * D.SKUS.find((x) => x.id === k).kg, 0);
  const fmtClock = (m) => { m = Math.floor(m) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

  const AGENT_DEFS = [
    ['weather', 'Weather & Hazard Monitor', 'Weather', 'Analyzing', 'Scanning radar and gauge feeds'],
    ['inventory', 'Inventory & Supply Matcher', 'Inventory', 'Idle', 'Waiting for new orders'],
    ['route', 'Route & Safety Planner', 'Route', 'Idle', 'No routes pending'],
    ['fleet', 'Fleet & Dispatch Coordinator', 'Fleet', 'Idle', 'All vehicles standing by'],
    ['orch', 'Relief Order Orchestrator', 'Orchestrator', 'Analyzing', 'Triaging order queue']
  ];

  class Sim {
    constructor(id) { this.listeners = []; this.speed = 2; this.autoP1 = false; this.rev = {}; this.load(id); }
    on(fn) { this.listeners.push(fn); }
    emit(t, d) { this.listeners.forEach((f) => f(t, d)); }
    bump(...k) { k.forEach((x) => { this.rev[x] = (this.rev[x] || 0) + 1; }); }

    /* ---------- setup ---------- */
    load(id) {
      const S = D.SCENARIOS[id];
      this.scn = S; this.id = id; this.paused = false;
      this.clock = 6 * 60 + 42; this.minAcc = 0; this.orderSeq = 1041; this.hzSeq = 1; this.nextIntake = ri(26, 40);
      this.logs = []; this.handoffs = []; this.lowSeen = {}; this.lastNote = 0;
      this.nodes = {};
      Object.entries(D.NODES).forEach(([k, n]) => {
        const drop = S.drops[k];
        this.nodes[k] = { id: k, ...n, name: S.names[k] || (drop && drop.name) || 'Junction ' + k, pop: drop && drop.pop, need: drop && drop.need };
      });
      this.hazards = S.hazards.map((h) => ({ ...h, active: true, bornAt: this.clock, user: false }));
      this.buildGraph();
      this.inv = {};
      Object.keys(D.BASE_STOCK).forEach((h) => {
        this.inv[h] = {};
        D.SKUS.forEach((s) => {
          const cap = Math.round(D.BASE_STOCK[h][s.id] * S.stockMul[s.id]);
          this.inv[h][s.id] = { stock: Math.round(cap * rand(0.82, 0.98)), cap };
        });
      });
      this.tele = S.telemetry.map((t) => ({ ...t, value: t.base }));
      this.agents = {};
      AGENT_DEFS.forEach(([k, name, short, st, task]) => {
        this.agents[k] = { key: k, name, short, status: st, base: st, task, hold: 0, load: 30, conf: 94, tl: 30, tc: 94 };
      });
      const idx = {};
      this.vehicles = D.VEHICLES.map((v) => {
        const i = (idx[v.home] = (idx[v.home] || 0) + 1) - 1;
        const veh = { ...v, speed: v.kind === 'drone' ? SPEED.air : SPEED.road, cap: v.kind === 'drone' ? 60 : 3000, slot: i,
          state: 'idle', wp: [], from: v.home, orderId: null, dest: null, route: null, pendingHold: false, holdState: null };
        veh.pos = this.idlePos(veh);
        return veh;
      });
      this.orders = [];
      this.seed();
      this.logs = []; this.handoffs = [];
      this.log('orch', 'weather', `${S.name} scenario loaded. Requesting hazard picture and severity baseline.`);
      this.log('weather', 'route', `${this.hazards.length} active hazard zones published to the shared map. ${this.hazards.filter((h) => h.blocks.length).length} block at least one travel mode.`);
      this.log('route', 'fleet', `Safe-path graph built: ${this.edgeCount('road')} road links, ${this.edgeCount('air')} air corridors across ${Object.keys(this.nodes).length} nodes.`);
      this.log('fleet', 'orch', `${this.vehicles.length} vehicles online (${this.vehicles.filter((v) => v.state === 'idle').length} idle, ${this.vehicles.filter((v) => v.state !== 'idle').length} tasked).`);
      this.bump('routes', 'hazards', 'orders', 'agents', 'log', 'inv', 'all');
    }
    idlePos(v) {
      const h = this.nodes[v.home];
      return { x: h.x + (v.slot - 0.5) * 24, y: h.y + 30 };
    }
    buildGraph() {
      this.adj = { road: {}, air: {} };
      this.edges = { road: {}, air: {} };
      const ids = Object.keys(this.nodes);
      ids.forEach((i) => { this.adj.road[i] = []; this.adj.air[i] = []; });
      const add = (mode, a, b) => {
        const len = dist(this.nodes[a], this.nodes[b]);
        this.adj[mode][a].push({ to: b, len }); this.adj[mode][b].push({ to: a, len });
        this.edges[mode][a + '|' + b] = this.edges[mode][b + '|' + a] = { a, b, len };
      };
      D.ROADS.forEach(([a, b]) => add('road', a, b));
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        if (dist(this.nodes[ids[i]], this.nodes[ids[j]]) <= 340) add('air', ids[i], ids[j]);
      }
    }
    edgeCount(mode) { return Object.keys(this.edges[mode]).length / 2; }

    seed() {
      D.SEED_ITEMS.forEach(([drop, pri, items, stage, prog]) => {
        const o = this.createOrder({ drop, pri, items: { ...items }, silent: true });
        o.t0 = this.clock - ri(8, 40);
        if (stage === 'delivered') {
          o.status = 4; o.hub = 'H2'; o.vehicle = 'TRK-21'; o.delivered = this.clock - ri(5, 20);
          Object.entries(o.items).forEach(([s, q]) => { this.inv.H2[s].stock = Math.max(0, this.inv.H2[s].stock - q); });
          return;
        }
        if (stage === 'pending') return;
        this.matchOrder(o, true); if (stage === 'matched') return;
        this.verifyOrder(o, true); if (stage === 'verified' || o.status !== 2) return;
        this.dispatch(o, true);
        const v = this.vehicle(o.vehicle);
        if (v && o.route) this.moveBy(v, o.route.len * (prog || 0.3), true);
      });
    }

    /* ---------- lookups ---------- */
    vehicle(id) { return this.vehicles.find((v) => v.id === id); }
    order(id) { return this.orders.find((o) => o.id === id); }
    hub(id) { return this.nodes[id]; }
    hubs() { return Object.values(this.nodes).filter((n) => n.type === 'hub'); }
    drops() { return Object.values(this.nodes).filter((n) => n.type === 'drop'); }
    activeHazards() { return this.hazards.filter((h) => h.active); }
    openOrders() { return this.orders.filter((o) => o.status < 4); }
    reserved(hub, sku) {
      return this.orders.reduce((s, o) => s + ((o.status === 1 || o.status === 2) && o.hub === hub && o.reserved ? (o.reserved[sku] || 0) : 0), 0);
    }
    available(hub, sku) { return this.inv[hub][sku].stock - this.reserved(hub, sku); }
    stockState(hub, sku) {
      const r = this.available(hub, sku) / this.inv[hub][sku].cap;
      return r < 0.15 ? 'crit' : r < 0.35 ? 'low' : 'ok';
    }
    severity() {
      const extra = this.hazards.filter((h) => h.active && h.user).reduce((s, h) => s + h.sev * 4, 0);
      return Math.max(0, Math.min(100, Math.round(this.scn.baseSeverity + extra - this.hazards.filter((h) => !h.active).length * 0)));
    }
    sevLabel(n) { return n < 30 ? ['Low', 'safe'] : n < 55 ? ['Moderate', 'warn'] : n < 78 ? ['Severe', 'orange'] : ['Extreme', 'crit']; }
    nodeLabel(id) { const n = this.nodes[id]; return n.type === 'jn' ? id : `${id} ${n.name}`; }

    /* ---------- agents + log ---------- */
    setAgent(k, status, task, hold = 4) { const a = this.agents[k]; a.status = status; a.task = task; a.hold = hold; this.bump('agents'); }
    log(from, to, msg, kind = 'info') {
      this.logs.unshift({ id: (this._lid = (this._lid || 0) + 1), t: this.clock, from, to, msg, kind });
      if (this.logs.length > 90) this.logs.pop();
      this.handoffs.push({ from, to, kind });
      this.bump('log');
    }
    drainHandoffs() { const h = this.handoffs; this.handoffs = []; return h; }

    /* ---------- routing ---------- */
    edgeInfo(mode, a, b) {
      const e = this.edges[mode][a + '|' + b];
      const A = this.nodes[a], B = this.nodes[b];
      const len = e ? e.len : dist(A, B);
      let blocked = false, slow = 0; const by = [];
      for (const h of this.hazards) {
        if (!h.active) continue;
        const d = segDist(h, A, B);
        if (h.blocks.includes(mode) && d < h.r) { blocked = true; by.push(h); }
        else if ((h.slows.includes(mode) || h.blocks.includes(mode)) && d < h.r * 1.35) slow = Math.min(2, slow + 1);
      }
      return { len, blocked, mult: 1 + slow * 0.35, by };
    }
    path(mode, from, to, ignore) {
      const dd = {}, prev = {}, done = {};
      Object.keys(this.nodes).forEach((k) => { dd[k] = Infinity; });
      dd[from] = 0;
      for (;;) {
        let u = null;
        for (const k in dd) if (!done[k] && dd[k] < Infinity && (u === null || dd[k] < dd[u])) u = k;
        if (u === null || u === to) break;
        done[u] = true;
        for (const nb of this.adj[mode][u]) {
          let c = nb.len;
          if (!ignore) { const inf = this.edgeInfo(mode, u, nb.to); if (inf.blocked) continue; c = nb.len * inf.mult; }
          if (dd[u] + c < dd[nb.to]) { dd[nb.to] = dd[u] + c; prev[nb.to] = u; }
        }
      }
      if (dd[to] === Infinity) return null;
      const nodes = [to]; while (nodes[0] !== from) nodes.unshift(prev[nodes[0]]);
      let len = 0; for (let i = 0; i < nodes.length - 1; i++) len += this.edgeInfo(mode, nodes[i], nodes[i + 1]).len;
      return { nodes, len, cost: dd[to] };
    }
    blockersOf(mode, nodes) {
      const set = new Set();
      for (let i = 0; i < nodes.length - 1; i++) this.edgeInfo(mode, nodes[i], nodes[i + 1]).by.forEach((h) => set.add(h));
      return [...set];
    }
    chain(nodes) { return nodes.join(' › '); }
    planRoute(mode, from, to) {
      const prim = this.path(mode, from, to, true);
      const safe = this.path(mode, from, to, false);
      const sp = SPEED[mode];
      const base = { mode, from, to, primary: prim ? prim.nodes : [] };
      if (!prim) return { ...base, ok: false, nodes: [], len: 0, cost: 0, blockers: [], reason: 'No connection exists between these points.' };
      const blockers = this.blockersOf(mode, prim.nodes);
      const names = blockers.map((h) => h.name).join(', ');
      if (!safe) {
        return { ...base, ok: false, nodes: prim.nodes, len: prim.len, cost: prim.cost, blockers, rerouted: false,
          reason: `No safe ${mode} path from ${from} to ${to}. The primary path (${this.chain(prim.nodes)}) is cut by ${names || 'active hazards'}, and no alternative stays clear. Vehicle holds position and the planner retries on every hazard update.` };
      }
      const rerouted = prim.nodes.join() !== safe.nodes.join();
      const extraMin = Math.round((safe.cost - prim.cost) / sp);
      let reason;
      if (rerouted) {
        reason = `Primary path ${this.chain(prim.nodes)} crosses ${names || 'a caution zone'}${blockers.length ? ` (blocks ${mode} traffic)` : ''}. Planner chose ${this.chain(safe.nodes)}: ${((safe.len - prim.len) * KM).toFixed(1)} km longer, about +${Math.max(0, extraMin)} min, clear of all ${this.activeHazards().length} active hazards.`;
      } else {
        let near = null;
        for (let i = 0; i < safe.nodes.length - 1; i++) {
          for (const h of this.activeHazards()) {
            const c = segDist(h, this.nodes[safe.nodes[i]], this.nodes[safe.nodes[i + 1]]) - h.r;
            if (!near || c < near.c) near = { h, c };
          }
        }
        const slowed = Math.round((safe.cost - safe.len) / sp);
        reason = `Primary path ${this.chain(safe.nodes)} is the shortest route and is clear of all active hazards.` +
          (near ? ` Nearest hazard is ${near.h.name}, ${Math.max(0, near.c * KM).toFixed(1)} km off the line.` : '') +
          (slowed > 0 ? ` Passes through a caution ring, adding about ${slowed} min.` : '');
      }
      return { ...base, ok: true, nodes: safe.nodes, len: safe.len, cost: safe.cost, blockers, rerouted, extraMin, reason };
    }

    /* ---------- orders ---------- */
    createOrder({ drop, pri, items, silent }) {
      let w = weightOf(items);
      if (w > 2800) { const f = 2800 / w; Object.keys(items).forEach((k) => { items[k] = Math.max(1, Math.floor(items[k] * f)); }); }
      const o = { id: 'ORD-' + this.orderSeq++, drop, pri, items, status: 0, timer: ri(2, 3), hub: null, reserved: null, short: null,
        vehicle: null, route: null, t0: this.clock, waitLogged: false };
      this.orders.push(o);
      if (!silent) {
        const desc = Object.entries(items).map(([k, q]) => `${q} ${D.SKUS.find((s) => s.id === k).name.toLowerCase()}`).join(', ');
        this.log('orch', 'inventory', `${o.id} intake (${pri}) for ${this.nodes[drop].name}: ${desc}. Requesting stock match.`);
        this.setAgent('orch', 'Analyzing', `Triaging ${o.id} (${pri})`, 4);
        this.setAgent('inventory', 'Analyzing', `Matching stock for ${o.id}`, 4);
      }
      this.bump('orders');
      return o;
    }
    randomOrder() {
      const drops = this.drops();
      const dr = pick(drops.concat(drops.filter((d) => d.pop > 3000)));
      const r = Math.random();
      const pri = r < 0.28 ? 'P1' : r < 0.7 ? 'P2' : 'P3';
      let items = {};
      if (pri === 'P1' && Math.random() < 0.45) items.med = ri(6, 10);
      else {
        const pool = Object.entries(this.scn.demand).flatMap(([k, w]) => Array(w).fill(k));
        const n = ri(1, 3);
        for (let i = 0; i < n; i++) { const k = pick(pool); const [lo, hi] = D.QTY[k]; items[k] = ri(lo, hi); }
      }
      return this.createOrder({ drop: dr.id, pri, items });
    }
    matchOrder(o, silent) {
      let best = null;
      for (const h of this.hubs()) {
        let cover = 1, anyAvail = 0;
        for (const [k, q] of Object.entries(o.items)) {
          const a = Math.max(0, this.available(h.id, k));
          anyAvail += a; cover = Math.min(cover, a / q);
        }
        const hasVeh = this.vehicles.some((v) => v.state === 'idle' && v.home === h.id);
        const score = cover * 600 + (cover >= 1 ? 400 : 0) + (hasVeh ? 250 : 0) - dist(h, this.nodes[o.drop]) * 0.3;
        if (anyAvail > 0 && (!best || score > best.score)) best = { h, cover, score };
      }
      if (!best) {
        o.timer = 4;
        if (!silent) { this.log('inventory', 'orch', `${o.id}: no depot holds the requested supplies. Escalating for regional resupply.`, 'crit'); this.setAgent('inventory', 'Alert', `Stock-out for ${o.id}`, 5); }
        return false;
      }
      o.hub = best.h.id; o.reserved = {}; o.short = {};
      for (const [k, q] of Object.entries(o.items)) {
        const a = Math.max(0, this.available(o.hub, k)); // reservation derived from status, so compute before changing it
        const take = Math.min(q, a);
        o.reserved[k] = take; if (take < q) o.short[k] = q - take;
      }
      o.status = 1; o.timer = ri(3, 4);
      this.bump('orders', 'inv');
      if (!silent) {
        const shortTxt = Object.keys(o.short).length ? ` Short: ${Object.entries(o.short).map(([k, q]) => `${q} ${k}`).join(', ')} (backorder).` : '';
        this.log('inventory', 'route', `${o.id} matched to ${best.h.id} ${best.h.name} (${Math.round(best.cover * 100)}% cover). Reserved ${Math.round(weightOf(o.reserved))} kg.${shortTxt}`, shortTxt ? 'warn' : 'info');
        this.setAgent('inventory', 'Analyzing', `Reserved stock at ${best.h.id}`, 3);
        this.setAgent('route', 'Routing', `Candidate paths for ${o.id}`, 4);
      }
      return true;
    }
    verifyOrder(o, silent) {
      const w = weightOf(o.reserved);
      const cands = this.vehicles.filter((v) => v.state === 'idle' && v.home === o.hub && v.cap >= w);
      if (!cands.length) {
        o.timer = 2;
        if (!o.waitLogged && !silent) { o.waitLogged = true; this.log('fleet', 'orch', `No idle vehicle at ${o.hub} can carry ${o.id} (${Math.round(w)} kg). Order waits for a returning vehicle.`, 'warn'); this.setAgent('fleet', 'Analyzing', `Waiting on vehicle for ${o.id}`, 4); }
        return false;
      }
      let best = null;
      for (const v of cands) {
        const r = this.planRoute(v.kind === 'drone' ? 'air' : 'road', o.hub, o.drop);
        if (!r.ok) continue;
        const eta = r.cost / v.speed + (v.kind === 'drone' && o.pri !== 'P1' ? 25 : 0);
        if (!best || eta < best.eta) best = { v, r, eta };
      }
      if (!best) {
        o.timer = 3;
        if (!silent) {
          const fr = this.planRoute('road', o.hub, o.drop);
          this.log('route', 'orch', `${o.id}: no safe path from ${o.hub} to ${o.drop}. ${fr.reason}`, 'crit');
          this.setAgent('route', 'Alert', `No safe path for ${o.id}`, 5);
        }
        return false;
      }
      const { v, r } = best;
      v.state = 'assigned'; v.orderId = o.id; o.vehicle = v.id; o.route = r; o.status = 2; o.timer = 2;
      this.bump('orders', 'routes', 'veh');
      if (!silent) {
        this.log('route', 'fleet', `${o.id} route verified: ${this.chain(r.nodes)} (${(r.len * KM).toFixed(1)} km, ${Math.round(r.cost / v.speed)} min). ${r.rerouted ? 'Detour applied.' : 'Primary path clear.'}`, r.rerouted ? 'warn' : 'info');
        this.log('fleet', 'orch', `${v.id} assigned to ${o.id}. ${o.pri === 'P1' && this.autoP1 ? 'P1 auto-dispatch queued.' : 'Held for batch dispatch.'}`);
        this.setAgent('route', 'Routing', `Verified ${o.id}`, 3);
        this.setAgent('fleet', 'Analyzing', `Loading ${v.id}`, 4);
      }
      return true;
    }
    dispatch(o, silent) {
      const v = this.vehicle(o.vehicle);
      if (!v || !o.route || !o.route.ok) return false;
      o.status = 3; o.depart = this.clock;
      Object.entries(o.reserved).forEach(([k, q]) => { this.inv[o.hub][k].stock = Math.max(0, this.inv[o.hub][k].stock - q); });
      v.state = 'enroute'; v.from = o.route.nodes[0]; v.wp = o.route.nodes.slice(1); v.dest = o.drop; v.route = o.route; v.pendingHold = false;
      this.bump('orders', 'routes', 'veh', 'inv');
      if (!silent) {
        this.log('fleet', 'orch', `${v.id} departing ${o.hub} with ${o.id} (${Math.round(weightOf(o.reserved))} kg). ETA ${fmtClock(this.clock + this.etaMin(o))}.`);
        this.setAgent('fleet', 'Dispatching', `${v.id} en route with ${o.id}`, 5);
        this.setAgent('orch', 'Analyzing', `Tracking ${o.id}`, 4);
      }
      return true;
    }
    dispatchBatch() {
      const ready = this.orders.filter((o) => o.status === 2 && o.route && o.route.ok);
      if (!ready.length) {
        this.log('fleet', 'orch', 'Batch dispatch requested but no verified orders are ready.', 'warn');
        this.emit('toast', 'No verified orders are ready to dispatch.');
        return 0;
      }
      this.log('orch', 'fleet', `Batch dispatch authorised for ${ready.length} verified order${ready.length > 1 ? 's' : ''}: ${ready.map((o) => o.id).join(', ')}.`);
      ready.forEach((o) => this.dispatch(o));
      this.emit('toast', `Dispatched ${ready.length} relief order${ready.length > 1 ? 's' : ''}.`);
      return ready.length;
    }

    /* ---------- movement ---------- */
    slowFactor(v) {
      const mode = v.kind === 'drone' ? 'air' : 'road';
      for (const h of this.hazards) if (h.active && (h.slows.includes(mode) || h.blocks.includes(mode)) && dist(v.pos, h) < h.r * 1.35) return 0.7;
      return 1;
    }
    moveBy(v, px, noEvents) {
      while (px > 0 && v.wp.length) {
        const tgt = this.nodes[v.wp[0]]; const d = dist(v.pos, tgt);
        if (d <= px) { v.pos = { x: tgt.x, y: tgt.y }; px -= d; v.from = v.wp.shift(); }
        else { v.pos = { x: v.pos.x + ((tgt.x - v.pos.x) / d) * px, y: v.pos.y + ((tgt.y - v.pos.y) / d) * px }; px = 0; }
      }
      if (!v.wp.length && (v.state === 'enroute' || v.state === 'returning') && !noEvents) this.arrive(v);
    }
    arrive(v) {
      if (v.pendingHold) { v.holdState = v.state; v.state = 'hold'; v.pendingHold = false; this.bump('veh', 'routes'); return; }
      if (v.state === 'enroute') {
        const o = this.order(v.orderId);
        if (o) {
          o.status = 4; o.delivered = this.clock;
          this.log('fleet', 'orch', `${o.id} delivered to ${this.nodes[o.drop].name} by ${v.id} at ${fmtClock(this.clock)}.${Object.keys(o.short || {}).length ? ' Partial: backorder open.' : ''}`);
          this.setAgent('fleet', 'Dispatching', `${v.id} returning to ${v.home}`, 4);
          this.setAgent('orch', 'Analyzing', `Closed ${o.id}`, 4);
          this.emit('toast', `${o.id} delivered to ${this.nodes[o.drop].name}.`);
        }
        v.orderId = null; this.sendHome(v);
        this.bump('orders', 'routes', 'veh');
      } else if (v.state === 'returning') {
        v.state = 'idle'; v.dest = null; v.route = null; v.pos = this.idlePos(v); v.from = v.home;
        this.bump('veh', 'routes');
      }
    }
    sendHome(v) {
      const mode = v.kind === 'drone' ? 'air' : 'road';
      const r = this.planRoute(mode, v.from, v.home);
      v.dest = v.home; v.route = r;
      if (r.nodes.length < 2 && v.from === v.home) { v.state = 'returning'; v.wp = [v.home]; return; }
      if (r.ok) { v.state = 'returning'; v.wp = r.nodes.slice(1); }
      else { v.state = 'hold'; v.holdState = 'returning'; v.wp = []; }
    }
    etaMin(o) {
      if (o.status === 4) return 0;
      if (o.status === 3) { const v = this.vehicle(o.vehicle); return v ? this.remaining(v) / v.speed : null; }
      if (o.status === 2 && o.route && o.route.ok) { const v = this.vehicle(o.vehicle); return o.route.cost / v.speed + (this.autoP1 && o.pri === 'P1' ? 2 : 0); }
      return null;
    }
    remaining(v) {
      if (!v.wp.length) return 0;
      const mode = v.kind === 'drone' ? 'air' : 'road';
      let c = dist(v.pos, this.nodes[v.wp[0]]) * this.edgeInfo(mode, v.from, v.wp[0]).mult;
      for (let i = 0; i < v.wp.length - 1; i++) { const e = this.edgeInfo(mode, v.wp[i], v.wp[i + 1]); c += e.len * e.mult; }
      return c;
    }

    /* ---------- hazards + rerouting ---------- */
    routeEdges(mode) {
      const out = [];
      this.vehicles.forEach((v) => {
        if ((v.kind === 'drone' ? 'air' : 'road') !== mode || !['enroute', 'assigned'].includes(v.state)) return;
        const o = this.order(v.orderId); if (!o || !o.route) return;
        const n = o.route.nodes; for (let i = 0; i < n.length - 1; i++) out.push([n[i], n[i + 1]]);
      });
      return out;
    }
    triggerHazard(kind, targetOrderId) {
      const edges = this.routeEdges('road');
      const target = targetOrderId && this.order(targetOrderId);
      const targetEdges = target && target.route && target.route.nodes.slice(0, -1).map((a, i) => [a, target.route.nodes[i + 1]]);
      const pool = targetEdges && targetEdges.length ? targetEdges : edges.length ? edges : D.ROADS;
      const [a, b] = pick(pool);
      const A = this.nodes[a], B = this.nodes[b]; const t = rand(0.35, 0.65);
      let x = A.x + (B.x - A.x) * t + rand(-12, 12), y = A.y + (B.y - A.y) * t + rand(-12, 12);
      let h;
      const seq = this.hzSeq++; const tag = String.fromCharCode(64 + seq);
      if (kind === 'roadblock') {
        const cause = pick(['Debris slide', 'Washed-out culvert', 'Police cordon', 'Collapsed bridge deck']);
        h = { id: 'RB-' + seq, name: `Roadblock ${tag}: ${cause}`, kind: 'Roadblock', x, y, r: 30, sev: 2, blocks: ['road'], slows: [], desc: `${cause} reported by field crew. Road closed to vehicles.` };
      } else {
        const tpl = pick(this.scn.templates);
        h = { id: 'WX-' + seq, name: `${tpl.name} ${tag}`, kind: tpl.kind, x, y, r: ri(tpl.r[0], tpl.r[1]), sev: tpl.sev, blocks: [...tpl.blocks], slows: [...tpl.slows], desc: tpl.desc };
      }
      Object.assign(h, { active: true, user: true, bornAt: this.clock });
      this.hazards.push(h);
      const hits = this.orders.filter((o) => o.status >= 2 && o.status < 4 && o.route).length;
      this.log('weather', 'route', `ALERT: ${h.name} at ${this.gridRef(h.x, h.y)}, radius ${(h.r * KM).toFixed(1)} km. Blocks ${h.blocks.join(' + ') || 'nothing (caution only)'}. Severity index now ${this.severity()}.`, 'crit');
      this.setAgent('weather', 'Alert', `${h.name} detected`, 7);
      this.bump('hazards', 'routes', 'agents');
      this.emit('toast', `${h.name} registered. Planner is recalculating routes.`);
      this.replanAll(h, `${h.name} appeared`, hits);
      return h;
    }
    clearHazard(id) {
      const i = this.hazards.findIndex((h) => h.id === id); if (i < 0) return;
      const h = this.hazards[i]; this.hazards.splice(i, 1);
      this.log('weather', 'route', `${h.name} cleared. Re-evaluating routes for faster safe paths.`);
      this.setAgent('weather', 'Analyzing', `${h.name} cleared`, 4);
      this.bump('hazards');
      this.replanAll(null, `${h.name} cleared`, 0);
      this.emit('toast', `${h.name} cleared.`);
    }
    clearTriggered() {
      const ids = this.hazards.filter((h) => h.user).map((h) => h.id);
      if (!ids.length) { this.emit('toast', 'No triggered hazards to clear.'); return; }
      ids.forEach((id) => { const i = this.hazards.findIndex((h) => h.id === id); this.hazards.splice(i, 1); });
      this.log('weather', 'route', `${ids.length} triggered hazard${ids.length > 1 ? 's' : ''} cleared. Planner restoring shortest safe paths.`);
      this.bump('hazards');
      this.replanAll(null, 'hazards cleared', 0);
      this.emit('toast', 'Triggered hazards cleared.');
    }
    gridRef(x, y) { return 'ABCDEFGHIJ'[Math.min(9, Math.floor(x / 100))] + (Math.floor(y / 100) + 1); }
    replanAll(hz, why, hits) {
      this.setAgent('route', 'Routing', `Recalculating: ${why}`, 6);
      let changed = 0, held = 0; const notes = [];
      this.orders.filter((o) => o.status === 2 && o.vehicle).forEach((o) => {
        const v = this.vehicle(o.vehicle); const mode = v.kind === 'drone' ? 'air' : 'road';
        const before = o.route && o.route.nodes.join();
        const r = this.planRoute(mode, o.hub, o.drop); o.route = r;
        if (!r.ok) { held++; notes.push(`${o.id} has no safe path yet`); }
        else if (r.nodes.join() !== before) { changed++; notes.push(`${o.id} re-verified via ${this.chain(r.nodes)}`); }
      });
      this.vehicles.forEach((v) => {
        if (!['enroute', 'returning', 'hold'].includes(v.state)) return;
        const res = this.replanVehicle(v);
        if (res.changed) { changed++; notes.push(res.note); }
        if (res.held) { held++; notes.push(res.note); }
      });
      this.bump('routes', 'orders', 'veh');
      if (hz && (changed || held)) {
        notes.slice(0, 3).forEach((n) => this.log('route', 'fleet', n, held ? 'warn' : 'info'));
        this.log('fleet', 'orch', `Fleet updated: ${changed} reroute${changed === 1 ? '' : 's'}${held ? `, ${held} holding for a safe path` : ''}. ETAs recalculated.`, held ? 'warn' : 'info');
        this.setAgent('fleet', 'Dispatching', `Applying ${changed} new route${changed === 1 ? '' : 's'}`, 6);
        if (held) this.setAgent('route', 'Alert', `${held} vehicle${held > 1 ? 's' : ''} without safe path`, 6);
      } else if (hz) {
        this.log('route', 'fleet', `${hz.name} does not intersect any active route. No changes needed (${hits} routes checked).`);
      } else if (changed) {
        notes.slice(0, 2).forEach((n) => this.log('route', 'fleet', n));
        this.log('fleet', 'orch', `Fleet updated after clearance: ${changed} route${changed === 1 ? '' : 's'} improved.`);
      }
    }
    replanVehicle(v) {
      const mode = v.kind === 'drone' ? 'air' : 'road';
      const dest = v.dest || v.home; const o = this.order(v.orderId);
      const oldEta = o ? this.etaMin(o) : null;
      let anchor, turn = false, next = null, prev = v.from;
      if (v.state === 'hold' || !v.wp.length) anchor = v.from;
      else {
        next = v.wp[0];
        if (prev !== next && this.edgeInfo(mode, prev, next).blocked) { anchor = prev; turn = true; } else anchor = next;
      }
      const oldSig = v.state === 'hold' ? '' : [next, ...v.wp.slice(1)].join();
      const r = this.planRoute(mode, anchor, dest);
      const label = o ? o.id : `${v.id} return leg`;
      if (!r.ok) {
        if (v.state !== 'hold') { v.wp = turn ? [prev] : next ? [next] : []; v.pendingHold = true; if (!v.wp.length) { v.holdState = v.state; v.state = 'hold'; v.pendingHold = false; } }
        if (o) o.route = r; v.route = r;
        return { held: true, note: `${v.id} (${label}): no safe ${mode} path from ${anchor} to ${dest}. ${r.blockers.length ? 'Blocked by ' + r.blockers.map((h) => h.name).join(', ') + '. ' : ''}Holding${turn ? ' after turning back to ' + prev : ''}.` };
      }
      const wasHold = v.state === 'hold';
      if (wasHold) v.state = v.holdState || (o ? 'enroute' : 'returning');
      v.pendingHold = false;
      v.wp = turn ? [prev, ...r.nodes.slice(1)] : r.nodes.slice();
      if (v.wp.length === 1 && v.wp[0] === v.from && dist(v.pos, this.nodes[v.from]) < 1) v.wp = [];
      if (o) o.route = r; v.route = r;
      const sig = v.wp.join();
      if (!wasHold && sig === oldSig) return { changed: false };
      let extra = '';
      if (o && oldEta != null) { const ne = this.etaMin(o); extra = ` ETA ${fmtClock(this.clock + oldEta)} → ${fmtClock(this.clock + ne)}.`; }
      return { changed: true, note: `${v.id} (${label}) ${turn ? 'turns back to ' + prev + ' and ' : ''}${wasHold ? 'resumes' : 'reroutes'} via ${this.chain(r.nodes)}.${extra}` };
    }

    /* ---------- clock ---------- */
    step(dt) {
      if (this.paused) return;
      this.clock += dt;
      this.vehicles.forEach((v) => {
        if ((v.state === 'enroute' || v.state === 'returning') && v.wp.length) this.moveBy(v, v.speed * this.slowFactor(v) * dt);
        else if ((v.state === 'enroute' || v.state === 'returning') && !v.wp.length) this.arrive(v);
      });
      this.minAcc += dt;
      while (this.minAcc >= 1) { this.minAcc -= 1; this.minute(); }
    }
    minute() {
      // agent holds
      Object.values(this.agents).forEach((a) => { if (a.hold > 0 && --a.hold === 0) { a.status = a.base; a.task = this.idleTask(a.key); this.bump('agents'); } });
      // telemetry
      const sev = this.severity() / 100;
      this.tele.forEach((t) => { t.value += (t.base * (1 + sev * 0.04) - t.value) * 0.15 + rand(-t.v, t.v); });
      // orders pipeline
      this.orders.forEach((o) => {
        if (o.status === 0 && --o.timer <= 0) this.matchOrder(o);
        else if (o.status === 1 && --o.timer <= 0) this.verifyOrder(o);
        else if (o.status === 2 && this.autoP1 && o.pri === 'P1' && o.route && o.route.ok && --o.timer <= 0) this.dispatch(o);
      });
      // vehicles on hold retry
      this.vehicles.filter((v) => v.state === 'hold').forEach((v) => {
        if (Math.floor(this.clock) % 3) return;
        const res = this.replanVehicle(v);
        if (res.changed) { this.log('route', 'fleet', res.note); this.bump('routes', 'veh', 'orders'); }
      });
      // order routes in verified state that had no path
      this.orders.filter((o) => o.status === 2 && o.route && !o.route.ok && Math.floor(this.clock) % 3 === 0).forEach((o) => {
        const v = this.vehicle(o.vehicle); const r = this.planRoute(v.kind === 'drone' ? 'air' : 'road', o.hub, o.drop);
        if (r.ok) { o.route = r; this.bump('routes', 'orders'); this.log('route', 'fleet', `${o.id} route verified after clearance: ${this.chain(r.nodes)}.`); }
      });
      // intake
      if (--this.nextIntake <= 0) {
        this.nextIntake = ri(30, 50);
        if (this.openOrders().length < 9) this.randomOrder();
      }
      // flavour from weather agent
      if (this.clock - this.lastNote > 28) { this.lastNote = this.clock; this.log('weather', 'orch', pick(this.scn.notes)); this.setAgent('weather', 'Analyzing', 'Updating hazard picture', 3); }
      // stock thresholds
      Object.keys(this.inv).forEach((h) => D.SKUS.forEach((s) => {
        const k = h + s.id; const st = this.stockState(h, s.id);
        if (st !== 'ok' && this.lowSeen[k] !== st && (!this.lowSeen[k] || this.lowSeen[k] === 'ok' || st === 'crit')) {
          this.log('inventory', 'orch', `${s.name} at ${h} is ${st === 'crit' ? 'critical' : 'low'} (${this.available(h, s.id)} ${s.unit} available). Resupply request raised.`, st === 'crit' ? 'crit' : 'warn');
        }
        this.lowSeen[k] = st;
      }));
      this.metrics();
      this.bump('orders', 'veh', 'inv', 'agents', 'tele');
    }
    idleTask(k) {
      return { weather: 'Scanning radar and gauge feeds', inventory: 'Watching depot stock levels', route: 'Monitoring active corridors', fleet: 'Fleet telemetry nominal', orch: 'Triaging order queue' }[k];
    }
    metrics() {
      const A = this.agents; const open = this.openOrders();
      const c = (s) => open.filter((o) => o.status === s).length;
      const busy = this.vehicles.filter((v) => v.state !== 'idle').length;
      const hz = this.activeHazards().filter((h) => h.blocks.length).length;
      const holds = this.vehicles.filter((v) => v.state === 'hold').length;
      const low = Object.keys(this.inv).reduce((n, h) => n + D.SKUS.filter((s) => this.stockState(h, s.id) !== 'ok').length, 0);
      A.weather.tl = 28 + this.severity() * 0.5; A.weather.tc = 97 - this.severity() * 0.12;
      A.inventory.tl = 14 + c(0) * 10 + c(1) * 5; A.inventory.tc = 98 - low * 2.2;
      A.route.tl = 12 + (c(1) + c(2) + c(3)) * 7 + hz * 4; A.route.tc = 96 - hz * 3 - holds * 9;
      A.fleet.tl = 10 + busy * 10; A.fleet.tc = 96 - holds * 8;
      A.orch.tl = 16 + open.length * 5; A.orch.tc = (A.weather.tc + A.inventory.tc + A.route.tc + A.fleet.tc) / 4;
      Object.values(A).forEach((a) => {
        const lift = a.hold > 0 && a.status !== a.base ? 14 : 0;
        a.load = Math.max(4, Math.min(99, a.load + (a.tl + lift - a.load) * 0.4 + rand(-2, 2)));
        a.conf = Math.max(40, Math.min(99, a.conf + (a.tc - a.conf) * 0.4 + rand(-0.6, 0.6)));
      });
    }
    /* snapshot helpers for the UI */
    hubStatus(id) {
      const lowSkus = D.SKUS.filter((s) => this.stockState(id, s.id) !== 'ok');
      const adj = this.adj.road[id]; const open = adj.filter((n) => !this.edgeInfo('road', id, n.to).blocked).length;
      return { lowSkus, cut: open === 0, roads: adj.length, open, vehicles: this.vehicles.filter((v) => v.home === id) };
    }
  }

  AS.Sim = Sim; AS.fmtClock = fmtClock; AS.KM = KM; AS.STAGES = STAGES; AS.weightOf = weightOf; AS.dist = dist;
})(globalThis.AS = globalThis.AS || {});
