/* Real OpenStreetMap basemap with simulated AegisSwarm layers. */
(function (AS) {
  'use strict';
  const KM_PER_GRID = AS.KM || 0.06;
  const COLORS = { safe: '#35d49a', warn: '#f0b84d', crit: '#f36b70', route: '#a7b4c4' };

  class MapView {
    constructor(container, sim, onSelect) {
      this.container = container;
      this.sim = sim;
      this.onSelect = onSelect;
      this.sel = null;
      this.vEls = {};
      this.nEls = {};
      this.hEls = {};
      this.prevPos = {};
      this.unavailable = !window.L;

      if (this.unavailable) {
        container.textContent = 'The street map is unavailable. Reconnect to the internet and reload to view OpenStreetMap.';
        container.setAttribute('aria-label', 'Map unavailable. Connect to the internet to load the OpenStreetMap basemap.');
        return;
      }

      this.map = L.map(container, {
        zoomControl: false,
        scrollWheelZoom: false,
        preferCanvas: true,
        minZoom: 9,
        maxZoom: 18,
        zoomSnap: 0.5,
        attributionControl: true
      });
      this.tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        minZoom: 9,
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
      }).addTo(this.map);
      this.failedTiles = new Set();
      this.tiles.on('tileerror', (event) => {
        this.failedTiles.add(event.tile.currentSrc || event.tile.src);
        this.showTileError();
      });
      this.tiles.on('tileload', (event) => {
        this.failedTiles.delete(event.tile.currentSrc || event.tile.src);
        if (this.failedTiles.size === 0) this.hideTileError();
      });
      L.control.scale({ metric: true, imperial: false, position: 'bottomleft', maxWidth: 110 }).addTo(this.map);

      this.layers = {};
      ['roads', 'routes', 'hazards', 'nodes', 'vehicles'].forEach((name) => {
        this.layers[name] = L.layerGroup().addTo(this.map);
      });
      this.map.on('click', () => this.clear());
      this.fitScenario();
      this.rebuild();
    }

    showTileError() {
      if (this.errorNote) return;
      this.errorNote = L.control({ position: 'topright' });
      this.errorNote.onAdd = () => {
        const div = L.DomUtil.create('div', 'tile-error-note');
        div.textContent = 'Basemap unavailable · simulated overlay only';
        return div;
      };
      this.errorNote.addTo(this.map);
    }
    hideTileError() {
      if (this.errorNote) { this.map.removeControl(this.errorNote); this.errorNote = null; }
    }
    toLatLng(node) {
      const origin = this.sim.scn.origin;
      const lat = origin.lat - node.y * KM_PER_GRID / 110.574;
      const lon = origin.lon + node.x * KM_PER_GRID / (111.32 * Math.cos(origin.lat * Math.PI / 180));
      return [lat, lon];
    }
    fitScenario() {
      const corners = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 620 }, { x: 0, y: 620 }];
      const bounds = L.latLngBounds(corners.map((point) => this.toLatLng(point)));
      this.map.fitBounds(bounds, { padding: [18, 18], animate: false });
    }
    setSim(sim) {
      this.sim = sim;
      this.sel = null;
      this.prevPos = {};
      if (this.unavailable) return;
      this.fitScenario();
      this.rebuild();
    }
    rebuild() {
      if (this.unavailable) return;
      Object.values(this.layers).forEach((layer) => layer.clearLayers());
      this.vEls = {}; this.nEls = {}; this.hEls = {};
      this.drawRoads(); this.drawRoutes(); this.drawHazards(); this.drawNodes(); this.drawVehicles();
    }
    bindSelect(layer, selection) {
      layer.on('click', (event) => {
        if (event && event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
        this.select(selection);
      });
    }
    icon(html, size, anchor) {
      return L.divIcon({ className: 'aegis-div-icon', html, iconSize: size, iconAnchor: anchor });
    }
    vehicleIcon(vehicle) {
      const selected = this.sel && this.sel.type === 'vehicle' && this.sel.id === vehicle.id;
      const kind = vehicle.kind === 'drone' ? 'drone' : 'truck';
      const state = ['idle', 'assigned', 'enroute', 'returning', 'hold'].includes(vehicle.state) ? vehicle.state : 'idle';
      const art = kind === 'truck'
        ? '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="v-cargo" d="M5 8h14v14H5z"/><path class="v-cab" d="M19 12h5l4 5v5H19z"/><path class="v-glass" d="M21 14h2l3 3h-5z"/><path class="v-wheel" d="M8 21v4m8-4v4m8-4v4"/></svg>'
        : '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="v-arms" d="M8 8l16 16M24 8L8 24"/><circle class="v-rotor" cx="7" cy="7" r="4"/><circle class="v-rotor" cx="25" cy="7" r="4"/><circle class="v-rotor" cx="7" cy="25" r="4"/><circle class="v-rotor" cx="25" cy="25" r="4"/><rect class="v-core" x="12" y="12" width="8" height="8" rx="3"/></svg>';
      const html = `<span class="fleet-pin ${kind} st-${state}${selected ? ' selected' : ''}" aria-hidden="true">${art}</span>`;
      return this.icon(html, [36, 36], [18, 18]);
    }
    nodeIcon(node, status = '') {
      if (node.type === 'hub') return this.icon(`<span class="map-node-pin hub ${status}"><b>${node.id}</b><i aria-hidden="true">▰</i></span>`, [34, 38], [17, 34]);
      return this.icon(`<span class="map-node-pin drop ${status}"><b>${node.id}</b></span>`, [30, 34], [15, 30]);
    }
    hazardIcon(hazard) {
      const sev = Math.max(1, Math.min(3, Number(hazard.sev) || 1));
      const symbol = hazard.blocks.length ? '×' : '!';
      const selected = this.sel && this.sel.type === 'hazard' && this.sel.id === hazard.id ? ' selected' : '';
      return this.icon(`<span class="hazard-pin sev-${sev}${selected}" aria-hidden="true">${symbol}</span>`, [26, 26], [13, 13]);
    }
    drawRoads() {
      const s = this.sim;
      AS.data.ROADS.forEach(([a, b]) => {
        const A = s.nodes[a], B = s.nodes[b];
        if (!A || !B) return;
        L.polyline([this.toLatLng(A), this.toLatLng(B)], {
          className: 'sim-road-link', color: '#627286', opacity: 0.52,
          weight: 2.5, dashArray: '3 7', interactive: false
        }).addTo(this.layers.roads);
      });
      Object.values(s.nodes).filter((node) => node.type === 'jn').forEach((node) => {
        L.circleMarker(this.toLatLng(node), {
          radius: 2.5, color: '#586a7b', weight: 1, fillColor: '#d0d7df', fillOpacity: 0.8,
          interactive: false
        }).addTo(this.layers.roads);
      });
    }
    drawHazards() {
      this.sim.activeHazards().forEach((hazard) => {
        const sev = Math.max(1, Math.min(3, Number(hazard.sev) || 1));
        const color = sev === 3 ? COLORS.crit : sev === 2 ? COLORS.warn : '#72b8ff';
        const radius = Math.max(250, hazard.r * KM_PER_GRID * 1000);
        const area = L.circle(this.toLatLng(hazard), {
          radius, color, weight: 2, opacity: 0.88, fillColor: color, fillOpacity: 0.11,
          dashArray: '7 8', className: 'sim-hazard-area'
        }).addTo(this.layers.hazards);
        const pin = L.marker(this.toLatLng(hazard), {
          icon: this.hazardIcon(hazard), keyboard: true, title: `${hazard.name} · ${hazard.kind}`,
          alt: `Hazard ${hazard.name}`
        }).addTo(this.layers.hazards);
        pin.bindTooltip(hazard.name, { direction: 'top', offset: [0, -10] });
        this.bindSelect(pin, { type: 'hazard', id: hazard.id });
        this.bindSelect(area, { type: 'hazard', id: hazard.id });
        this.hEls[hazard.id] = { pin, area };
      });
    }
    drawRoutes() {
      const layer = this.layers.routes, s = this.sim;
      layer.clearLayers();
      const focusOrder = this.sel && (this.sel.type === 'order' ? this.sel.id : this.sel.type === 'vehicle' ? (s.vehicle(this.sel.id) || {}).orderId : null);
      const coords = (ids) => ids.map((id) => s.nodes[id]).filter(Boolean).map((node) => this.toLatLng(node));
      const makeLine = (ids, options, orderId) => {
        if (ids.length < 2) return;
        const dim = focusOrder && focusOrder !== orderId;
        const line = L.polyline(coords(ids), { ...options, opacity: dim ? 0.16 : options.opacity, interactive: !!orderId, bubblingMouseEvents: false }).addTo(layer);
        if (orderId) this.bindSelect(line, { type: 'order', id: orderId });
      };
      s.orders.filter((order) => order.status >= 2 && order.status < 4 && order.route && order.route.nodes.length > 1).forEach((order) => {
        const route = order.route;
        if (route.rerouted && route.primary.length > 1) makeLine(route.primary, { color: COLORS.crit, weight: 3, dashArray: '7 8', opacity: 0.54 }, null);
        const color = !route.ok ? COLORS.crit : route.rerouted ? COLORS.warn : COLORS.safe;
        makeLine(route.nodes, { color, weight: order.status === 3 ? 5 : 4, dashArray: order.status === 3 ? '9 6' : null, opacity: 0.93 }, order.id);
      });
      s.vehicles.filter((vehicle) => vehicle.state === 'returning' && vehicle.route && vehicle.route.ok && vehicle.wp.length).forEach((vehicle) => {
        const points = [this.toLatLng(vehicle.pos), ...coords(vehicle.wp)];
        L.polyline(points, { color: COLORS.route, weight: 2.5, dashArray: '3 8', opacity: 0.72, interactive: false }).addTo(layer);
      });
    }
    drawNodes() {
      const s = this.sim;
      Object.values(s.nodes).filter((node) => node.type === 'hub' || node.type === 'drop').forEach((node) => {
        const marker = L.marker(this.toLatLng(node), {
          icon: this.nodeIcon(node), keyboard: true,
          title: `${node.type === 'hub' ? 'Supply hub' : 'Drop zone'} ${node.id} · ${node.name}`,
          alt: `${node.type === 'hub' ? 'Supply hub' : 'Relief drop zone'} ${node.id}, ${node.name}`
        }).addTo(this.layers.nodes);
        marker.bindTooltip(`${node.id} · ${node.name}`, { direction: 'top', offset: [0, -10] });
        this.bindSelect(marker, { type: node.type, id: node.id });
        this.nEls[node.id] = marker;
      });
    }
    drawVehicles() {
      this.sim.vehicles.forEach((vehicle) => {
        const marker = L.marker(this.toLatLng(vehicle.pos), {
          icon: this.vehicleIcon(vehicle), keyboard: true,
          title: `${vehicle.kind === 'drone' ? 'Drone' : 'Truck'} ${vehicle.id} · ${vehicle.state}`,
          alt: `${vehicle.kind} ${vehicle.id}`,
          zIndexOffset: 700
        }).addTo(this.layers.vehicles);
        marker.bindTooltip(`${vehicle.kind === 'drone' ? 'Drone' : 'Truck'} · ${vehicle.id}`, { direction: 'top', offset: [0, -15] });
        this.bindSelect(marker, { type: 'vehicle', id: vehicle.id });
        this.vEls[vehicle.id] = marker;
        this.prevPos[vehicle.id] = `${vehicle.pos.x.toFixed(1)},${vehicle.pos.y.toFixed(1)}`;
      });
    }
    updateVehicles() {
      if (this.unavailable) return;
      this.sim.vehicles.forEach((vehicle) => {
        const marker = this.vEls[vehicle.id];
        if (!marker) return;
        const pos = `${vehicle.pos.x.toFixed(1)},${vehicle.pos.y.toFixed(1)}`;
        if (this.prevPos[vehicle.id] !== pos) {
          marker.setLatLng(this.toLatLng(vehicle.pos));
          this.prevPos[vehicle.id] = pos;
        }
        const icon = this.vehicleIcon(vehicle);
        const current = marker.getElement();
        const nextClass = icon.options.html.match(/class="([^"]+)"/);
        if (!current || !nextClass || !current.querySelector('.fleet-pin') || current.querySelector('.fleet-pin').className !== nextClass[1]) marker.setIcon(icon);
      });
    }
    updateNodeStates() {
      if (this.unavailable) return;
      const s = this.sim;
      s.drops().forEach((drop) => {
        const marker = this.nEls[drop.id]; if (!marker) return;
        const open = s.openOrders().filter((order) => order.drop === drop.id);
        const status = open.some((order) => order.pri === 'P1') ? 'need-p1' : open.length ? 'need-open' : '';
        const selected = this.sel && this.sel.type === 'drop' && this.sel.id === drop.id ? 'selected' : '';
        const el = marker.getElement(), expected = `map-node-pin drop ${status}${selected ? ` ${selected}` : ''}`;
        if (!el || !el.querySelector('.map-node-pin') || el.querySelector('.map-node-pin').className !== expected) marker.setIcon(this.nodeIcon(drop, `${status}${selected ? ` ${selected}` : ''}`));
      });
      s.hubs().forEach((hub) => {
        const marker = this.nEls[hub.id]; if (!marker) return;
        const stat = s.hubStatus(hub.id);
        const status = stat.cut ? 'cut' : stat.lowSkus.length ? 'low' : '';
        const selected = this.sel && this.sel.type === 'hub' && this.sel.id === hub.id ? 'selected' : '';
        const el = marker.getElement(), expected = `map-node-pin hub ${status}${selected ? ` ${selected}` : ''}`;
        if (!el || !el.querySelector('.map-node-pin') || el.querySelector('.map-node-pin').className !== expected) marker.setIcon(this.nodeIcon(hub, `${status}${selected ? ` ${selected}` : ''}`));
      });
    }
    sync(rev) {
      if (this.unavailable) return;
      if (rev.hazards !== this._rh) { this._rh = rev.hazards; this.layers.hazards.clearLayers(); this.hEls = {}; this.drawHazards(); }
      if (rev.routes !== this._rr || this._selDirty) { this._rr = rev.routes; this._selDirty = false; this.drawRoutes(); }
      if (this._selDirty || rev.hazards === this._rh) this.updateHazardSelection();
      this.updateNodeStates();
      this.updateVehicles();
    }
    updateHazardSelection() {
      this.sim.activeHazards().forEach((hazard) => {
        const marker = this.hEls[hazard.id] && this.hEls[hazard.id].pin;
        if (!marker) return;
        const current = marker.getElement() && marker.getElement().querySelector('.hazard-pin');
        const expected = this.hazardIcon(hazard).options.html.match(/class="([^"]+)"/);
        if (current && expected && current.className !== expected[1]) marker.setIcon(this.hazardIcon(hazard));
      });
    }
    select(selection) {
      this.sel = selection;
      this._selDirty = true;
      this.sync(this.sim.rev);
      if (this.onSelect) this.onSelect(selection);
    }
    clear() {
      this.sel = null;
      this._selDirty = true;
      this.sync(this.sim.rev);
      if (this.onSelect) this.onSelect(null);
    }
    zoom(factor) {
      if (this.unavailable) return;
      this.map.setZoom(this.map.getZoom() + (factor > 1 ? 1 : -1));
    }
    reset() { if (!this.unavailable) this.fitScenario(); }
  }
  AS.MapView = MapView;
})(globalThis.AS = globalThis.AS || {});
