/* Forecast-only connector. Logistics agents, hazards and vehicle positions remain simulated. */
(function (AS) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const WMO = {
    0: 'Clear sky', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
    56: 'Freezing drizzle', 57: 'Heavy freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
    66: 'Freezing rain', 67: 'Heavy freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow',
    77: 'Snow grains', 80: 'Rain showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers',
    86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm · hail', 99: 'Severe thunderstorm · hail'
  };
  const val = (n, digits = 0) => Number.isFinite(Number(n)) ? Number(n).toFixed(digits) : '—';

  class Weather {
    constructor(sim) {
      this.sim = sim; this.serial = 0; this.cache = new Map(); this.timer = null;
      $('forecast-refresh').addEventListener('click', () => this.load(true));
      document.getElementById('scenario').addEventListener('change', () => this.load(true));
      this.load();
      this.timer = setInterval(() => this.load(true), 15 * 60 * 1000);
    }
    async load(force) {
      const id = document.getElementById('scenario').value;
      const scn = AS.data.SCENARIOS[id];
      if (!scn) return;
      this.sim = AS.sim || this.sim;
      const serial = ++this.serial;
      $('forecast-location').textContent = `${scn.location || scn.name} · ${scn.origin.lat.toFixed(4)}°N, ${scn.origin.lon.toFixed(4)}°E`;
      $('forecast-state').textContent = 'UPDATING';
      $('forecast-state').className = 'fc-state pending';
      if (!force && this.cache.has(id)) { this.render(this.cache.get(id), scn); return; }
      try {
        const response = await fetch(`/api/forecast?scenario=${encodeURIComponent(id)}${force ? '&refresh=1' : ''}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.current || !payload.daily) throw new Error(payload.error || `Forecast service returned ${response.status}`);
        if (serial !== this.serial) return;
        this.cache.set(id, payload);
        this.render(payload, scn);
      } catch (error) {
        if (serial !== this.serial) return;
        $('forecast-state').textContent = 'OFFLINE'; $('forecast-state').className = 'fc-state error';
        $('forecast-current').innerHTML = '<span class="fc-muted">Live forecast unavailable. Demo map and scenario telemetry are still simulated.</span>';
        $('forecast-days').replaceChildren();
        $('forecast-foot').textContent = 'Could not reach the forecast service. Check the local backend and internet connection, then refresh.';
      }
    }
    render(data, scn) {
      const c = data.current;
      $('forecast-state').textContent = 'LIVE FORECAST'; $('forecast-state').className = 'fc-state live';
      const condition = WMO[Number(c.weather_code)] || 'Weather conditions';
      $('forecast-current').innerHTML = `<div class="fc-temp">${val(c.temperature_2m, 1)}<small>°C</small></div><div class="fc-condition"><strong>${condition}</strong><span>Feels ${val(c.apparent_temperature, 1)}°C · humidity ${val(c.relative_humidity_2m)}%</span></div><div class="fc-measure"><span>PRECIPITATION</span><b>${val(c.precipitation, 1)} mm</b></div><div class="fc-measure"><span>WIND · GUST</span><b>${val(c.wind_speed_10m)} · ${val(c.wind_gusts_10m)} km/h</b></div>`;
      const days = data.daily.time || [];
      $('forecast-days').innerHTML = days.slice(0, 3).map((day, i) => {
        const date = new Date(`${day}T12:00:00`);
        const label = i === 0 ? 'TODAY' : date.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase();
        const text = WMO[Number((data.daily.weather_code || [])[i])] || 'Forecast';
        return `<div class="fc-day"><span>${label} · ${text}</span><b>${val((data.daily.temperature_2m_max || [])[i])}° / ${val((data.daily.temperature_2m_min || [])[i])}°</b><small>Rain ${val((data.daily.precipitation_probability_max || [])[i])}% · gust ${val((data.daily.wind_gusts_10m_max || [])[i])} km/h</small></div>`;
      }).join('');
      const when = new Date(data.current.time);
      const rawStamp = String(data.current.time || 'time unavailable').slice(0, 100);
      const stamp = Number.isNaN(when.getTime()) ? rawStamp : when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      $('forecast-foot').innerHTML = `<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> · CC BY 4.0 · ${esc(String(data.timezone || 'local time').slice(0, 80))} · Conditions valid ${esc(stamp)} · Model guidance, not an official warning.`;
    }
  }
  AS.Weather = Weather;
})(globalThis.AS = globalThis.AS || {});
