#!/usr/bin/env node
/*
 * Static build for matthewlaujh.com (v3 — "Marquee" layout).
 *
 *   node build.js              -> public/   (root-relative URLs, for Cloudflare Pages)
 *   node build.js --relative   -> preview/  (relative URLs, for the artifact preview)
 *
 * Pages:
 *   /               home: title list (3/4) + intro (1/4) over the slit-scan
 *   /<slug>         project: slit-scan of its own hero image, then the text + plates on white
 *   /All-Projects   every cover floating in space
 *   /About          the About page on white
 * Every page shares the top bar (← name · title ▾ dropdown) and the footer
 * (studio clock · rights line). No dependencies.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const convert = require('./src/lib/convert.js');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const RELATIVE = process.argv.includes('--relative');
const OUT = RELATIVE ? path.join(ROOT, 'preview') : path.join(ROOT, 'public');

const site = readJSON(path.join(SRC, 'site.json'));
const navPage = readJSON(path.join(SRC, 'pinned', 'nav.json'));
const palettes = readJSON(path.join(SRC, 'palettes.json'));   // three colours per cover (scripts/palettes.py), for the tab icon
const infoPage = readJSON(path.join(SRC, 'pinned', 'info.json'));
const pages = fs.readdirSync(path.join(SRC, 'pages'))
	.filter(f => f.endsWith('.json'))
	.map(f => readJSON(path.join(SRC, 'pages', f)));
const bySlug = Object.fromEntries(pages.map(p => [p.slug, p]));
const home = bySlug[site.homepage];
const nav = convert.navModel(navPage.content);
const email = (infoPage.content.match(/mailto:([^"]+)/) || [])[1] || 'matt@matthewlaujh.com';
const FIELD_SLUG = 'All-Projects';
const YEAR = new Date().getFullYear();
/* a short id of the stylesheet and scripts: pages carry it, asset URLs are keyed by
   it, and site.js does a full load when a fetched page was built with another one */
const BUILD = require('crypto').createHash('sha1').update(['css/site.css', 'js/site.js', 'js/backdrops.js'].map(f => fs.readFileSync(path.join(SRC, f))).join('\n')).digest('hex').slice(0, 8);

