# Yearline

Turns a year of Google Timeline into a short film over Sentinel-2 satellite imagery. There is no server and no account: the file is read in the browser.

Made by [Md. Shahadat Hossain Shahal](https://github.com/shahal-dev). Live at https://myyearline.vercel.app

## Run it

    npm install
    npm run dev

Open the address it prints. `npm test` checks the importer, `npm run build` makes `dist/`.

## Put it on Vercel

From this folder run `npx vercel --prod`, or push it to GitHub and import the repository. Vercel recognises Vite, so there is nothing to configure.

## Get your Timeline file

Google keeps Timeline on the phone, so there is no web login that can read it.

- Android: Settings, Location, Location services, Timeline, Export Timeline data
- iPhone: Google Maps, your picture, Settings, Personal content, Export Timeline data

Older Takeout files (`Records.json` and the monthly files) also work. `.gitignore` already excludes these files, so your history isn't committed by accident.

## What leaves the browser

- Map tiles for the places shown, from EOX and OpenFreeMap.
- If you tick "Trace the exact roads", the points of up to 120 drives go to the public OSRM server, one request a second. That server is a demo with a light-use policy and keeps logs. For heavy use, run your own and set `VITE_OSRM_URL`. Traced roads are cached in the browser.

## Music, name and link

The four built-in songs are CC0; sources are in `public/music/LICENSES.md`. A song you add yourself stays in the browser. To add a built-in one, put the MP3 in `public/music` and list it in `src/music.ts`. The name and link shown in saved videos are in `src/brand.ts`.

## Imagery licence

Sentinel-2 cloudless 2024 by EOX is free for non-commercial use with credit (CC BY-NC-SA 4.0). The credit is on screen and in saved videos. For a monetised video or a commercial site, use the 2016 layer (CC BY 4.0) or buy a licence from EOX. The layer name is in `src/mapview.ts`.

## Where things are

| File | Job |
| --- | --- |
| `src/timeline.ts` | Reads every Google export format, removes GPS errors |
| `src/journeys.ts` | Finds home, splits the year into journeys and everyday travel |
| `src/film.ts` | Decides the shots, pacing, camera path and colours |
| `src/mapview.ts` | Map style and thin lines |
| `src/hud.ts` | Distance, date, journey names, place names, month strip, closing totals |
| `src/vehicles.ts` | Plane, car, bus, train, motorcycle, bike and boat drawings |
| `src/music.ts` | Built-in songs, looping and fading |
| `src/roads.ts` | Optional road tracing |
| `src/save.ts` | Renders the MP4 frame by frame; video quality is set here |

`public/sample-year.json` is an invented traveller, made by `scripts/make-sample.mjs`.
