// Contact form endpoint: POST /api/contact → one email to the site's own inbox.
// The same file is used on matthewlaujh.com and isles.institute (and works like the one on organisedmess.studio).
//
//  · delivery: Cloudflare Email Sending through the send_email binding EMAIL — no password or API key. The domain is
//    onboarded for sending (records under cf-bounce.<domain> only, so the Google Workspace mail is untouched). Sends
//    from CONTACT_FROM to CONTACT_TO, which must be a verified destination address in the account; Reply-To is the
//    visitor, so replying in Gmail answers them.
//  · names: CONTACT_NAME is the sender's display name ("Isles Institute website").
//  · fields: name, email, message (required); org (optional). JSON or an ordinary form post both work.
//    A plain form post (no JavaScript) is sent back to the page it came from with ?sent=1 or ?error=1.
//  · spam: a hidden field called "website" that people leave empty, a field "t" with the time the page loaded
//    (Date.now(); anything sent within three seconds is dropped), five messages per connection per hour, and
//    Turnstile when the secret TURNSTILE_SECRET is set (the page then needs the widget).
//  · Nothing on the site uses it yet: add a form that posts here when one is wanted.

const MAX = { name: 120, email: 200, org: 120, message: 4000 };

export async function contact(request, env) {
	const url = new URL(request.url);
	const fallback = env.CONTACT_TO ? `please write to ${env.CONTACT_TO}` : 'please write to us by email';
	const wantsJson = /application\/json/.test(request.headers.get('accept') || '');
	const reply = (body, status) => {
		if (wantsJson) return json(body, status);
		let back = url.origin + '/';
		try { const ref = new URL(request.headers.get('referer') || ''); if (ref.origin === url.origin) back = ref.origin + ref.pathname; } catch (e) {}
		return Response.redirect(back + '?' + (status === 200 ? 'sent=1' : 'error=1'), 303);
	};
	if (request.method !== 'POST') return json({ error: 'POST only' }, 405);

	let f;
	try {
		const ct = request.headers.get('content-type') || '';
		if (ct.includes('application/json')) f = await request.json();
		else { f = {}; (await request.formData()).forEach((v, k) => { f[k] = v; }); }
	} catch (e) { return reply({ error: 'Could not read the form.' }, 400); }

	const clean = (k) => String(f[k] || '').trim().slice(0, MAX[k] || 200);
	const name = clean('name'), email = clean('email'), org = clean('org'), message = clean('message');
	const ip = request.headers.get('cf-connecting-ip') || '';

	// bots: filled the hidden field, or sent within three seconds of the page loading (pretend it worked)
	if (String(f.website || '').trim()) return reply({ ok: true }, 200);
	const t = Number(f.t || 0);
	if (t && Date.now() - t < 3000) return reply({ ok: true }, 200);

	if (!name || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		return reply({ error: 'Please fill in your name, email and a message.' }, 400);
	}
	if (ip && !(await allow(url.hostname, ip))) return reply({ error: 'Too many messages from this connection — please try again later.' }, 429);
	if (env.TURNSTILE_SECRET) {
		const token = String(f['cf-turnstile-response'] || '');
		const ok = token && await verifyTurnstile(env.TURNSTILE_SECRET, token, ip);
		if (!ok) return reply({ error: `We couldn’t confirm you’re not a bot. Please try again, or ${fallback}.` }, 400);
	}

	if (!env.EMAIL || !env.CONTACT_TO || !env.CONTACT_FROM) return reply({ error: `The form isn’t connected yet — ${fallback}.` }, 503);
	const from = { email: env.CONTACT_FROM, name: env.CONTACT_NAME || 'Website' };
	const subject = `Website enquiry — ${name}${org ? ', ' + org : ''}`;
	const text = [
		`From: ${name}${org ? ' — ' + org : ''}`,
		`Email: ${email}`,
		'',
		message,
		'',
		'—',
		`Sent from the contact form on ${url.hostname} · ${new Date().toISOString()}`,
		`IP: ${ip || '?'} · ${request.headers.get('cf-ipcountry') || '?'}`
	].join('\n');

	try {
		await env.EMAIL.send({ from, to: env.CONTACT_TO, replyTo: { email, name: name || email }, subject, text });
	} catch (e) {
		console.error('contact: send failed', e && (e.code || ''), e && e.message);
		return reply({ error: `That didn’t send. Please try again, or ${fallback}.` }, 502);
	}
	return reply({ ok: true }, 200);
}

async function verifyTurnstile(secret, token, ip) {
	try {
		const body = new FormData();
		body.set('secret', secret); body.set('response', token); if (ip) body.set('remoteip', ip);
		const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
		return !!(await r.json()).success;
	} catch (e) { return false; }
}

// five messages per connection per hour (best effort, per data centre)
async function allow(host, ip) {
	try {
		const cache = caches.default;
		const key = new Request(`https://${host}/__rate/contact/${encodeURIComponent(ip)}`);
		const hit = await cache.match(key);
		const n = hit ? Number(await hit.text()) || 0 : 0;
		if (n >= 5) return false;
		await cache.put(key, new Response(String(n + 1), { headers: { 'Cache-Control': 'max-age=3600' } }));
		return true;
	} catch (e) { return true; }
}

function json(body, status) {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
