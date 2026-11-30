# Eisenhower commute

A mobile-first HTML, CSS, and JavaScript dashboard for the DASH 32 trip between 4926 Eisenhower Avenue and Eisenhower Avenue station.

## Host on GitHub Pages

Commit and push this repository. In **Settings → Pages**, choose **Deploy from a branch**, then your branch and **/ (root)**. The root `index.html` opens [`eisenhower/public/`](./eisenhower/public/) on the same GitHub Pages site. All asset paths are relative, so project URLs such as `https://moqm25.github.io/dash/` work.

The page fetches live arrivals and bus locations directly from DASH's public API. No ChatGPT sign-in, API server, deployment service, or private hosting is required. `.nojekyll` tells GitHub Pages to serve the files as static assets.

## Run locally

The application is in [`eisenhower/`](./eisenhower/). Start it with Node.js 18 or newer:

```sh
cd eisenhower
npm run dev
```

Open http://127.0.0.1:4173. No dependency installation or API key is required.
