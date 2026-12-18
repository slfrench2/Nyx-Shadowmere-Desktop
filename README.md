# Nyx – Shadowmere Desktop

Windows desktop companion for Nyx, the Shadowmere dragon sanctuary. The desktop shell provides a native transparent companion window, multi-monitor wandering, tray controls, configurable speech voices, and a link to the hosted Shadowmere experience.

## Download

Installers are published under [GitHub Releases](https://github.com/slfrench2/Nyx-Shadowmere-Desktop/releases). Each release includes a Windows `.exe` installer and a SHA-256 checksum file.

## Build locally

Requirements: Windows 10/11 x64 and Node.js 22.

```powershell
npm ci
npm start
npm run dist
```

The installer is written to `dist/`. The app opens the hosted Shadowmere game at the configured Base44 URL. Set `$env:NYX_URL` before launching to test another HTTPS deployment.

## Publishing a release

Update the version in `package.json` and `package-lock.json`, commit the changes, then push a matching tag:

```powershell
git tag v1.2.1
git push origin v1.2.1
```

GitHub Actions builds the Windows installer on a Windows runner, calculates its SHA-256 checksum, and attaches both files to a GitHub Release. The desktop app checks the latest stable GitHub Release and verifies the checksum before offering an update.

## Security and support notes

- The updater accepts release assets only from GitHub HTTPS asset domains and verifies the installer checksum before running it.
- Windows code signing is not configured; Windows SmartScreen may show an unknown-publisher warning.
- The desktop companion does not use a microphone or record audio.
- Game progress remains managed by the hosted web app.