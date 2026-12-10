const LOCATIONS = Object.freeze({
  flood: {
    name: 'Cuttack · Mahanadi Basin, Odisha',
    latitude: 20.4625,
    longitude: 85.8828
  },
  cyclone: {
    name: 'Visakhapatnam · Andhra Pradesh',
    latitude: 17.6868,
    longitude: 83.2185
  },
  quake: {
    name: 'Kathmandu · Bagmati Province, Nepal',
    latitude: 27.7172,
    longitude: 85.324
  }
});

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers }
  });
}

function cacheHeaders(forceRefresh) {
  if (forceRefresh) {
    return {
      'Cache-Control': 'no-store',
      'Netlify-CDN-Cache-Control': 'no-store'
    };
  }
  return {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Netlify-CDN-Cache-Control': 'public, durable, max-age=900, stale-while-revalidate=900'
  };
}

export default async (request) => {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  }

  const requestUrl = new URL(request.url);
  const scenario = requestUrl.searchParams.get('scenario');
  const location = LOCATIONS[scenario];
  if (!location) return json({ error: 'Unknown scenario' }, 400);

  const forceRefresh = requestUrl.searchParams.get('refresh') === '1';
  const upstreamUrl = new URL('https://api.open-meteo.com/v1/forecast');
  upstreamUrl.search = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_gusts_10m_max',
    forecast_days: '3',
    timezone: 'auto',
    wind_speed_unit: 'kmh'
  }).toString();

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AegisSwarm/1.0 (weather forecast display)'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!upstream.ok) {
      return json({ error: `Forecast provider returned HTTP ${upstream.status}` }, 502, cacheHeaders(true));
    }

    const rawText = await upstream.text();
    if (rawText.length > 1_000_000) {
      return json({ error: 'Forecast response exceeded the safety limit' }, 502, cacheHeaders(true));
    }
    const raw = JSON.parse(rawText);
    if (!raw.current || !raw.daily || !Array.isArray(raw.daily.time)) {
      return json({ error: 'Forecast provider returned an incomplete response' }, 502, cacheHeaders(true));
    }

    return json({
      scenario,
      location: location.name,
      coordinates: { latitude: location.latitude, longitude: location.longitude },
      timezone: raw.timezone,
      current: raw.current,
      daily: raw.daily,
      fetched_at: new Date().toISOString(),
      source: 'Open-Meteo · Forecast API'
    }, 200, cacheHeaders(forceRefresh));
  } catch {
    return json({ error: 'Could not retrieve a valid forecast' }, 502, cacheHeaders(true));
  }
};
