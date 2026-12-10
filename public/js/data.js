/* AegisSwarm mock datasets: supplies, shared road/air topology, and three disaster scenarios. */
(function (AS) {
  'use strict';

  const SKUS = [
    { id: 'med',   name: 'Medical kits',      unit: 'kits',  kg: 5 },
    { id: 'water', name: 'Clean water',       unit: 'cases', kg: 15 },
    { id: 'gen',   name: 'Generators',        unit: 'units', kg: 40 },
    { id: 'food',  name: 'Emergency rations', unit: 'boxes', kg: 10 },
    { id: 'blk',   name: 'Blankets',          unit: 'bales', kg: 8 }
  ];

  // Map space is 1000 x 620. 1 px = 0.06 km.
  const NODES = {
    H1: { x: 110, y: 120, type: 'hub' },  H2: { x: 130, y: 470, type: 'hub' },
    H3: { x: 520, y: 80,  type: 'hub' },  H4: { x: 860, y: 500, type: 'hub' },
    J1: { x: 270, y: 170, type: 'jn' },   J2: { x: 300, y: 330, type: 'jn' },
    J3: { x: 290, y: 520, type: 'jn' },   J4: { x: 470, y: 250, type: 'jn' },
    J5: { x: 500, y: 430, type: 'jn' },   J6: { x: 680, y: 170, type: 'jn' },
    J7: { x: 700, y: 330, type: 'jn' },   J8: { x: 820, y: 260, type: 'jn' },
    J9: { x: 680, y: 520, type: 'jn' },
    D1: { x: 230, y: 260, type: 'drop' }, D2: { x: 390, y: 520, type: 'drop' },
    D3: { x: 590, y: 300, type: 'drop' }, D4: { x: 780, y: 110, type: 'drop' },
    D5: { x: 900, y: 340, type: 'drop' }, D6: { x: 610, y: 500, type: 'drop' }
  };

  const ROADS = [
    ['H1','J1'],['J1','J4'],['J1','J2'],['J2','H2'],['H2','J3'],['J2','J3'],['J2','J4'],
    ['J3','J5'],['J4','J5'],['J4','H3'],['H3','J6'],['J4','J6'],['J6','J8'],['J6','J7'],
    ['J4','J7'],['J5','J7'],['J5','J9'],['J7','J8'],['J7','J9'],['J9','H4'],['J8','H4'],
    ['D1','J2'],['D1','J1'],['D2','J3'],['D2','J5'],['D3','J4'],['D3','J7'],['D3','J5'],
    ['D4','J6'],['D4','J8'],['D5','J8'],['D5','H4'],['D6','J9'],['D6','J5']
  ];

  const VEHICLES = [
    { id: 'TRK-11', kind: 'truck', home: 'H1' }, { id: 'DRN-03', kind: 'drone', home: 'H1' },
    { id: 'TRK-21', kind: 'truck', home: 'H2' },
    { id: 'TRK-12', kind: 'truck', home: 'H3' }, { id: 'DRN-07', kind: 'drone', home: 'H3' },
    { id: 'TRK-14', kind: 'truck', home: 'H4' }, { id: 'TRK-15', kind: 'truck', home: 'H4' }
  ];

  // [on hand, capacity] per depot per supply, before the scenario multiplier.
  const BASE_STOCK = {
    H1: { med: 420, water: 900,  gen: 24, food: 1500, blk: 800 },
    H2: { med: 260, water: 1400, gen: 40, food: 900,  blk: 1200 },
    H3: { med: 600, water: 500,  gen: 16, food: 2200, blk: 400 },
    H4: { med: 180, water: 1100, gen: 32, food: 700,  blk: 950 }
  };

  const QTY = { med: [15, 70], water: [40, 180], gen: [2, 7], food: [60, 220], blk: [60, 260] };

  const SEED_ITEMS = [
    ['D2', 'P1', { med: 60, water: 120 }, 'transit', 0.35],
    ['D4', 'P1', { med: 8 }, 'transit', 0.5],
    ['D5', 'P2', { food: 150, blk: 150 }, 'verified'],
    ['D1', 'P2', { gen: 5, water: 80 }, 'matched'],
    ['D6', 'P3', { blk: 120, food: 100 }, 'pending'],
    ['D3', 'P1', { med: 35, gen: 2 }, 'pending'],
    ['D2', 'P3', { food: 200 }, 'delivered']
  ];

  const SCENARIOS = {
    flood: {
      id: 'flood', name: 'Coastal Flood · Cuttack, Odisha', location: 'Cuttack · Mahanadi Basin, Odisha', baseSeverity: 58, origin: { lat: 20.4625, lon: 85.8828 },
      blurb: 'Storm surge and river overtopping have cut low-lying roads along the delta.',
      names: { H1: 'Port Harrow Depot', H2: 'Westgate Logistics Yard', H3: 'Ridgeline Airstrip Hub', H4: 'Southfield Warehouse' },
      drops: {
        D1: { name: 'Mudbank Village', pop: 3200, need: 'Clean water, generators' },
        D2: { name: 'Saltpan Relief Camp', pop: 5400, need: 'Medical kits, water' },
        D3: { name: 'Central Clinic', pop: 900, need: 'Medical kits, power' },
        D4: { name: 'Northbend School Shelter', pop: 1600, need: 'Rations, blankets' },
        D5: { name: 'Eastfield Colony', pop: 4100, need: 'Rations, blankets' },
        D6: { name: 'Lowmarsh Settlement', pop: 2300, need: 'Water, rations' }
      },
      stockMul: { med: 1, water: 0.8, gen: 1, food: 1, blk: 0.9 },
      demand: { med: 2, water: 3, gen: 1, food: 2, blk: 2 },
      telemetry: [
        { label: 'Tide', unit: 'm', base: 3.4, v: 0.06, dp: 2 }, { label: 'Rain', unit: 'mm/h', base: 46, v: 2, dp: 0 },
        { label: 'River gauge', unit: 'm', base: 7.9, v: 0.05, dp: 2 }, { label: 'Wind', unit: 'km/h', base: 38, v: 3, dp: 0 }
      ],
      hazards: [
        { id: 'HZ-F1', name: 'Flood Zone A', kind: 'Flood', x: 360, y: 400, r: 65, sev: 3, blocks: ['road'], slows: [], desc: 'River overtopping. Road surface under 0.8 m of moving water.' },
        { id: 'HZ-F2', name: 'Flood Zone B', kind: 'Flood', x: 620, y: 410, r: 55, sev: 2, blocks: ['road'], slows: [], desc: 'Drainage backup. Underpass flooded, detour required.' },
        { id: 'HZ-F3', name: 'Rain Band', kind: 'Heavy rain', x: 720, y: 150, r: 95, sev: 2, blocks: [], slows: ['road', 'air'], desc: 'Low visibility and standing water. Vehicles slowed.' }
      ],
      templates: [
        { name: 'Flash flood surge', kind: 'Flood', r: [58, 76], sev: 3, blocks: ['road'], slows: [], desc: 'Sudden surge over the road bed. Closed to wheeled traffic.' },
        { name: 'Spillway release', kind: 'Flood', r: [66, 84], sev: 3, blocks: ['road'], slows: [], desc: 'Upstream release flooding the valley floor.' }
      ],
      notes: ['Tide gauge at Port Harrow rising 4 cm per 10 min. Low roads remain at risk.', 'Rain bands drifting north-east. Ridgeline corridor stays drivable.', 'River gauge near flood stage. Watching bridge approaches at J7.'],
      terrain: {
        water: ['M0 585 C150 555 320 600 500 582 S850 598 1000 565 L1000 620 L0 620Z'],
        lines: ['M60 0 C120 150 250 260 330 390 S560 520 640 620', 'M900 0 C860 120 770 250 700 330'],
        rings: [], label: 'Delta plain'
      }
    },
    cyclone: {
      id: 'cyclone', name: 'Cyclone / Severe Storm · Visakhapatnam', location: 'Visakhapatnam · Andhra Pradesh', baseSeverity: 74, origin: { lat: 17.6868, lon: 83.2185 },
      blurb: 'Category 3 landfall. Wind field grounds low-flying aircraft, debris closes coastal roads.',
      names: { H1: 'Harbor Air Depot', H2: 'Kestrel Bay Warehouse', H3: 'Highcrest Airfield', H4: 'Delta Rail Yard' },
      drops: {
        D1: { name: 'Seawall Fishing Hamlet', pop: 2100, need: 'Blankets, rations' },
        D2: { name: 'Palmgrove Shelter', pop: 3800, need: 'Water, blankets' },
        D3: { name: 'District Hospital Annex', pop: 700, need: 'Medical kits, generators' },
        D4: { name: 'Hillview Community Hall', pop: 1200, need: 'Rations, medical kits' },
        D5: { name: 'Coast Road Camp', pop: 2900, need: 'Water, rations' },
        D6: { name: 'Windmere Stadium Shelter', pop: 6200, need: 'Water, blankets, power' }
      },
      stockMul: { med: 1.1, water: 1, gen: 1.2, food: 1, blk: 1.1 },
      demand: { med: 2, water: 2, gen: 2, food: 2, blk: 3 },
      telemetry: [
        { label: 'Sustained wind', unit: 'km/h', base: 142, v: 5, dp: 0 }, { label: 'Pressure', unit: 'hPa', base: 962, v: 1.2, dp: 0 },
        { label: 'Storm surge', unit: 'm', base: 2.6, v: 0.08, dp: 1 }, { label: 'Rain', unit: 'mm/h', base: 58, v: 3, dp: 0 }
      ],
      hazards: [
        { id: 'HZ-C1', name: 'Eyewall Wind Field', kind: 'Storm', x: 560, y: 200, r: 95, sev: 3, blocks: ['air'], slows: ['road'], desc: 'Gusts above 150 km/h. Aircraft and drones grounded in the field.' },
        { id: 'HZ-C2', name: 'Downed Trees', kind: 'Debris', x: 330, y: 215, r: 35, sev: 2, blocks: ['road'], slows: [], desc: 'Canopy and power lines across the carriageway.' },
        { id: 'HZ-C3', name: 'Surge Overwash', kind: 'Surge', x: 880, y: 430, r: 70, sev: 3, blocks: ['road'], slows: [], desc: 'Seawater over the coastal road. Closed to traffic.' }
      ],
      templates: [
        { name: 'Squall line', kind: 'Storm', r: [70, 92], sev: 3, blocks: ['air'], slows: ['road'], desc: 'Fast-moving squall. Drones grounded, trucks slowed.' },
        { name: 'Storm-surge overwash', kind: 'Surge', r: [58, 76], sev: 3, blocks: ['road'], slows: [], desc: 'Coastal road under surge water.' },
        { name: 'Tornado vortex', kind: 'Storm', r: [50, 64], sev: 3, blocks: ['air', 'road'], slows: [], desc: 'Embedded vortex tracking inland. Corridor closed to all traffic.' }
      ],
      notes: ['Eyewall moving north-west at 18 km/h. Airfield winds above drone limits.', 'Surge advisory extended for the southern coast road.', 'Pressure still falling at the buoy. No landfall weakening yet.'],
      terrain: {
        water: ['M930 0 C900 150 965 300 925 450 S945 580 905 620 L1000 620 L1000 0Z'],
        lines: [],
        rings: [{ x: 560, y: 200, r: [45, 100, 165, 240] }], label: 'Wind field'
      }
    },
    quake: {
      id: 'quake', name: 'Earthquake Zone · Kathmandu Valley', location: 'Kathmandu · Bagmati Province, Nepal', baseSeverity: 64, origin: { lat: 27.7172, lon: 85.3240 },
      blurb: 'M6.4 mainshock with active aftershocks. Collapsed structures and slope failures cut the road net.',
      names: { H1: 'Northgate Depot', H2: 'Foundry Logistics Yard', H3: 'Summit Air Base', H4: 'Riverside Cold Store' },
      drops: {
        D1: { name: 'Old Town Collapse Site', pop: 1800, need: 'Medical kits, generators' },
        D2: { name: 'Fairview Tent City', pop: 7200, need: 'Water, blankets, rations' },
        D3: { name: 'Metro General Hospital', pop: 1100, need: 'Medical kits, power' },
        D4: { name: 'Ridge Road Hamlet', pop: 900, need: 'Rations, blankets' },
        D5: { name: 'Hillcrest Shelter', pop: 2600, need: 'Water, rations' },
        D6: { name: 'Station District Camp', pop: 3300, need: 'Blankets, medical kits' }
      },
      stockMul: { med: 1.2, water: 1, gen: 1.3, food: 0.9, blk: 1.2 },
      demand: { med: 3, water: 2, gen: 2, food: 1, blk: 2 },
      telemetry: [
        { label: 'Aftershock max', unit: 'M', base: 5.1, v: 0.05, dp: 1 }, { label: 'Events', unit: '/h', base: 7, v: 1, dp: 0 },
        { label: 'Ground accel', unit: 'g', base: 0.18, v: 0.01, dp: 2 }, { label: 'Gas alerts', unit: '', base: 3, v: 0.4, dp: 0 }
      ],
      hazards: [
        { id: 'HZ-Q1', name: 'Collapsed Overpass', kind: 'Collapse', x: 300, y: 335, r: 55, sev: 3, blocks: ['road'], slows: [], desc: 'Deck failure on the arterial. Impassable until engineers clear it.' },
        { id: 'HZ-Q2', name: 'Landslide', kind: 'Slope failure', x: 760, y: 200, r: 45, sev: 3, blocks: ['road'], slows: [], desc: 'Slope failure across the ridge road.' },
        { id: 'HZ-Q3', name: 'Aftershock Risk Zone', kind: 'Seismic', x: 600, y: 480, r: 90, sev: 2, blocks: [], slows: ['road', 'air'], desc: 'Unstable ground. Crews advised to reduce speed.' }
      ],
      templates: [
        { name: 'Aftershock rockfall', kind: 'Slope failure', r: [52, 70], sev: 3, blocks: ['road'], slows: [], desc: 'Boulders across the road after an M5 aftershock.' },
        { name: 'Liquefaction patch', kind: 'Ground failure', r: [60, 80], sev: 3, blocks: ['road'], slows: [], desc: 'Saturated ground has liquefied. Road surface lost.' },
        { name: 'Dust plume', kind: 'Air quality', r: [70, 90], sev: 2, blocks: ['air'], slows: ['road'], desc: 'Dense dust grounds aircraft and cuts visibility.' }
      ],
      notes: ['Aftershock M4.7 recorded 4 min ago. Slopes above J6 flagged unstable.', 'Gas alert cleared in Station District. Corridor reopens to light vehicles.', 'Seismic rate steady at 7 events per hour. No change in hazard map.'],
      terrain: {
        water: [],
        lines: ['M180 0 L240 120 L205 205 L300 335 L268 425 L350 520 L330 620'],
        rings: [{ x: 300, y: 335, r: [35, 80, 135] }], label: 'Fault trace'
      }
    }
  };

  AS.data = { SKUS, NODES, ROADS, VEHICLES, BASE_STOCK, QTY, SEED_ITEMS, SCENARIOS };
})(globalThis.AS = globalThis.AS || {});
