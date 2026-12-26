import {isLight, lightOf} from './ground.js';
import {View} from './View.js';

/** How much better a new place has to be before the words walk there. Keeps them from wandering about. */
const PATIENCE = 0.1;

/** In :where(), so that any rule of the page is stronger. */
const LOOKS = `:where(.maplibregl-calm-spot) {
	box-sizing: border-box; padding: .4em .6em; border-radius: .3em;
	-webkit-print-color-adjust: exact; print-color-adjust: exact;
}`;

const DEFAULTS = {
	inks: ['#111', '#fff'],
	position: 'top-left',
	near: null,
	pull: 0.35,
	reach: Infinity,
	margin: 12,
	sheet: true,
	avoid: '.maplibregl-marker, .maplibregl-popup, .maplibregl-ctrl',
	className: ''
};

/** Words on a map that look for a calm place, and for the colour that can be read there. */
export class CalmSpot extends EventTarget {

	/**
	 * @param {string | HTMLElement} content
	 * @param {object} [options]
	 */
	constructor(content, options) {
		super();
		this.options = {...DEFAULTS, ...options};
		this._content = content;
	}

	addTo(map) {
		this.remove();
		map.addControl(this);
		return this;
	}

	remove() {
		this._view?.map.removeControl(this);
		return this;
	}

	/** Called by the map, as for every control. */
	onAdd(map) {
		if (!this._box) { this._build(); }
		this._view = View.of(map);
		// Above the markers, below popups and controls, and in the order in which they came.
		const last = [...this._view.spots].at(-1);
		(last?._frame ?? map.getCanvasContainer()).after(this._frame);
		this._view.add(this);
		// The map wants an element for one of its corners. This one takes no room there.
		this._stub = document.createElement('div');
		return this._stub;
	}

	/** Called by the map. */
	onRemove() {
		this._view.remove(this);
		this._view = null;
		this._stub.remove();
		this._frame.remove();
		this._hide();
	}

	getElement() {
		return this._box;
	}

	/** New words. They look for their place in the next frame. */
	setContent(content) {
		this._content = content;
		if (this._box) { this._fill(); }
		return this.look();
	}

	/** Looks at the map again. Needed only after a change that MapLibre does not tell about, such as a marker that was moved. */
	look() {
		this._view?.ask();
		return this;
	}

	_build() {
		// The frame is as wide as the words may be, the box walks about in it.
		this._frame = document.createElement('div');
		this._frame.style.cssText = 'position: absolute; left: 0; top: 0; height: 0; pointer-events: none';
		const style = document.createElement('style');
		style.textContent = LOOKS;
		this._box = document.createElement('div');
		this._box.className = `maplibregl-calm-spot ${this.options.className}`.trim();
		this._box.style.cssText = 'position: absolute; left: 0; top: 0; visibility: hidden';
		this._frame.append(style, this._box);
		this._lights = this.options.inks.map(ink => lightOf(readColor(ink)));
		this._fill();
	}

	_fill() {
		if (this._content instanceof HTMLElement) {
			this._box.replaceChildren(this._content);
		} else {
			this._box.innerHTML = this._content ?? '';
		}
		// The map can be dragged through the words, but links in them work.
		for (const control of this._box.querySelectorAll('a, button, input, select, textarea, summary')) { control.style.pointerEvents = 'auto'; }
	}

	_hide() {
		this._box.style.visibility = 'hidden';
		this._place = null;
	}

	/** While the map moves, a name goes with its place. A title keeps its place on the screen. */
	_follow() {
		if (!this._place || !this.options.near) { return; }
		const home = placeOnScreen(this._view.map, this.options.near);
		if (!home) {
			this._hide();
			return;
		}
		this._place.x = home.x + this._place.fromX;
		this._place.y = home.y + this._place.fromY;
		this._box.style.transition = 'none';
		this._box.style.transform = `translate(${this._place.x}px, ${this._place.y}px)`;
	}

