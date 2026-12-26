import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ENOUGH, Ground, lightOf} from '../src/ground.js';

const WHITE = lightOf([255, 255, 255]);
const BLACK = lightOf([17, 17, 17]);
const INKS = [BLACK, WHITE];

/** Always the same numbers, so that a failure can be repeated. */
function dice(seed) {
	return () => {
		seed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		seed ^= seed + Math.imul(seed ^ (seed >>> 7), 61 | seed);
		return ((seed ^ (seed >>> 14)) >>> 0) / 4294967296;
	};
}

function paint(width, height, colorAt) {
	const data = new Uint8ClampedArray(4 * width * height).fill(255);
	for (let i = 0; i < width * height; i++) { data.set(colorAt(i % width, Math.floor(i / width)), 4 * i); }
	return {data, width, height};
}

/** Flat fields, slopes, stripes and noise next to each other. */
function patchwork(random, width = 72, height = 54) {
	const patches = Array.from({length: 12}, () => ({
		color: [random() * 255, random() * 255, random() * 255],
		slope: random() < 0.4 ? random() * 6 : 0,
		stripes: random() < 0.4 ? random() * 200 : 0,
		noise: random() < 0.4 ? random() * 120 : 0
	}));
	return paint(width, height, (x, y) => {
		const {color, slope, stripes, noise} = patches[Math.floor(y / 18) * 4 + Math.floor(x / 18)];
		const more = slope * (x % 18) + (x % 3 ? 0 : stripes) + (random() - 0.5) * noise;
		return color.map(value => Math.max(0, Math.min(255, Math.round(value + more))));
	});
}

const wish = (more = {}) => ({cols: 5, rows: 3, edge: 0, inks: INKS, near: [0, 0], pull: 0.35, reach: Infinity, ...more});
const flat = color => new Ground(paint(24, 24, () => color), 3);
const close = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('the contrast is the one of WCAG 2.2', () => {
	close(flat([255, 255, 255]).look(wish({inks: [lightOf([0, 0, 0])]}), 0, 0).contrast, 21, 0.02);
	close(flat([118, 118, 118]).look(wish({inks: [WHITE]}), 0, 0).contrast, 4.54, 0.02);
	close(flat([0, 0, 255]).look(wish({inks: [WHITE]}), 0, 0).contrast, 8.59, 0.04);
});

