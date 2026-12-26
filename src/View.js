import {Ground} from './ground.js';

/** Milliseconds between two looks at a map that changes. */
const PAUSE = 120;

/** Milliseconds that the words wait for the last tiles after a move, and between two walks on a map that never rests. */
const PATIENCE = 1000;

/** Longest side of the picture taken of the map. Enough to tell a road from a field, small enough for several looks a second. */
const LONGEST = 480;

const views = new WeakMap();

/** One for each map, however many words stand on it. It takes the pictures, and knows when the words may walk. */
export class View {

	static of(map) {
		if (!views.has(map)) { views.set(map, new View(map)); }
		return views.get(map);
	}

	constructor(map) {
		this.map = map;
		this.spots = new Set();
		this._next = this._walked = 0;
		this._events = {
			render: () => this._drawn(),
			idle: () => this._rests(),
			move: () => {
				this._own = false;
				this.spots.forEach(spot => spot._follow());
			},
			moveend: () => {
				this._walked = performance.now();
				this.soon(PATIENCE);
			},
			sourcedata: ({tile}) => { if (tile) { this._own = false; } }
		};
		// MapLibre does not tell the map about new markers and popups.
		this._watcher = new MutationObserver(() => this.soon());
	}

	add(spot) {
		if (!this.spots.size) {
			for (const [name, act] of Object.entries(this._events)) { this.map.on(name, act); }
			this._watcher.observe(this.map.getContainer(), {childList: true});
			this._watcher.observe(this.map.getCanvasContainer(), {childList: true});
		}
		this.spots.add(spot);
		this.ask();
	}

	remove(spot) {
		this.spots.delete(spot);
		if (this.spots.size) {
			this.soon();
			return;
		}
		for (const [name, act] of Object.entries(this._events)) { this.map.off(name, act); }
		this._watcher.disconnect();
		clearTimeout(this._timer);
		clearTimeout(this._late);
	}

	/** All words look around in the next frame. */
	ask() {
		clearTimeout(this._timer);
		this._asked = true;
		this._again();
	}

	/** The same, but not at once. */
	soon(wait = PAUSE) {
		clearTimeout(this._timer);
		this._timer = setTimeout(() => this.ask(), wait);
	}

	/** Has the map drawn once more. Nobody may ask for more because of the frames that follow, or it would never end. */
	_again() {
		this._own = true;
		this.map.triggerRepaint();
	}

	/** The squares of the map for letters of this size. */
	ground(letters) {
		const {picture, scale} = this._photo;
		// Three squares to the height of a line.
		const side = Math.max(2, Math.round(letters / 3 * scale));
		if (!this._grounds.has(side)) { this._grounds.set(side, new Ground(picture, side)); }
		return {ground: this._grounds.get(side), step: side / scale};
	}

	_drawn() {
		this._looked = false;
		clearTimeout(this._late);
		const now = performance.now();
		const walk = !this.map.isMoving() && (this._asked || now - this._walked > PATIENCE);
		if (walk || now >= this._next) {
			this._look(walk);
		} else if (!this._own) {
			// This can be the last frame for a while: somebody holds the map still, or the tiles take their time.
			this._late = setTimeout(() => this._again(), this._next - now);
		}
	}

	/** The map has come to rest and all tiles are there. MapLibre says so in the last frame, whose picture can still be read. */
	_rests() {
		const wait = this._next - performance.now();
		if (this._looked) {
			// Seen already, in this very frame.
		} else if (wait > 0 && !this._own) {
			this.soon(wait);
		} else {
			this._look(true);
		}
		this._own = false;
	}

	_look(walk) {
		const start = performance.now();
		const canvas = this.map.getCanvas();
		if (!canvas.clientWidth || !canvas.clientHeight) { return; }
		if (walk) {
			clearTimeout(this._timer);
			this._asked = false;
			this._looked = true;
			this._walked = start;
		}
		this._photo = this._photograph(canvas);
		this._grounds = new Map();
		for (const spot of this.spots) { spot._look(walk); }
		this._photo = this._grounds = null;
		// Never more than a tenth of the time. But on a slow machine nobody should have to wait long for readable words.
		const now = performance.now();
		this._next = now + Math.min(PATIENCE / 2, Math.max(PAUSE, 10 * (now - start)));
	}

	/** Works only while a frame is being drawn. Right after it WebGL throws its picture away. */
	_photograph(canvas) {
		const {clientWidth, clientHeight} = canvas;
		const scale = Math.min(1, LONGEST / Math.max(clientWidth, clientHeight));
		const small = this._small ??= document.createElement('canvas');
		small.width = Math.max(1, Math.round(clientWidth * scale));
		small.height = Math.max(1, Math.round(clientHeight * scale));
		const brush = small.getContext('2d', {willReadFrequently: true});
		// White, in case the page behind the map shines through.
		for (const color of ['#fff', getComputedStyle(this.map.getContainer()).backgroundColor]) {
			brush.fillStyle = color;
			brush.fillRect(0, 0, small.width, small.height);
		}
		brush.drawImage(canvas, 0, 0, small.width, small.height);
		return {picture: brush.getImageData(0, 0, small.width, small.height), scale};
	}
}
