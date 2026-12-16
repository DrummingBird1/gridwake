# Privacy

Hebrew: [PRIVACY.he.md](PRIVACY.he.md)

Gridwake runs in your browser. It has no accounts, ads, cookies or analytics, and the game itself sends nothing.

## What is saved

Everything is kept in your browser's local storage, on your device:

| Key | What it holds |
|---|---|
| `gridwake.save` | Settings, campaign progress and dialogue choices, garage, records, and which tutorials you have seen |
| `gridwake.save.backup.<number>` | A copy of the previous save, made when a save is imported, updated to a new version or cannot be read |
| `gridwake.ghost.<job>` | The path of your best run in a job, for the ghost that drives beside you |

None of these ask for or contain your name, email address or location.

**Export** writes your save to a file on your device. **Import** reads a file that you choose. Neither uploads anything.

To delete everything, clear this site's data in your browser.

## What is sent

- Loading the page downloads the game's files from its web host (Cloudflare Pages or Vercel). Like any web host, it receives ordinary request data, such as your IP address and browser type, and handles it under its own privacy policy.
- The "by Solvaris" link opens a separate website, only when you choose it.

## Checks

`tests/privacy.test.ts` fails if the game's code starts making network requests, using cookies or other storage, or pointing to another web address. This page changes together with the code.
