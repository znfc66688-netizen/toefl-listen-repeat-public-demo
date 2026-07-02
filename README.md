# TOEFL Listen & Repeat Public Demo

A pure frontend TOEFL Speaking Listen & Repeat practice app. It keeps the original practice flow: upload an optional scene image, paste English sentences, listen to each sentence, wait, record an 8-second repeat, and review results.

Live Demo: add your GitHub Pages or Vercel URL after deployment.
Source Code: add your GitHub repository URL after upload.

## What Changed for the Public Demo

- No OpenAI API key.
- No local Whisper backend.
- No server dependency.
- Uses the browser Web Speech API for transcript when supported.
- If speech recognition is not supported, the app still keeps the audio recording for playback.
- Can be deployed as a static site on GitHub Pages, Vercel, Netlify, or any static host.

## Run Locally

```bash
npm install
npm run dev
```

Open:

```text
http://127.0.0.1:5175
```

## Build

```bash
npm run build
```

The deployable static files will be in:

```text
dist/
```

## Deploy

This folder is prepared for:

- GitHub source code repository
- Separate public demo website

### Vercel

- Framework preset: Vite
- Build command: `npm run build`
- Output directory: `dist`

### GitHub Pages

This project includes `.github/workflows/deploy.yml`. After pushing the folder to a GitHub repository:

1. Open the repository on GitHub.
2. Go to `Settings` -> `Pages`.
3. Set the source to `GitHub Actions`.
4. Push to the `main` branch.
5. GitHub will publish a public demo like:

```text
https://your-username.github.io/your-repo-name/
```

The Vite config uses `base: "./"` so assets work under a repository subpath.

## Browser Notes

Browser speech recognition support varies. Chrome usually works best. If a browser does not support Web Speech recognition, the transcript may show as unavailable, but recordings still work and can be reviewed manually.

## Transcription Note

This public demo cannot use the original Local Whisper backend because visitors do not have your local Python environment. The frontend-only solution is browser speech recognition. Chrome usually works best, especially on HTTPS public demo links. If recognition is unavailable, users can still replay their recordings.