test('the contrast is taken in the worst square, from the pixels', () => {
	const linear = value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
	const coded = light => (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
	const random = dice(7);
	for (let round = 0; round < 40; round++) {
		const picture = patchwork(random);
		const {contrast} = new Ground(picture, 3).look(wish({inks: [WHITE]}), 4, 5);
		let expected = 21;
		for (let row = 5; row < 8; row++) {
			for (let col = 4; col < 9; col++) {
				const greys = [];
				for (let i = 0; i < 9; i++) {
					const at = 4 * ((row * 3 + Math.floor(i / 3)) * picture.width + col * 3 + i % 3);
					const [red, green, blue] = [0, 1, 2].map(channel => linear(picture.data[at + channel] / 255));
					greys.push(coded(0.2126 * red + 0.7152 * green + 0.0722 * blue));
				}
				const mean = greys.reduce((sum, grey) => sum + grey) / 9;
				const stray = Math.sqrt(greys.reduce((sum, grey) => sum + (grey - mean) ** 2, 0) / 9);
				expected = Math.min(expected, 1.05 / (linear(Math.min(1, mean + stray)) + 0.05));
			}
		}
		close(contrast, expected, 0.05);
	}
});

test('the quick search is as good as trying every place', () => {
	const random = dice(11);
	for (let round = 0; round < 60; round++) {
		const ground = new Ground(patchwork(random), 3);
		const asked = wish({cols: 1 + Math.floor(random() * 9), rows: 1 + Math.floor(random() * 6), near: [random() * 24, random() * 18], reach: random() < 0.5 ? 6 : Infinity});
		asked.taken = new Uint8Array(ground.cols * ground.rows).map(() => (random() < 0.05 ? 1 : 0));
		if (random() < 0.5) { asked.like = ground.color(asked.near); }
		let best = -Infinity;
		for (let row = 0; row <= ground.rows - asked.rows; row++) {
			for (let col = 0; col <= ground.cols - asked.cols; col++) { best = Math.max(best, ground.look(asked, col, row).score); }
		}
		close(ground.best(asked).score, best, 1e-9);
	}
});

test('a sheet makes the words readable, and is no stronger than it must be', () => {
	const random = dice(23);
	const covered = (picture, ink, strength) => {
		const shade = ink === WHITE ? 0 : 255;
		return {...picture, data: picture.data.map((value, i) => (i % 4 === 3 ? 255 : Math.round((value * (255 - strength) + shade * strength) / 255)))};
	};
	let needed = 0;
	for (let round = 0; round < 400; round++) {
		const picture = patchwork(random);
		const ground = new Ground(picture, 3);
		const place = ground.look(wish(), Math.floor(random() * 19), Math.floor(random() * 15));
		const strength = ground.sheet(place, INKS);
		const under = by => new Ground(covered(picture, INKS[place.ink], by), 3).look(wish({inks: [INKS[place.ink]]}), place.col, place.row);
		assert.ok(under(strength).contrast >= ENOUGH, `${under(strength).contrast} with a sheet of ${strength}`);
		assert.ok(under(strength).busy <= 0.26 || (place.busy === 1 && strength >= 191), `still ${under(strength).busy} busy with a sheet of ${strength}`);
		if (strength > 8) {
			needed++;
			const less = under(strength - 8);
			assert.ok(less.contrast < ENOUGH || less.busy > 0.24, `a sheet of ${strength - 8} would have done`);
		}
	}
	assert.ok(needed > 100, `only ${needed} places needed a sheet`);
});

test('a sheet for black beside white is good on black and on white', () => {
	const ground = new Ground(paint(16, 16, (x, y) => ((x + y) % 2 ? [0, 0, 0] : [255, 255, 255])), 2);
	const place = ground.best(wish());
	const strength = ground.sheet(place, INKS);
	const shade = place.ink === 1 ? 0 : 255;
	for (const value of [0, 255]) {
		const under = Math.round((value * (255 - strength) + shade * strength) / 255);
		assert.ok(flat([under, under, under]).look(wish({inks: [INKS[place.ink]]}), 0, 0).contrast >= ENOUGH);
	}
});

test('the edge stays free on every side, also where the last square is cut off', () => {
	const ground = new Ground(paint(50, 40, () => [20, 60, 120]), 6);
	for (const near of [[0, 0], [9, 7], [9, 0], [0, 7], [4, 3]]) {
		const asked = wish({cols: 3, rows: 2, edge: 1, near});
		for (const {col, row} of [ground.best(asked), ground.look(asked, ...near), ground.look(asked, -5, 40)]) {
			assert.ok(col >= 1 && row >= 1 && (col + 3) * 6 <= 44 && (row + 2) * 6 <= 34, `${col}, ${row}`);
		}
	}
	// No room for an edge, and none for the block.
	for (const more of [{cols: 8, edge: 3}, {cols: 30, rows: 30}]) { assert.equal(ground.best(wish(more)).col, 0); }
});

test('words keep away from what stands there, stay within reach, and names keep to their ground', () => {
	const sea = new Ground(paint(72, 54, () => [20, 60, 120]), 3);
	const taken = new Uint8Array(sea.cols * sea.rows);
	for (let row = 0; row < 6; row++) { taken.fill(1, row * sea.cols, row * sea.cols + 10); }
	const beside = sea.best(wish({taken}));
	assert.ok(beside.col >= 10 || beside.row >= 6);

	// The right half is flat, the left half is full of stripes. Without a limit the words go to the right.
	const halves = new Ground(paint(72, 54, (x, y) => (x < 36 && y % 3 === 0 ? [230, 230, 230] : [20, 60, 120])), 3);
	assert.ok(halves.best(wish()).col >= 12);
	const held = halves.best(wish({reach: 5, near: [4, 9]}));
	assert.ok(Math.hypot(held.col + 2.5 - 4, held.row + 1.5 - 9) <= 5);

	// A lake with waves in a calm green field: the name of the lake stays in the lake.
	const lake = new Ground(paint(72, 54, (x, y) => (Math.hypot(x - 24, y - 27) < 18 ? [30, 80, y % 4 ? 150 : 175] : [150, 190, 110])), 3);
	const {col, row} = lake.best(wish({near: [8, 9], like: lake.color([8, 9])}));
	assert.ok(Math.hypot(3 * (col + 2.5) - 24, 3 * (row + 1.5) - 27) < 10);
});