	/** Finds the best place, or, as long as the words must not walk, the best ink where they are. A name that has run into others hops. */
	_look(walk) {
		const view = this._see(walk);
		if (!view) { return; }
		const {ground, wish} = view;
		const here = this._place && this._here(view);
		if (here && !walk && (this.options.near ? here.covers < 0.1 : here.inside)) {
			this._paint(view, here);
			return;
		}
		const best = ground.best(wish);
		const good = here?.inside && walk && !this._place.hasty && here.score + PATIENCE >= best.score;
		if (good) { this._paint(view, here); } else { this._stand(view, best, !walk); }
	}

	/** What the ground is like where the words are. They are no longer inside when the map has become smaller, or has moved on with a name. */
	_here({ground, step, wish, others}) {
		const {_place: {x, y, ink}, _box: {offsetWidth, offsetHeight}} = this;
		// A name can stand between the squares. They have moved then, and not the ground under it, so the better block counts.
		const around = place => [...new Set([Math.floor(place / step + 0.01), Math.ceil(place / step - 0.01)])];
		const blocks = around(x).flatMap(col => around(y).map((row) => {
			const block = ground.look({...wish, taken: null}, col, row, ink);
			return {...block, inside: block.col === col && block.row === row};
		}));
		const here = blocks.reduce((a, b) => ((b.inside - a.inside || b.score - a.score) > 0 ? b : a));
		// Measured in pixels. In squares, two names side by side would seem to touch as soon as the map moves them by half a square.
		const shared = (from, size, left, width) => Math.max(0, Math.min(from + size, left + width) - Math.max(from, left));
		const pixels = others.map(([left, top, width, height]) => shared(x, offsetWidth, left, width) * shared(y, offsetHeight, top, height));
		const covers = pixels.reduce((sum, part) => sum + part, 0) / (offsetWidth * offsetHeight);
		if (covers > 0.02) { here.score -= 1 + 4 * covers; }
		return {...here, covers};
	}

	/** The ground as it is now, and what the words want from it. Null when there is nothing to show. */
	_see(walk) {
		const {options: {position, near, margin, pull, reach}, _box: box, _view: view} = this;
		const {clientWidth: width, clientHeight: height} = view.map.getCanvas();
		const home = near ? placeOnScreen(view.map, near) : {
			x: position.includes('left') ? 0 : position.includes('right') ? width : width / 2,
			y: position.includes('top') ? 0 : position.includes('bottom') ? height : height / 2
		};
		if (!home) { this._hide(); }
		if (!home || !box.offsetWidth) { return null; }

		const {ground, step} = view.ground(parseFloat(getComputedStyle(box).fontSize));
		const edge = Math.ceil(margin / step);
		// The words can be as wide as the squares between the edges, and no wider.
		this._frame.style.width = `${Math.floor(Math.max(0, Math.floor(width / step) - 2 * edge) * step)}px`;
		const square = [home.x / step, home.y / step];
		const others = this._others(walk);
		return {ground, step, home, others, wish: {
			cols: Math.ceil(box.offsetWidth / step),
			rows: Math.ceil(box.offsetHeight / step),
			edge,
			inks: this._lights,
			taken: squaresOf(others, ground, step),
			near: square,
			pull,
			reach: reach / step,
			// The name of a sea keeps to the water.
			like: near ? ground.color(square) : null
		}};
	}

	/** Everything the words should not cover, as [x, y, width, height] in the view. */
	_others(walk) {
		const {map, spots} = this._view;
		const canvas = map.getCanvas();
		const view = canvas.getBoundingClientRect();
		const zoom = view.width / canvas.clientWidth;
		const elements = this.options.avoid ? [...map.getContainer().querySelectorAll(this.options.avoid)] : [];
		const boxes = elements.map((element) => {
			const {left, top, width, height} = element.getBoundingClientRect();
			return [left - view.left, top - view.top, width, height].map(value => value / zoom);
		});
		// Others of its kind count where they are going, not where they are on the way. Those in a hasty place look for a new one now.
		for (const {_place: place, _box: box} of spots) {
			if (place && place !== this._place && !(walk && place.hasty)) { boxes.push([place.x, place.y, box.offsetWidth, box.offsetHeight]); }
		}
		return boxes;
	}