/* ------------------------------------------------------------------ utils */
function readJSON(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function copyDir(from, to) {
	fs.mkdirSync(to, { recursive: true });
	for (const e of fs.readdirSync(from, { withFileTypes: true })) {
		const a = path.join(from, e.name), b = path.join(to, e.name);
		e.isDirectory() ? copyDir(a, b) : fs.copyFileSync(a, b);
	}
}
function url(slug) {
	if (!slug || slug === site.homepage) return RELATIVE ? 'index.html' : '/';
	return RELATIVE ? slug + '.html' : '/' + slug;
}
function asset(p) { return RELATIVE ? p.replace(/^\//, '') : p; }
function json(o) { return JSON.stringify(o).replace(/<\/script/gi, '<\\/script'); }

/* Cargo stored links as bare slugs; make them real URLs. Links to pages that
   don't exist are left as plain text (Cargo 404'd on them). */
function fixLinks(htmlStr, currentSlug) {
	return htmlStr.replace(/<a\b([^>]*?)href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (m, pre, href, post, inner) => {
		let attrs = (pre + post).replace(/\s*rel="history"/, '').replace(/\s+/g, ' ').trim();
		if (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(href)) {
			if (!bySlug[href]) return inner;
			const h = url(href);
			if (href === currentSlug && currentSlug !== site.homepage) attrs += ' aria-current="page"';
			return `<a href="${h}"${attrs ? ' ' + attrs : ''}>${inner}</a>`;
		}
		if (/^https?:\/\//.test(href) && !/rel=/.test(attrs)) attrs += ' rel="noopener"';
		return `<a href="${href}"${attrs ? ' ' + attrs : ''}>${inner}</a>`;
	});
}

/* ------------------------------------------------------------------ model */
/* the works, in nav order, with the derived fields the layout needs */
const works = nav.groups.flatMap(g => g.items.filter(i => i.href && bySlug[i.href]).map(i => {
	const p = bySlug[i.href];
	const prose = convert.prose(p.content);
	const paras = prose.split(/\n(?=<)/);
	const firstP = paras.find(x => x.startsWith('<p>')) || '';
	const context = firstP.replace(/<\/?p>/g, '');
	const body = prose.replace(firstP, '').replace(/^\s*<hr>\s*/, '').replace(/<hr>\s*$/, '');
	const title = p.title_no_html.replace(/\s*\(\d{4}(?:[–-]\d{4})?\)\s*$/, '').replace(/,\s*$/, '');
	const year = (p.title_no_html.match(/\((\d{4}(?:[–-]\d{4})?)\)/) || [])[1] || '';
	const images = p.images.map(im => Object.assign({}, im, {
		src: asset(im.src),
		video: /\.webm$/i.test(im.src),
		mp4: im.mp4 && asset(im.mp4),
		poster: im.poster && asset(im.poster),
		thumb: asset(im.thumb || im.poster || im.src)
	}));
	return { page: p, slug: p.slug, title, year, category: g.label, context, body, images, cover: images[0], meta: p.meta || {} };
}));
const workBySlug = Object.fromEntries(works.map(w => [w.slug, w]));
const years = works.map(w => parseInt(w.year, 10)).filter(Boolean);
const yearRange = Math.min(...years) + '–' + Math.max(...years);

/* ------------------------------------------------------------- fragments */
/* the hover preview wants a small still: first non-GIF image, else the GIF's poster JPG */
function hoverImage(w) {
	const still = w.images.find(im => !im.video);
	return (still || w.cover).thumb;
}
/* About: every link to a project carries that project's image, which
   setupPeek shows beside the cursor while the link is hovered */
function peekLinks(html) {
	for (const w of works) {
		const href = `href="${url(w.slug)}"`, im = w.images.find(x => !x.video) || w.cover;
		html = html.split(href).join(`${href} data-peek="${hoverImage(w)}" data-peek-w="${im.width || w.cover.width}" data-peek-h="${im.height || w.cover.height}"`);
	}
	return html;
}
/* a still for places that need one (slit-scan texture, og:image) */
function stillOf(im) { return im.video ? im.poster : im.src; }
/* <img> or a silent looping <video> for a plate */
function mediaHTML(im, attrs) {
	if (!im.video) {
		// the ≤1200px thumb serves 1x screens; the full file only when the slot needs it
		const tw = Math.round(im.width * Math.min(1, 1200 / Math.max(im.width, im.height)));
		const srcset = im.thumb && im.thumb !== im.src && tw < im.width ? ` srcset="${im.thumb} ${tw}w, ${im.src} ${im.width}w" sizes="(max-width: 800px) 100vw, 62vw"` : '';
		return `<img src="${im.src}"${srcset} width="${im.width}" height="${im.height}" alt="${esc(im.alt || '')}" decoding="async"${attrs || ''}>`;
	}
	const eager = /eager/.test(attrs || '');
	return `<video muted loop playsinline preload="${eager ? 'auto' : 'none'}"${eager ? ' autoplay' : ''} poster="${im.poster}" width="${im.width}" height="${im.height}" aria-label="${esc(im.alt || 'Video')}"><source src="${im.src}" type="video/webm"><source src="${im.mp4}" type="video/mp4"></video>`;
}
/* a silent loop needs a way to stop it: a small pill in the plate's corner */
function videoControl() {
	return `<button class="vctl" type="button" aria-label="Pause video"><svg viewBox="0 0 10 10" width="11" height="11" aria-hidden="true"><path class="pause" d="M2.5 1.5v7M7.5 1.5v7"/><path class="play" d="M3 1.5l5.5 3.5L3 8.5z"/></svg></button>`;
}

const kcls = k => k === 'art' ? ' k--art' : k === 'both' ? ' k--both' : '';
const KIND_LABEL = { art: 'Art Practice', both: 'Design and Technology, Art Practice', design: 'Design and Technology' };
/* the category dot, with its meaning for readers who cannot see it */
const kdot = k => `<i class="k${kcls(k)}" aria-hidden="true"></i><span class="visually-hidden">${KIND_LABEL[k] || KIND_LABEL.design}: </span>`;
/* the year tag, read as a separate word */
const yr = y => `<small><span class="visually-hidden">, </span>${y}</small>`;

function splitTitle(t) {
	// each letter gets its own span so the hover wave / rise can stagger
	return t.split(' ').map((word, wi) => `<span class="w">${[...word].map((c, k) => `<span class="ch" style="--d:${Math.min(360, (wi * 6 + k) * 12)}ms">${esc(c)}</span>`).join('')}</span>`).join(' ');
}

function dropdownHTML(current) {
	const groups = nav.groups.map(g => `\t\t<section>\n\t\t\t<p class="h">${g.label}</p>\n${g.items.map(it => {
		if (it.href && workBySlug[it.href]) {
			const w = workBySlug[it.href];
			return `\t\t\t<a href="${url(w.slug)}"${w.slug === current ? ' aria-current="page"' : ''}>${kdot((w.meta || {}).kind)}${esc(w.title)}${yr(w.year)}</a>`;
		}
		return `\t\t\t<span class="dead" title="Coming soon">${it.text}</span>`;
	}).join('\n')}\n\t\t</section>`).join('\n');
	return `<div class="scrim" id="scrim"></div>
	<div class="dropdown" id="dropdown" aria-label="Projects">
${groups}
		<div class="foot">
			<a href="${url(FIELD_SLUG)}"${current === FIELD_SLUG ? ' aria-current="page"' : ''}>Works in space →</a>
			<a href="${url('About')}"${current === 'About' ? ' aria-current="page"' : ''}>About</a>
		</div>
	</div>`;
}

function barHTML(page) {
	const isHome = page.slug === site.homepage || page.slug === '404';
	const w = workBySlug[page.slug];
	let mid = 'Projects', midYear = '';
	if (w) { mid = esc(w.title); midYear = w.year; }
	else if (page.slug === FIELD_SLUG) mid = 'Works in space';
	else if (page.slug === 'About') mid = 'About';
	const left = isHome
		? `<a class="site-title" href="${url(site.homepage)}">${nav.title}</a>`
		: `<a class="site-title back" href="${url(site.homepage)}" aria-label="Home"><span>←</span> <i class="nm">${nav.title}</i></a>`;
	return `<header class="bar">
		<div class="bar-left">${left}</div>
		${isHome ? '<span></span>' : `<button class="bar-title" id="bar_title" type="button" aria-expanded="false" aria-controls="dropdown"><span class="t">${mid}</span>${midYear ? ` <b>${midYear}</b>` : ''} <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" aria-hidden="true"><path d="M1 3l4 4 4-4"/></svg></button>`}
		<div class="bar-right"></div>
	</header>
	${isHome ? '' : dropdownHTML(page.slug)}`;
}

function footerHTML() {
	return `<footer class="site-footer">
		<span class="rights">© ${YEAR} Matthew Lau. All rights reserved.</span>
	</footer>`;
}

function slitHTML(image, opts) {
	const settings = Object.assign({}, home.backdrop.settings, opts && opts.settings || {});
	const cfg = { settings, image: { src: asset(image.src), width: image.width, height: image.height } };
	return `<div class="backdrop" data-backdrop="slitscan"${opts && opts.random ? ' data-random' : ''} aria-hidden="true"><script type="application/json">${json(cfg)}</script></div><div class="veil${opts && opts.light ? ' veil--light' : ''}" aria-hidden="true"></div>`;
}

/* the diffusion backdrop: one or more images, optionally random on load and
   cycled on scroll (site.js drives the cycling) */
function diffuseHTML(images, opts) {
	const settings = Object.assign({ random: false, scroll: false, strength: 0.8, speed: 1, blend: 0.01, fade: 2 }, opts && opts.settings || {});
	const cfg = { settings, images: images.map(im => ({ src: im.src, width: im.width, height: im.height })) };
	const poster = opts && opts.poster ? `<div class="poster" style="background-image:url('${opts.poster}')" aria-hidden="true"></div>` : '';
	return `<div class="backdrop" data-backdrop="diffuse" aria-hidden="true"><script type="application/json">${json(cfg)}</script></div>${poster}<div class="veil${opts && opts.light ? ' veil--light' : ''}" aria-hidden="true"></div>`;
}
/* every project's cover as a small still, for the home / field backdrop */
function coverStills() {
	return works.map(w => { const im = w.images.find(i => !i.video) || w.cover; return { src: im.thumb, width: im.width, height: im.height }; });
}

function introHTML(currentSlug) {
	const cols = convert.textColumn(home.content);
	const intro = cols[cols.length - 1];
	const html = convert.blocks(intro.html)
		.replace(/<p><a[^>]*>Click here for more about me\.<\/a><\/p>/, '')
		.replace(/<hr>\s*$/, '');
	return `<div class="prose">\n${fixLinks(html, currentSlug)}\n<p class="end" aria-hidden="true">\u2014</p>\n</div>`;
}

/* ------------------------------------------------------------------ pages */
/* one row of the home list: title, year, and the panel that opens on hover */
function itemHTML(w) {
	const m = w.meta || {};
	const facts = [['Category', w.category], ['Techniques', m.techniques], [m.client_label || 'Client', m.client]].filter(x => x[1]).map(([k, v]) => `<span class="fact"><b>${esc(k)}</b>${esc(v)}</span>`).join('');
	return `\t\t\t<div class="item"><a href="${url(w.slug)}" data-i="${works.indexOf(w)}" data-img="${hoverImage(w)}" data-title="${esc(w.title)}" data-year="${w.year}" aria-label="${esc(KIND_LABEL[m.kind] || KIND_LABEL.design)}: ${esc(w.title)}, ${w.year}">${kdot(m.kind)}<span class="tt" aria-hidden="true">${splitTitle(w.title)}<small>${w.year}</small></span></a><div class="more"><div><div class="more-in" aria-hidden="true"><img class="thumb" alt="" decoding="async" width="${w.cover.width}" height="${w.cover.height}" data-src="${hoverImage(w)}"><div class="text">${m.line ? `<p class="line">${esc(m.line)}</p>` : ''}<p class="facts">${facts}</p></div></div></div></div></div>`;
}
function homeMain() {
	const list = nav.groups.map(g => `\t\t\t<h2 class="group">${g.label}</h2>\n${g.items.map(it => {
		if (it.href && workBySlug[it.href]) return itemHTML(workBySlug[it.href]);
		return `\t\t\t<span class="dead" title="Coming soon">${splitTitle(it.text.replace(/\s*\(.*\)$/, ''))}<small>${(it.text.match(/\((.*)\)/) || [])[1] || ''}</small></span>`;
	}).join('\n')}`).join('\n');
	return `<main id="main" tabindex="-1" class="home">
		<h1 class="visually-hidden">${esc(site.title)}</h1>
		<nav class="marquee" aria-label="Projects">
			<p class="legend"><span><i class="k" aria-hidden="true"></i>Design and Technology</span><span><i class="k k--art" aria-hidden="true"></i>Art Practice</span><span><i class="k k--both" aria-hidden="true"></i>Both</span></p>
${list}
			<a class="space" href="${url(FIELD_SLUG)}">All works in space${yr(works.length)}</a>
		</nav>
		<aside class="home-aside">
			${introHTML(site.homepage)}
			<a class="more" href="${url('About')}">More about me</a>
			<p class="contact"><a href="mailto:${email}">${email}</a><br>Singapore</p>
		</aside>
	</main>`;
}

/* 404: the home page's shape, with a line in place of the list's first group
   and the newest work to go on to */
function notFoundMain() {
	const recent = works.slice().sort((a, b) => parseInt(b.year, 10) - parseInt(a.year, 10)).slice(0, 5);
	return `<main id="main" tabindex="-1" class="home notfound">
		<nav class="marquee" aria-label="Recent projects">
			<h1 class="oops">There\u2019s nothing at this address.</h1>
			<h2 class="group">Recent work</h2>
${recent.map(itemHTML).join('\n')}
			<a class="space" href="${url(FIELD_SLUG)}">All works in space${yr(works.length)}</a>
		</nav>
		<aside class="home-aside">
			<div class="prose">
<p>The page may have moved when I rebuilt the site, or the link had a typo in it. If something sent you here, I\u2019d like to know.</p>
			</div>
			<a class="more" href="${url(site.homepage)}">Back to the start</a>
			<p class="contact"><a href="mailto:${email}">${email}</a><br>Singapore</p>
		</aside>
	</main>`;
}

function projectMain(w) {
	const m = w.meta;
	const dl = [
		['Year', w.year],
		['Category', w.category],
		m.techniques && ['Techniques', esc(m.techniques)],
		m.client && [esc(m.client_label || 'Client'), esc(m.client)]
	].filter(Boolean).map(([k, v]) => `\t\t\t\t<dt>${k}</dt><dd>${v}</dd>`).join('\n');
	return `<main id="main" tabindex="-1" class="project">
		<section class="hero">
			<h1 aria-label="${esc(w.title)}, ${w.year}"><span class="tt" aria-hidden="true">${splitTitle(w.title)}<small>${w.year}</small></span></h1>
			${m.line ? `<p class="line">${esc(m.line)}</p>` : ''}
			<p class="facts"><span>${w.category}</span>${m.client ? `<span>${esc(m.client)}</span>` : ''}</p>
			<p class="scroll-cue">Scroll<i>↓</i></p>
		</section>
		<div class="body">
			<div class="text">
				<dl>
${dl}
				</dl>
				${w.context ? `<p class="context">${fixLinks(w.context, w.slug)}</p>` : ''}
				<div class="prose">
${fixLinks(w.body, w.slug)}
<p class="end" aria-hidden="true">\u2014</p>
				</div>
			</div>
			<div class="plates">
${w.images.map((im, i) => `\t\t\t\t<figure${im.video ? ' class="has-video"' : ''}>${mediaHTML(im, ` loading="${i ? 'lazy' : 'eager'}"`)}${im.video ? videoControl() : ''}${w.images.length > 1 ? `<figcaption>${i + 1} / ${w.images.length}</figcaption>` : ''}</figure>`).join('\n')}
			</div>
		</div>
	</main>`;
}

function fieldMain() {
	/* The map itself is laid out in site.js (setupField) so it fits any window:
	   one cluster per category, art drifting lower-left and design upper-right,
	   tiles nudged apart until none overlap. Here we only emit the tiles. */
	const tiles = works.map((w, i) => {
		const k = (w.meta || {}).kind || 'design';
		return `\t\t\t<a href="${url(w.slug)}" data-i="${i}" data-kind="${k}" data-cat="${esc(w.category)}" data-year="${String(w.year).slice(0, 4)}"><img src="${w.cover.thumb}" width="${w.cover.width}" height="${w.cover.height}" alt="" decoding="async" loading="${i < 10 ? 'eager' : 'lazy'}"><span class="label">${kdot(k)}${esc(w.title)}, ${w.year}</span></a>`;
	});
	const marks = nav.groups.map(g => `\t\t\t<span class="cluster" data-cat="${esc(g.label)}">${esc(g.label)}</span>`).join('\n');
	/* the timeline: one lane per category, one column per year, newest first */
	const yrs = [...new Set(works.map(w => +String(w.year).slice(0, 4)))].sort((a, b) => b - a);
	const lanes = nav.groups.map(g => `\t\t\t<div class="lane"><span class="lane-label">${esc(g.label)}</span>${yrs.map(y => `<div class="cell">${works.filter(w => w.category === g.label && +String(w.year).slice(0, 4) === y).map(w => `<a href="${url(w.slug)}" data-i="${works.indexOf(w)}" title="${esc(w.title)}">${kdot((w.meta || {}).kind)}${esc(w.title)}</a>`).join('')}</div>`).join('')}</div>`).join('\n');
	const axis = `\t\t\t<div class="axis"><span class="lane-label"></span>${yrs.map(y => `<span>${y}</span>`).join('')}</div>`;
	return `<main id="main" tabindex="-1" class="field-page">
		<h1 class="visually-hidden">Works in space</h1>
		<div class="field" id="field" data-cats="${esc(nav.groups.map(g => g.label).join('|'))}">
${marks}
${tiles.join('\n')}
		</div>
		<nav class="field-time" aria-label="Projects by year" style="--n:${yrs.length}">
${axis}
			<button class="yrs" type="button" aria-expanded="false" aria-controls="lanes">Projects by year <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" aria-hidden="true"><path d="M1 3l4 4 4-4"/></svg></button>
			<div class="lanes" id="lanes">
${lanes}
			</div>
		</nav>
		<p class="hint">Projects sit near their kind. Hover a title, or wander. Click to open.</p>
		<p class="count"><span><i class="k" aria-hidden="true"></i>Design and Technology</span><span><i class="k k--art" aria-hidden="true"></i>Art Practice</span><span><i class="k k--both" aria-hidden="true"></i>Both</span></p>
	</main>`;
}

/* each word of the ledes in its own span, so the text can arrive word by word
   (--w is the word's index: the delay grows along the paragraph) */
function words(html) {
	let w = 0;
	return html.split(/(<[^>]+>)/g).map((part, i) => i % 2 ? part
		: part.replace(/\S+/g, m => `<span class="w" style="--w:${w++}">${m}</span>`)).join('');
}

function aboutMain(page) {
	const a = readJSON(path.join(SRC, 'about.json'));
	const L = h => fixLinks(h, page.slug);
	const entry = (e, j) => `				<div class="entry${e.kind === 'art' ? ' art' : ''}" style="--j:${j}">
					<div class="dates">${e.dates}</div>
					<div class="main">
						<div class="role">${kdot(e.kind)}<span>${L(e.role)}</span></div>
						${e.org ? `<div class="org">${e.org_url ? `<a href="${e.org_url}" target="_blank" rel="noopener">${esc(e.org)}</a>` : esc(e.org)}</div>` : ''}
						${e.place ? `<div class="org place">${esc(e.place)}</div>` : ''}
						${e.note ? `<div class="note">${L(e.note)}</div>` : ''}
						${e.bullets && e.bullets.length ? `<ul>${e.bullets.map(b => `<li>${L(b)}</li>`).join('')}</ul>` : ''}
					</div>
				</div>`;
	let n = 2;
	const seq = () => ++n;   // arrival order of the cv blocks (legend 0, contact 1, ledes 2)
	const section = name => {
		const sec = a.sections.find(s => s.title === name);
		return sec ? `			<section style="--i:${seq()}">\n				<h2>${esc(sec.title)}</h2>\n${sec.entries.map(entry).join('\n')}\n			</section>` : '';
	};
	const skills = () => a.skills ? `<section class="skills" style="--i:${seq()}"><h2>Skills</h2><dl>${a.skills.map(([k, v], j) => `<div style="--j:${j}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>` : '';
	return `<main id="main" tabindex="-1" class="about">
		<h1 class="visually-hidden">${esc(page.title_no_html)}</h1>
		<p class="legend" style="--i:0"><span><i class="k" aria-hidden="true"></i>Design and Technology</span><span><i class="k k--art" aria-hidden="true"></i>Art Practice</span><span><i class="k k--both" aria-hidden="true"></i>Both</span></p>
		<div class="contact" style="--i:1">
			<a href="mailto:${a.contact.email}">${a.contact.email}</a>
			<a href="${url('Resume')}" target="_blank" rel="noopener">Resume</a>
			<a href="${url('Artist-CV')}" target="_blank" rel="noopener">Artist CV</a>
			${a.contact.github ? `<a href="${a.contact.github}" target="_blank" rel="noopener">GitHub</a>` : ''}
			${a.contact.linkedin ? `<a href="${a.contact.linkedin}" target="_blank" rel="noopener">LinkedIn</a>` : ''}
			<span>${esc(a.contact.location)}</span>
		</div>
		<div class="heads">
			<div class="lede" style="--i:2"><h2><i class="k" aria-hidden="true"></i>${esc(a.lede_title)}</h2>${words(a.lede.map(p => `<p>${p}</p>`).join('') + '<p class="end" aria-hidden="true">\u2014</p>')}</div>
			<div class="lede" style="--i:2"><h2><i class="k k--art" aria-hidden="true"></i>${esc(a.statement_title)}</h2>${words(a.statement.map(p => `<p>${p}</p>`).join('') + '<p class="end" aria-hidden="true">\u2014</p>')}</div>
		</div>
		<div class="cv">
			<div class="pair">
${section('Experience')}
${section('Education')}
			</div>
${section('Group exhibitions')}
			${skills()}
		</div>
	</main>`;
}

/* --------------------------------------------------------------- template */
/* typographic hygiene on rendered text (never inside tags or scripts):
   curly apostrophes and quotes, en dashes in year ranges and spaced hyphens,
   a thin no-break space before the year in "Title 2026" is left to CSS. */
function typo(html) {
	html = html.replace(/(<\/(?:a|i|em|b|strong)>) +([.,;:!?])/g, '$1$2');   // "...</a> ." -> "...</a>."
	return html.split(/(<script[\s\S]*?<\/script>|<[^>]+>)/g).map((part, i) => {
		if (i % 2) return part;                               // a tag or a script block
		return part
			.replace(/(\w)'(\w)/g, '$1\u2019$2')                // it's, I'm, Matthew's
			.replace(/(^|[\s(])'(?=\w)/g, '$1\u2018')            // opening single
			.replace(/'/g, '\u2019')
			.replace(/(^|[\s(])"(?=\S)/g, '$1\u201c')            // opening double
			.replace(/"/g, '\u201d')
			.replace(/\b(\d+)-(\d+)\b/g, '$1\u2013$2')             // 2021–2022, ages 18–30
			.replace(/ - /g, ' \u2013 ')                          // spaced hyphen -> en dash
			.replace(/\.\.\./g, '\u2026')
			/* no short word left hanging at a line end: one- and two-letter
			   words, articles, short conjunctions and prepositions are tied to
			   the word after them ("at\u00a0the", "from\u00a0briefs"), and a
			   spaced dash is tied to the word before it so a line never opens
			   with one */
			.replace(SHORT_WORD, '$1$2\u00a0')
			.replace(SHORT_WORD, '$1$2\u00a0')
			.replace(/ ([\u2013\u2014]) /g, '\u00a0$1 ');
	}).join('');
}
/* in text only (never inside a tag or a script): keep hyphenated compounds
   ("design-led", "Lim-Schlegel"), slashed pairs ("TCP/UDP") and date ranges
   ("May – September 2017") whole across a line end. Used on page bodies,
   never on <title> or attributes, since it adds spans. */
const MON = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const RANGE = new RegExp(`(${MON}(?: \\d{1,2})?(?: \\d{4})? [\u2013-] (?:\\d{1,2} )?(?:${MON}(?: \\d{4})?|present))`, 'g');
function keepWhole(html) {
	return html.split(/(<script[\s\S]*?<\/script>|<[^>]+>)/g).map((part, i) => i % 2 ? part : part
		.replace(/([A-Za-z0-9.]+(?:[-/][A-Za-z0-9.]+)+)/g, '<span class="nb">$1</span>')
		.replace(RANGE, '<span class="nb">$1</span>')).join('');
}
const SHORT_WORD = /(^|[\s(\u00a0])([A-Za-z]{1,2}|the|and|for|but|nor|its|our|via|from|with|into|onto)[ \t]+(?=\S|$)/g;

function render(page) {
	const isHome = page.slug === site.homepage;
	const w = workBySlug[page.slug];
	const title = typo(isHome ? site.title : `${page.title_no_html} \u2013 ${site.title}`);
	const canonical = isHome ? site.url : `${site.url}/${page.slug}`;
	const desc = typo(w && w.meta.line ? w.meta.line
		: page.slug === 'About' ? 'Who I am and what I have made: experience, education, exhibitions and skills of a creative technologist and artist working with computation and light.'
		: page.slug === FIELD_SLUG ? `Every project laid out by kind and year: experiential, computational and digital work from ${yearRange}.`
		: site.description);
	/* link previews: a 1200×630 JPEG per project (some chat apps will not show WebP) */
	const ogImage = w ? `${site.url}/img/og/${w.slug}.jpg` : `${site.url}${site.social_image}`;

	const person = { '@type': 'Person', name: 'Matthew Lau', url: site.url, jobTitle: 'Creative technologist and artist', address: { '@type': 'PostalAddress', addressLocality: 'Singapore', addressCountry: 'SG' }, email: `mailto:${email}`, alumniOf: ['New York University, Tisch School of the Arts', 'LASALLE College of the Arts'] };
	const ld = w
		? { '@context': 'https://schema.org', '@type': 'CreativeWork', name: `${w.title} (${w.year})`, url: canonical, description: desc, image: ogImage, dateCreated: String(w.year).slice(0, 4), creator: person, genre: w.category }
		: { '@context': 'https://schema.org', '@type': isHome ? 'WebSite' : 'WebPage', name: isHome ? site.title : title, url: canonical, description: desc, author: person, ...(isHome ? { publisher: person } : {}) };
	let kind, backdrop, main;
	if (isHome) { kind = 'home'; backdrop = diffuseHTML(coverStills(), { settings: { random: true, scroll: true } }); main = homeMain(); }
	else if (w) { kind = 'project'; backdrop = diffuseHTML([{ src: w.cover.video ? w.cover.poster : w.cover.thumb, width: w.cover.width, height: w.cover.height }], { light: true, poster: w.cover.video ? w.cover.poster : w.cover.thumb, settings: { strength: 0.55 } }); main = projectMain(w); }
	else if (page.slug === FIELD_SLUG) { kind = 'field'; backdrop = diffuseHTML(coverStills(), { settings: { random: true, scroll: false, strength: 0.5 } }); main = fieldMain(); }
	else if (page.slug === '404') { kind = 'home'; backdrop = diffuseHTML(coverStills(), { settings: { random: true, scroll: true } }); main = notFoundMain(); }
	else { kind = 'about'; backdrop = ''; main = peekLinks(aboutMain(page)); }

	return `<!DOCTYPE html>
<html lang="en" data-page="${kind}">
	<head>
		<meta charset="utf-8">
		<meta name="viewport" content="width=device-width, initial-scale=1">
		<meta name="robots" content="${page.slug === '404' ? 'noindex' : 'index,follow'}">
		<title>${esc(title)}</title>
		<meta name="description" content="${esc(desc)}">
		<link rel="canonical" href="${canonical}">

		<meta name="twitter:card" content="summary_large_image">
		<meta name="twitter:title" content="${esc(title)}">
		<meta name="twitter:description" content="${esc(desc)}">
		<meta name="twitter:image" content="${ogImage}">
		<meta name="twitter:image:alt" content="${esc(w ? (w.cover.alt || w.title) : site.title)}">
		<meta property="og:locale" content="en_US">
		<meta property="og:title" content="${esc(title)}">
		<meta property="og:description" content="${esc(desc)}">
		<meta property="og:url" content="${canonical}">
		<meta property="og:image" content="${ogImage}">
		<meta property="og:image:width" content="1200">
		<meta property="og:image:height" content="630">
		<meta property="og:image:alt" content="${esc(w ? (w.cover.alt || w.title) : site.title)}">
		<meta property="og:type" content="website">
		<meta property="og:site_name" content="${esc(site.title)}">
		<meta name="theme-color" content="${kind === 'about' ? '#ffffff' : '#111111'}">
		<script type="application/json" id="palettes">${json(Object.values(palettes))}</script>
		<script type="application/ld+json">${json(ld)}</script>

		<link rel="icon" id="icon_svg" href="${asset('/icons/icon-32.png')}" type="image/png" sizes="32x32">
		<link rel="icon" href="${asset(site.favicon)}" sizes="32x32">
		<link rel="apple-touch-icon" href="${asset('/icons/apple-touch-icon.png')}">
		<link rel="manifest" href="${asset('/icons/site.webmanifest')}">
		<link rel="preload" href="${asset('/fonts/AustinNewsDeck-Light.woff2')}" as="font" type="font/woff2" crossorigin>
		<link rel="preload" href="${asset('/fonts/AtlasGrotesk-Light.woff2')}" as="font" type="font/woff2" crossorigin>
		<meta name="build" content="${BUILD}">
		<link rel="stylesheet" href="${asset('/css/site.css')}?v=${BUILD}">
		<script src="${asset('/js/backdrops.js')}?v=${BUILD}" defer></script>
		<script src="${asset('/js/site.js')}?v=${BUILD}" defer></script>
	</head>
	<body>
		<a class="skip" href="#main">Skip to content</a>
		${backdrop}
${typo(`		${barHTML(page)}
		${keepWhole(main)}
		${footerHTML()}`)}
	</body>
</html>
`;
}

/* ------------------------------------------------------------ CV documents
   Two standalone documents (not under the renderer) in the old CV's layout,
   built from the same about.json as the About page: a resume for work and an
   artist CV. Links point at the live site so they survive in the PDFs, which
   scripts/cv-pdf.js prints from these pages. */
const DOCS = [
	{ slug: 'Resume', pdf: 'Matthew-Lau-Resume.pdf', name: 'Resume', role: 'Creative Technologist',
		desc: 'Resume of Matthew Lau, creative technologist in Singapore: work experience, education and skills.',
		intro: a => a.lede, body: ['Experience', 'Education'], skills: true },
	{ slug: 'Artist-CV', pdf: 'Matthew-Lau-Artist-CV.pdf', name: 'Artist CV', role: 'Artist',
		desc: 'Artist CV of Matthew Lau, an artist in Singapore making interactive light installations: statement, exhibitions and education.',
		intro: a => a.statement, body: ['Group exhibitions', 'Education'], brief: true },
];
const SEC_LABEL = { Experience: 'Experience', Education: 'Education', 'Group exhibitions': 'Group exhibitions' };
/* the month the documents were last printed: scripts/cv-pdf.js writes it
   when it reprints the PDFs, so the page and the PDF always say the same */
function cvUpdated() {
	const f = path.join(SRC, 'files', 'updated.json');
	const ym = fs.existsSync(f) ? readJSON(f).month : new Date().toISOString().slice(0, 7);
	const [y, m] = ym.split('-').map(Number);
	return { iso: ym, label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
}
function docHTML(d) {
	const a = readJSON(path.join(SRC, 'about.json'));
	const updated = cvUpdated();
	const abs = h => fixLinks(h, d.slug).replace(/href="\/([^"]*)"/g, `href="${site.url}/$1"`).replace(/href="([A-Za-z0-9-]+)\.html"/g, `href="${site.url}/$1"`);
	/* keep names and slashed pairs whole across a line end */
	const keep = keepWhole;
	const where = e => [e.org ? (e.org_url ? `<a href="${e.org_url}">${esc(e.org)}</a>` : esc(e.org)) : '', esc(e.place || '')].filter(Boolean).join(', ');
	const entry = e => `				<div class="entry rule${e.kind === 'art' ? ' art' : ''}">
					<p class="role">${keep(abs(e.role))}</p>
					<p class="org"><span>${where(e)}</span><span class="d">${e.dates}</span></p>
					${e.note && !d.brief ? `<p class="note">${keep(abs(e.note))}</p>` : ''}
					${!d.brief && e.bullets && e.bullets.length ? `<ul>${e.bullets.map(b => `<li>${keep(abs(b))}</li>`).join('')}</ul>` : ''}
				</div>`;
	const show = e => `				<div class="show rule"><p>${keep(abs(e.role))}<br><span class="at">${esc(e.org || '')}</span>${e.place ? `, <span class="at">${esc(e.place)}</span>` : ''}</p><span class="d">${e.dates}</span></div>`;
	const sec = name => {
		const s = a.sections.find(s => s.title === name);
		if (!s) return '';
		const shows = name === 'Group exhibitions';
		return `			<section${shows ? ' class="shows"' : ''}>\n				<h2>${SEC_LABEL[name]}</h2>\n${s.entries.map(shows ? show : entry).join('\n')}\n			</section>`;
	};
	const other = DOCS.find(o => o !== d);
	const host = site.url.replace(/^https?:\/\//, '');
	const bare = u => u.replace(/^https?:\/\/(www\.)?/, '');
	const title = `Matthew Lau – ${d.name}`;
	return typo(`<!DOCTYPE html>
<html lang="en">
	<head>
		<meta charset="utf-8">
		<meta name="viewport" content="width=device-width, initial-scale=1">
		<meta name="robots" content="index,follow">
		<title>${esc(title)}</title>
		<meta name="description" content="${esc(d.desc)}">
		<link rel="canonical" href="${site.url}/${d.slug}">
		<meta property="og:title" content="${esc(title)}">
		<meta property="og:description" content="${esc(d.desc)}">
		<meta property="og:url" content="${site.url}/${d.slug}">
		<meta property="og:image" content="${site.url}${site.social_image}">
		<meta property="og:type" content="profile">
		<meta property="og:site_name" content="${esc(site.title)}">
		<meta name="theme-color" content="#ececec">
		<link rel="icon" href="${asset(site.favicon)}" sizes="32x32">
		<link rel="apple-touch-icon" href="${asset('/icons/apple-touch-icon.png')}">
		<link rel="preload" href="${asset('/fonts/AustinNewsDeck-Light.woff2')}" as="font" type="font/woff2" crossorigin>
		<link rel="preload" href="${asset('/fonts/AtlasGrotesk-Light.woff2')}" as="font" type="font/woff2" crossorigin>
		<link rel="stylesheet" href="${asset('/css/cv.css')}?v=${BUILD}">
	</head>
	<body>
		<nav class="bar" aria-label="${esc(d.name)}">
			<a href="${url('About')}"><span aria-hidden="true">←</span> ${host}</a>
			<span class="r">
				<a href="${url(other.slug)}">${other.name}</a>
				<a class="dl" href="${asset('/' + d.pdf)}" download="${d.pdf}" data-stem="${d.pdf.replace(/\.pdf$/, '')}"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M6 1v7M3 5.5L6 8.5 9 5.5M1.5 10.5h9"/></svg> Download PDF</a>
			</span>
		</nav>
		<main class="sheet">
			<aside class="side">
				<h1>Matthew Lau</h1>
				<p class="what">${d.role}, ${esc(a.contact.location)}<br>Updated <time datetime="${updated.iso}">${updated.label}</time></p>
				<div class="who">${d.intro(a).map(p => `<p>${keep(abs(p))}</p>`).join('')}</div>
				<section class="contact">
					<h2>Contact</h2>
					<dl>
						<div class="rule"><dt>Email</dt><dd><a href="mailto:${a.contact.email}">${a.contact.email}</a></dd></div>
						<div class="rule"><dt>Portfolio</dt><dd><a href="${site.url}">${host}</a></dd></div>
						${!d.brief && a.contact.github ? `<div class="rule"><dt>GitHub</dt><dd><a href="${a.contact.github}">${bare(a.contact.github)}</a></dd></div>` : ''}
						${a.contact.linkedin ? `<div class="rule"><dt>LinkedIn</dt><dd><a href="${a.contact.linkedin}">${bare(a.contact.linkedin)}</a></dd></div>` : ''}
					</dl>
				</section>
				${d.skills && a.skills ? `<section class="skills">
					<h2>Skills</h2>
					<dl>${a.skills.map(([k, v]) => `<div class="rule"><dt>${esc(k)}</dt><dd>${keep(esc(v))}</dd></div>`).join('')}</dl>
				</section>` : ''}
${(d.side || []).map(sec).join('\n')}
			</aside>
			<div class="body">
${d.body.map(sec).join('\n')}
			</div>
		</main>
		<script>
			/* the downloaded file carries the day it was taken:
			   Matthew-Lau-Resume-6-November-2026.pdf */
			document.querySelectorAll('a[data-stem]').forEach(function (a) {
				a.addEventListener('click', function () {
					var d = new Date(), m = d.toLocaleDateString('en-GB', { month: 'long' });
					a.setAttribute('download', a.getAttribute('data-stem') + '-' + d.getDate() + '-' + m + '-' + d.getFullYear() + '.pdf');
				});
			});
		</script>
	</body>
</html>
`);
}

/* ------------------------------------------------------------------ build */
rmrf(OUT);
fs.mkdirSync(OUT, { recursive: true });
for (const dir of ['css', 'js', 'fonts', 'img', 'icons', 'external']) {
	if (fs.existsSync(path.join(SRC, dir))) copyDir(path.join(SRC, dir), path.join(OUT, dir));
}
fs.copyFileSync(path.join(SRC, 'favicon.ico'), path.join(OUT, 'favicon.ico'));
/* downloadable files live at the root: the CV's PDF (printed by scripts/cv-pdf.js) */
if (fs.existsSync(path.join(SRC, 'files'))) for (const f of fs.readdirSync(path.join(SRC, 'files')).filter(f => f.endsWith('.pdf'))) fs.copyFileSync(path.join(SRC, 'files', f), path.join(OUT, f));
for (const d of DOCS) fs.writeFileSync(path.join(OUT, d.slug + '.html'), docHTML(d));

let count = 0;
const all = pages.concat([{ slug: FIELD_SLUG, title_no_html: 'Works in space', content: '' }, { slug: '404', title_no_html: 'Not found', content: '' }]);
for (const page of all) {
	const html = render(page);
	if (page.slug === site.homepage) fs.writeFileSync(path.join(OUT, 'index.html'), html);
	else fs.writeFileSync(path.join(OUT, page.slug + '.html'), html);
	count++;
}

if (!RELATIVE) {
	const urls = all.filter(p => p.slug !== '404').map(p => p.slug === site.homepage ? `${site.url}/` : `${site.url}/${p.slug}`).concat(DOCS.map(d => `${site.url}/${d.slug}`));
	fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `\t<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`);
	fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${site.url}/sitemap.xml\n`);
	fs.writeFileSync(path.join(OUT, '_redirects'), `/${site.homepage}  /  301\n/Archifest-2021-Sea-of-Debris-2021  /NewWave-2021  301\n/The-LASALLE-Show-Faculty-of-Design-BA-Hons-Graduate-Exhibition  /Proximate-2022  301\n/CV  /Resume  301\n/Matthew-Lau-CV.pdf  /Matthew-Lau-Resume.pdf  301\n`);
	fs.writeFileSync(path.join(OUT, '_headers'), `/fonts/*\n  Cache-Control: public, max-age=31536000, immutable\n/img/*\n  Cache-Control: public, max-age=31536000, immutable\n/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n`);
}

console.log(`built ${count} pages -> ${path.relative(ROOT, OUT)}/`);
