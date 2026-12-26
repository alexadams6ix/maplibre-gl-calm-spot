// Real maps in real browsers. BROWSERS=chromium,firefox,webkit chooses which ones.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {after, before, describe, test} from 'node:test';
import {crc32, deflateSync} from 'node:zlib';
import * as playwright from 'playwright';

const ROOT = new URL('../', import.meta.url);

// MapLibre needs WebGL, and the machines that run these tests have no graphics card. Firefox does without one only in a real window.
const LAUNCH = {
	chromium: {args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']},
	firefox: {headless: !process.env.CI, firefoxUserPrefs: {'webgl.force-enabled': true}}
};
const TYPES = {html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', png: 'image/png'};

function png(size, colorAt) {
	const rows = Buffer.alloc(size * (3 * size + 1));
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) { rows.set(colorAt(x, y), y * (3 * size + 1) + 1 + 3 * x); }
	}
	const chunk = (name, data) => {
		const body = Buffer.concat([Buffer.from(name), data]);
		const frame = Buffer.alloc(body.length + 8);
		frame.writeUInt32BE(data.length, 0);
		body.copy(frame, 4);
		frame.writeUInt32BE(crc32(body), body.length + 4);
		return frame;
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(size, 0);
	head.writeUInt32BE(size, 4);
	head.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const CITY = [[245, 240, 230], [250, 180, 60], [40, 40, 60], [200, 210, 220], [90, 120, 60]];
const SEA = png(256, () => [12, 24, 60]);
const STREETS = png(256, (x, y) => CITY[(Math.floor(x / 5) * 7 + Math.floor(y / 7) * 3 + Math.floor((x + y) / 11)) % CITY.length]);

/** The files of this folder, and tiles: /chess/ is sea and streets by turns, /streets/ is streets everywhere, /slow/ never comes. */
async function serve() {
	const server = createServer(async (request, response) => {
		const {pathname} = new URL(request.url, 'http://localhost');
		const [, kind, x, y] = pathname.match(/^\/(chess|streets|slow)\/\d+\/(-?\d+)\/(-?\d+)\.png$/) ?? [];
		if (kind === 'slow') { return; }
		try {
			const body = kind ? (kind === 'chess' && (Number(x) + Number(y)) % 2 === 0 ? SEA : STREETS) : await readFile(new URL(`.${pathname}`, ROOT));
			response.writeHead(200, {'content-type': TYPES[pathname.split('.').pop()]});
			response.end(body);
		} catch {
			response.writeHead(404).end();
		}
	});
	await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
	return {address: `http://127.0.0.1:${server.address().port}`, close() {
		server.closeAllConnections();
		server.close();
	}};
}

const rest = page => page.evaluate(() => window.rest());
const last = page => page.evaluate(() => window.places.at(-1));
const words = page => page.locator('.maplibregl-calm-spot');
const boxOf = (page, i = 0) => words(page).nth(i).boundingBox();
const seen = page => words(page).evaluateAll(all => all.map(element => getComputedStyle(element).visibility === 'visible'));
const apart = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;

/** The contrast of the words in their worst spot, taken from a photo of the screen, with nothing borrowed from the plugin. */
async function contrastOnScreen(page) {
	const words = page.locator('.maplibregl-calm-spot').first();
	const ink = await words.evaluate(element => getComputedStyle(element).color);
	const text = await words.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const {x, y, width, height} = range.getBoundingClientRect();
		return {x, y, width, height};
	});
	const hide = await page.addStyleTag({content: '.maplibregl-calm-spot, .maplibregl-calm-spot * { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }'});
	const photo = (await page.screenshot({clip: text, animations: 'allow'})).toString('base64');
	await hide.evaluate(element => element.remove());
	return page.evaluate(async ([photo, ink]) => {
		const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${photo}`)).blob());
		const canvas = document.createElement('canvas');
		canvas.width = image.width;
		canvas.height = image.height;
		const brush = canvas.getContext('2d');
		brush.drawImage(image, 0, 0);
		const {data} = brush.getImageData(0, 0, image.width, image.height);
		const light = (red, green, blue) => [red, green, blue]
			.map(value => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
			.reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
		const own = light(...ink.match(/[\d.]+/g).slice(0, 3).map(Number));
		let worst = 21;
		for (let top = 0; top + 6 <= image.height; top += 6) {
			for (let left = 0; left + 6 <= image.width; left += 6) {
				let sum = 0;
				for (let i = 0; i < 36; i++) {
					const at = 4 * ((top + Math.floor(i / 6)) * image.width + left + i % 6);
					sum += light(data[at], data[at + 1], data[at + 2]);
				}
				const [dark, bright] = [own, sum / 36].sort((a, b) => a - b);
				worst = Math.min(worst, (bright + 0.05) / (dark + 0.05));
			}
		}
		return worst;
	}, [photo, ink]);
}

const server = await serve();
after(() => server.close());

for (const name of (process.env.BROWSERS ?? 'chromium').split(',')) { describe(name, () => inBrowser(name)); }

function inBrowser(name) {
	let browser;
	before(async () => { browser = await playwright[name].launch(LAUNCH[name]); });
	after(() => browser.close());

	/** Every test gets a page of its own, and fails when the page reports an error. */
	const on = (version, title, run) => test(`MapLibre ${version}: ${title}`, async () => {
		const page = await browser.newPage({viewport: {width: 800, height: 500}, reducedMotion: 'no-preference'});
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		await page.goto(`${server.address}/test/page.html?v=${version}`);
		await page.waitForFunction(() => window.ready);
		await run(page);
		await page.close();
		assert.deepEqual(errors, []);
	});
	const start = (page, kind, options, style) => page.evaluate(([url, options, style]) => window.start(url, options, style),
		[`${server.address}/${kind}/{z}/{x}/{y}.png`, options, style]);

	withMapLibre(5);
	withMapLibre(6);

	function withMapLibre(version) {
		on(version, 'a title finds the calm water, and stays readable while the map is dragged', async (page) => {
			await start(page, 'chess');
			await page.evaluate(() => window.words('A title<br>of two lines', {position: 'center'}));
			await rest(page);
			const calm = await last(page);
			assert.equal(calm.ink, '#fff');
			assert.equal(calm.sheet, 0);
			assert.ok(calm.busy < 0.05 && calm.contrast > 10, JSON.stringify(calm));
			assert.ok(await contrastOnScreen(page) > 10);

			const before = await boxOf(page);
			await page.mouse.move(700, 450);
			await page.mouse.down();
			for (let step = 1; step <= 6; step++) {
				await page.mouse.move(700 - 45 * step, 450 - 20 * step, {steps: 4});
				// Time for the new tiles, and for one look on a slow machine.
				await rest(page);
				const contrast = await contrastOnScreen(page);
				assert.ok(contrast >= 4.4, `${contrast} after ${step} steps`);
				const now = await boxOf(page);
				assert.ok(Math.abs(now.x - before.x) < 1.5 && Math.abs(now.y - before.y) < 1.5, 'the title moved with the map');
			}
			await page.mouse.up();
			await rest(page);
			assert.ok((await last(page)).busy < 0.05);
			assert.ok(await contrastOnScreen(page) > 10);
		});

		on(version, 'after a slow first look, the words do not wait long for the next one', async (page) => {
			await page.evaluate(() => {
				const read = CanvasRenderingContext2D.prototype.getImageData;
				let slow = true;
				CanvasRenderingContext2D.prototype.getImageData = function (...area) {
					// MapLibre reads a tiny picture of its own before.
					if (slow && area[2] > 100) {
						slow = false;
						const start = performance.now();
						while (performance.now() - start < 200) { /* a slow machine */ }
					}
					return read.apply(this, area);
				};
			});
			await start(page, 'chess');
			await page.evaluate(() => window.words('A title', {position: 'center'}));
			await rest(page);
			assert.equal((await last(page)).ink, '#fff');
		});

		on(version, 'where there is no calm place, a sheet helps', async (page) => {
			await start(page, 'streets');
			await page.evaluate(() => {
				window.map.addControl(new window.maplibregl.NavigationControl(), 'top-left');
				window.title = window.words('Streets everywhere');
			});
			await rest(page);
			const place = await last(page);
			assert.ok(place.sheet > 0.3 && place.sheet < 1, JSON.stringify(place));
			assert.ok(await contrastOnScreen(page) >= 4.5);
			// The zoom keys stand in the same corner.
			assert.ok(apart(await boxOf(page), await page.locator('.maplibregl-ctrl-group').boundingBox()));

			await page.evaluate(() => {
				window.title.options.sheet = false;
				window.title.look();
			});
			await rest(page);
			assert.equal((await last(page)).sheet, 0);
		});

		on(version, 'words step aside for a popup, a marker and a control', async (page) => {
			await start(page, 'chess');
			await page.evaluate(() => { window.title = window.words('Make way', {position: 'center'}); });
			await rest(page);
			const middle = box => [box.x + box.width / 2, box.y + box.height];
			await page.evaluate(([x, y]) => new window.maplibregl.Popup().setLngLat(window.map.unproject([x, y])).setHTML('A popup<br>with two lines').addTo(window.map), middle(await boxOf(page)));
			await rest(page);
			assert.ok(apart(await boxOf(page), await page.locator('.maplibregl-popup').boundingBox()), 'the popup is covered');
			await page.evaluate(([x, y]) => new window.maplibregl.Marker().setLngLat(window.map.unproject([x, y])).addTo(window.map), middle(await boxOf(page)));
			await rest(page);
			assert.ok(apart(await boxOf(page), await page.locator('.maplibregl-marker').boundingBox()), 'the marker is covered');
		});

		on(version, 'names go with the map, keep out of each other\'s way and are gone when their place is', async (page) => {
			await start(page, 'chess', {center: [179, 0]});
			// On the other side of the date line.
			await page.evaluate(() => {
				['First name', 'Second name', 'Third name'].forEach(name => window.words(name, {near: [-179, 0], reach: 200}));
				new window.maplibregl.Marker().setLngLat([-179, 0]).addTo(window.map);
			});
			await rest(page);
			// The centre of the map is given from -180 to 180. Its other side is the same place, one world away.
			const home = () => page.evaluate(() => window.map.project([window.map.getCenter().lng > 0 ? 181 : -179, 0]));
			const boxes = () => Promise.all([0, 1, 2].map(i => boxOf(page, i)));
			const before = await boxes();
			const from = await home();
			assert.ok(apart(before[0], before[1]) && apart(before[0], before[2]) && apart(before[1], before[2]), JSON.stringify(before));
			for (const box of before) { assert.ok(Math.hypot(box.x + box.width / 2 - from.x, box.y + box.height / 2 - from.y) < 215); }

			await page.mouse.move(700, 450);
			await page.mouse.down();
			// Small steps too: names that stand side by side should not think that they run into each other.
			for (const [x, y] of [[693, 446], [702, 455], [689, 441], [675, 437], [650, 420], [600, 400]]) {
				await page.mouse.move(x, y, {steps: 3});
				await rest(page);
				const to = await home();
				assert.ok(Math.abs(to.x - from.x - (x - 700)) < 3, 'the map was not dragged');
				(await boxes()).forEach((box, i) => {
					const [left, top] = [box.x - before[i].x - (to.x - from.x), box.y - before[i].y - (to.y - from.y)];
					assert.ok(Math.abs(left) < 1.5 && Math.abs(top) < 1.5, `name ${i + 1} did not go with the map to ${x}, ${y}, but ${left}, ${top} from there`);
				});
			}
			await page.mouse.up();
			await page.evaluate(() => window.map.jumpTo({center: [90, 0]}));
			await rest(page);
			assert.deepEqual(await seen(page), [false, false, false]);
			await page.evaluate(() => window.map.jumpTo({center: [180, 0], zoom: 5}));
			await rest(page);
			assert.deepEqual(await seen(page), [true, true, true]);
		});

		on(version, 'on a globe, a name hides behind the horizon with its place', async (page) => {
			await start(page, 'chess', {zoom: 1}, {projection: {type: 'globe'}});
			await page.evaluate(() => {
				window.words('This side', {near: [10, 10]});
				window.words('That side', {near: [170, 10]});
			});
			await rest(page);
			assert.deepEqual(await seen(page), [true, false]);
			await page.evaluate(() => window.map.jumpTo({center: [180, 0]}));
			await rest(page);
			assert.deepEqual(await seen(page), [false, true]);
		});

		on(version, 'the words find their place on a map that never rests, and on one whose tiles never come', async (page) => {
			await start(page, 'chess');
			await page.evaluate(() => {
				window.map.repaint = true;
				window.words('Restless', {position: 'center'});
			});
			await page.waitForFunction(() => window.places.at(-1)?.contrast > 10, null, {timeout: 15000});
			await page.evaluate(() => window.map.panBy([256, 0], {duration: 0}));
			await page.waitForTimeout(3000);
			assert.ok((await last(page)).contrast > 10, 'the words did not walk back to the water');
			assert.ok(await contrastOnScreen(page) > 10);

			await page.evaluate(() => window.map.remove());
			await start(page, 'slow', {}, {layers: [{id: 'paper', type: 'background', paint: {'background-color': '#fff'}}, {id: 'ground', type: 'raster', source: 'ground'}]});
			await page.evaluate(() => window.words('Alone'));
			await page.waitForFunction(() => window.places.at(-1)?.ink === '#111', null, {timeout: 15000});
			assert.deepEqual(await seen(page), [true]);
		});

		on(version, 'at rest nothing is drawn, and nothing is looked at', async (page) => {
			await start(page, 'chess');
			await page.evaluate(() => {
				window.words('A title');
				window.words('A name', {near: [5, 5]});
			});
			await rest(page);
			const count = () => page.evaluate(() => [window.frames, window.places.length]);
			const before = await count();
			await page.waitForTimeout(2500);
			assert.deepEqual(await count(), before);
		});

		on(version, 'links in the words work, and the map can be dragged through them', async (page) => {
			await start(page, 'chess');
			await page.evaluate(() => {
				window.clicks = 0;
				window.map.on('click', () => window.clicks++);
				window.words('Words with <a href="#there">a link</a> in them', {position: 'center'});
			});
			await rest(page);
			await words(page).locator('a').click();
			assert.equal(new URL(page.url()).hash, '#there');
			assert.equal(await page.evaluate(() => window.clicks), 0);
			const {x, y, height} = await boxOf(page);
			const center = () => page.evaluate(() => window.map.getCenter().lng);
			const before = await center();
			await page.mouse.move(x + 20, y + height / 2);
			await page.mouse.down();
			await page.mouse.move(x - 80, y, {steps: 5});
			await page.waitForTimeout(150);
			await page.mouse.up();
			await rest(page);
			assert.ok(await center() > before);
		});

		on(version, 'new words, another size of the map, quiet people, and nothing left behind', async (page) => {
			await page.emulateMedia({reducedMotion: 'reduce'});
			await start(page, 'chess');
			await page.evaluate(() => { window.title = window.words('Short', {position: 'bottom-right', className: 'mine'}); });
			await rest(page);
			await page.evaluate(() => window.title.setContent('Now there are many more words than before, so many that they need several lines on a narrow map'));
			await rest(page);
			assert.equal(await page.locator('.maplibregl-calm-spot.mine').evaluate(element => element.style.transitionProperty), 'none');
			await page.evaluate(() => {
				window.map.getContainer().style.width = '320px';
				window.map.resize();
			});
			await rest(page);
			const box = await boxOf(page);
			assert.ok(box.x >= 11 && box.x + box.width <= 309, JSON.stringify(box));
			await page.addStyleTag({content: '.mine { max-width: 150px; padding: 0 }'});
			assert.ok((await boxOf(page)).width <= 150, 'the style of the page has no effect');
			assert.equal(await page.locator('.mine').evaluate(element => getComputedStyle(element).paddingLeft), '0px');
			await page.evaluate(() => window.title.look());
			await rest(page);

			const left = await page.evaluate(async () => {
				const before = window.map.getContainer().querySelectorAll('*').length;
				window.title.remove();
				const count = window.places.length;
				window.map.panBy([50, 50], {duration: 0});
				await window.rest();
				return [document.querySelectorAll('.maplibregl-calm-spot').length, window.places.length - count, before - window.map.getContainer().querySelectorAll('*').length];
			});
			// The frame, its style, the box, and the element in the corner.
			assert.deepEqual(left, [0, 0, 4]);
			await page.evaluate(() => window.map.addControl(window.title));
			await rest(page);
			assert.ok(await contrastOnScreen(page) >= 4.5);
			await page.evaluate(() => window.map.remove());
			assert.equal(await words(page).count(), 0);
		});
	}
}