	/** A name that has found its place during a move stands wherever there was room. It may leave from there without a good reason. */
	_stand(view, place, hasty) {
		const {step, home} = view;
		const walks = this._place && !hasty && !matchMedia('(prefers-reduced-motion: reduce)').matches;
		const x = place.col * step;
		const y = place.row * step;
		this._place = {x, y, fromX: x - home.x, fromY: y - home.y, hasty};
		this._box.style.transition = walks ? 'transform .4s ease' : 'none';
		this._box.style.transform = `translate(${x}px, ${y}px)`;
		this._paint(view, place);
	}

	_paint({ground}, place) {
		const {options: {inks, sheet}, _lights: lights} = this;
		const {ink, contrast, busy} = place;
		const strength = sheet ? ground.sheet(place, lights) / 255 : 0;
		const shade = isLight(lights[ink]) ? 0 : 255;
		this._place.ink = ink;
		this._box.style.visibility = '';
		this._box.style.color = inks[ink];
		this._box.style.backgroundColor = `rgba(${shade}, ${shade}, ${shade}, ${strength})`;
		const {x, y} = this._place;
		this.dispatchEvent(new CustomEvent('place', {detail: {x, y, ink: inks[ink], sheet: strength, contrast, busy}}));
	}
}

/** Where a place stands in the view. Null when it is outside, close to the horizon or behind it. */
function placeOnScreen(map, place) {
	const [own, lat] = Array.isArray(place) ? place : [place.lng ?? place.lon, place.lat];
	const center = map.getCenter();
	// The nearest one, where a flat map shows the world more than once.
	const lng = own + 360 * Math.round((center.lng - own) / 360);
	const {x, y} = map.project([lng, lat]);
	const {clientWidth, clientHeight} = map.getCanvas();
	if (!(x >= 0 && y >= 0 && x <= clientWidth && y <= clientHeight)) { return null; }
	return facing(map, lng, lat) < facing(map, center.lng, center.lat) / 2 ? null : {x, y};
}

/** How the ground of a place is seen: 1 from right above, 0 from the side, less than 0 from below, through the earth. */
function facing(map, lng, lat) {
	// Two steps of about 20 pixels from there, one to the east and one towards the equator, where there is always room.
	const step = 20 * 360 / 512 / 2 ** map.getZoom();
	const inward = lat > 0 ? -step : step;
	const here = map.project([lng, lat]);
	const east = map.project([lng + step / Math.max(0.01, Math.cos(lat * Math.PI / 180)), lat]);
	const other = map.project([lng, lat + inward]);
	const [ax, ay, bx, by] = [east.x - here.x, east.y - here.y, other.x - here.x, other.y - here.y];
	return -2 * Math.sign(inward) * (ax * by - ay * bx) / (ax * ax + ay * ay + bx * bx + by * by);
}

/** 1 for every square that one of the boxes touches. */
function squaresOf(boxes, {cols, rows}, step) {
	const taken = new Uint8Array(cols * rows);
	for (const [x, y, width, height] of boxes) {
		const left = Math.min(cols, Math.max(0, Math.floor(x / step)));
		const right = Math.max(left, Math.min(cols, Math.ceil((x + width) / step)));
		const bottom = Math.min(rows, Math.ceil((y + height) / step));
		for (let row = Math.max(0, Math.floor(y / step)); row < bottom; row++) { taken.fill(1, row * cols + left, row * cols + right); }
	}
	return taken;
}

function readColor(color) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 1;
	const brush = canvas.getContext('2d');
	brush.fillStyle = color;
	brush.fillRect(0, 0, 1, 1);
	return brush.getImageData(0, 0, 1, 1).data;
}
