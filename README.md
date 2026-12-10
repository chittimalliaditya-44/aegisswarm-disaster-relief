# AegisSwarm for Netlify

This folder is a Netlify-ready copy of the AegisSwarm demo. It uses static files in `public/` plus a Netlify Function at `netlify/functions/forecast.mjs` for the live Open-Meteo forecast. No API key is required for Open-Meteo's non-commercial forecast service.

## Deploy with Netlify

1. Upload this folder to a GitHub repository, then in Netlify choose **Add new site → Import an existing project** and connect that repository. Netlify reads `netlify.toml` automatically.
2. Leave the build command empty. The publish directory is `public`; the forecast function directory is `netlify/functions`.
3. Deploy. Netlify will provide the public site URL when the deployment completes.

The Netlify function only serves the three fixed scenario locations. It does not include the local Python server or organization feed connectors. AegisSwarm's inventory, agents, routes, relief orders, hazards, and vehicle positions remain simulated. The map loads OpenStreetMap tiles and needs internet access.

Before connecting real organization feeds, add authentication and authorization. Do not put provider credentials in this repository or in frontend files. If you have previously configured credentials in another deployment, keep them outside this bundle and rotate them if they were shared accidentally.
