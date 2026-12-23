# matthewlaujh-web — notes for Claude

Matthew's personal site, matthewlaujh.com: `build.js` turns the page data in `src/` into static HTML in `public/`,
served as Workers static assets (no Worker code). See the README for the pages, images and local preview.
**This repository is public.** Nothing private goes here.

## Shipping (the same in every repo)
- `main` is live: Workers Builds on the **matthewlaujh** Cloudflare account runs `npm run build`, then
  `npm run deploy:ci`, on every push.
- Work on a branch and open a pull request. Merge only when Matthew says to; after merging, check the build and say
  whether it went live.
- `wrangler.jsonc` names the account (`account_id`), so a deploy can't land in another account. Never commit secrets,
  tokens or data exports.
