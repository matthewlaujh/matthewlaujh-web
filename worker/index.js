// matthewlaujh.com — the site is static (public/, built by build.js). This Worker only runs for /api/*
// (wrangler.jsonc → assets.run_worker_first); every other request is served straight from the assets.
//
//   POST /api/contact   { name, email, message, org? } → email to CONTACT_TO (worker/contact.js)
//
// CONTACT_TO is set in the dashboard (Settings → Variables and Secrets), not in this public repo; it must be a
// verified destination address in the account. Until it is set, the endpoint answers 503.

import { contact } from './contact.js';

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		if (/^\/api\/contact\/?$/.test(url.pathname)) return contact(request, env);
		if (url.pathname.startsWith('/api/')) {
			return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
		}
		return env.ASSETS.fetch(request);
	}
};
