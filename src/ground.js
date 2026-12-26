// The maths. Nothing in here knows about maps or pages.

/** Contrast that WCAG 2.2 asks for in normal text. */
export const ENOUGH = 4.5;

/** On a ground busier than this, words get lost between lines and names, even with a good contrast. */
const CALM = 0.25;

const linear = coded => (coded <= 0.04045 ? coded / 12.92 : ((coded + 0.055) / 1.055) ** 2.4);
const coded = light => (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({length: 256}, (_, i) => linear(i / 255));
/** Linear light, 0 to 4095, back to the coded value of the grey that is just as light. */
const GREY = Float32Array.from({length: 4096}, (_, i) => coded(i / 4095));

const mix = (red, green, blue) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
const spread = (mean, meanOfSquares) => Math.sqrt(Math.max(0, meanOfSquares - mean * mean));

/** The light of a colour given as [red, green, blue], 0 for black to 1 for white. */
export const lightOf = ([red, green, blue]) => mix(LINEAR[red], LINEAR[green], LINEAR[blue]);

/** True when words of this light need a dark sheet under them, not a light one. */
export const isLight = ink => ink > 0.18;

/** The contrast in the worst square under the words. 1 when the ground is lighter here and darker there than the ink. */
function worst(ink, darkest, lightest) {
	if (ink >= lightest) { return (ink + 0.05) / (lightest + 0.05); }
	if (ink <= darkest) { return (darkest + 0.05) / (ink + 0.05); }
	return 1;
}

function strongest(inks, darkest, lightest) {
	let best = 0;
	for (let i = 1; i < inks.length; i++) {
		if (worst(inks[i], darkest, lightest) > worst(inks[best], darkest, lightest)) { best = i; }
	}
	return best;
}

/**
 * The first and the last square at which a block may start, with the edge kept free as far as there is room for that. Squares
 * that the end of the picture cuts off do not count.
 */
function range(squares, block, edge) {
	const last = Math.max(0, Math.floor(squares) - block - edge);
	return [Math.min(edge, last), last];
}

/**
 * A picture as a grid of squares. Of each square it knows how light it is, how far its pixels stray from that, and how much
 * the colour changes from one pixel to the next.
 */
export class Ground {

	/**
	 * @param {ImageData} picture opaque pixels
	 * @param {number} side of one square, in pixels
	 */
	constructor(picture, side) {
		const {data, width, height} = picture;
		this.picture = picture;
		this.side = side;
		const cols = this.cols = Math.ceil(width / side);
		const rows = this.rows = Math.ceil(height / side);
		const cells = cols * rows;
		const counts = new Float32Array(cells);
		const greys = new Float32Array(cells);
		const greysSquared = new Float32Array(cells);
		const channels = [new Float32Array(cells), new Float32Array(cells), new Float32Array(cells)];
		const changes = new Float32Array(cells);

		for (let y = 0, i = 0; y < height; y++) {
			const line = Math.floor(y / side) * cols;
			for (let x = 0; x < width; x++, i += 4) {
				const at = line + Math.floor(x / side);
				const red = data[i];
				const green = data[i + 1];
				const blue = data[i + 2];
				const grey = GREY[Math.round(mix(LINEAR[red], LINEAR[green], LINEAR[blue]) * 4095)];
				counts[at]++;
				greys[at] += grey;
				greysSquared[at] += grey * grey;
				channels[0][at] += red;
				channels[1][at] += green;
				channels[2][at] += blue;
				if (x > 0) { changes[at] += Math.abs(red - data[i - 4]) + Math.abs(green - data[i - 3]) + Math.abs(blue - data[i - 2]); }
				if (y > 0) {
					const above = i - 4 * width;
					changes[at] += Math.abs(red - data[above]) + Math.abs(green - data[above + 1]) + Math.abs(blue - data[above + 2]);
				}
			}
		}

		// The average alone would take an edge between black and white for a harmless grey.
		this.low = new Float32Array(cells);
		this.high = new Float32Array(cells);
		for (let at = 0; at < cells; at++) {
			const count = counts[at];
			const grey = greys[at] / count;
			const stray = spread(grey, greysSquared[at] / count);
			this.low[at] = linear(Math.max(0, grey - stray));
			this.high[at] = linear(Math.min(1, grey + stray));
			for (const channel of channels) { channel[at] /= 255 * count; }
			changes[at] /= 765 * count;
		}
		this.channels = channels.map(values => this.#sums(values));
		this.channelsSquared = channels.map(values => this.#sums(values.map(value => value * value)));
		this.changes = this.#sums(changes);
	}

	/**
	 * The best place for a block.
	 *
	 * @param {object} wish
	 * @param {number} wish.cols width of the block in squares
	 * @param {number} wish.rows height of the block in squares
	 * @param {number} wish.edge squares to keep free around the edge of the picture
	 * @param {number[]} wish.inks the light of each colour the words may have
	 * @param {Uint8Array} [wish.taken] 1 for every square where something stands already
	 * @param {number[]} wish.near [col, row] the middle of the block likes to be close to
	 * @param {number} wish.pull how much it likes that
	 * @param {number} wish.reach squares it may be away from there
	 * @param {number[]} [wish.like] the colour of ground it should keep to
	 */
	best(wish) {
		const cols = Math.min(wish.cols, this.cols);
		const rows = Math.min(wish.rows, this.rows);
		const darkest = this.#extremes(this.low, cols, rows, Math.min);
		const lightest = this.#extremes(this.high, cols, rows, Math.max);
		const taken = wish.taken && this.#sums(wish.taken);
		const [firstCol, lastCol] = range(this.picture.width / this.side, cols, wish.edge);
		const [firstRow, lastRow] = range(this.picture.height / this.side, rows, wish.edge);
		let best = null;
		for (let row = firstRow; row <= lastRow; row++) {
			for (let col = firstCol; col <= lastCol; col++) {
				const at = row * this.cols + col;
				const place = this.#judge(wish, taken, col, row, cols, rows, darkest[at], lightest[at], -1);
				if (!best || place.score > best.score) { best = place; }
			}
		}
		return best;
	}

	/** The colour of the ground around one square: red, green and blue from 0 to 1. */
	color([col, row]) {
		const left = Math.max(0, Math.min(Math.floor(col) - 1, this.cols - 3));
		const top = Math.max(0, Math.min(Math.floor(row) - 1, this.rows - 3));
		const cols = Math.min(3, this.cols);
		const rows = Math.min(3, this.rows);
		return this.channels.map(sums => this.#within(sums, left, top, cols, rows) / (cols * rows));
	}

	/**
	 * What the block would look like in one given place, or in the nearest one inside the picture. Keeps to the ink asked for
	 * as long as it can be read there.
	 */
	look(wish, col, row, keepInk = -1) {
		const cols = Math.min(wish.cols, this.cols);
		const rows = Math.min(wish.rows, this.rows);
		const [firstCol, lastCol] = range(this.picture.width / this.side, cols, wish.edge);
		const [firstRow, lastRow] = range(this.picture.height / this.side, rows, wish.edge);
		const left = Math.max(firstCol, Math.min(col, lastCol));
		const top = Math.max(firstRow, Math.min(row, lastRow));
		let darkest = 1;
		let lightest = 0;
		for (let y = top; y < top + rows; y++) {
			for (let x = left; x < left + cols; x++) {
				darkest = Math.min(darkest, this.low[y * this.cols + x]);
				lightest = Math.max(lightest, this.high[y * this.cols + x]);
			}
		}
		return this.#judge(wish, wish.taken && this.#sums(wish.taken), left, top, cols, rows, darkest, lightest, keepInk);
	}

	/**
	 * How strong a flat sheet under the words has to be, black under light words and white under dark ones: 0 not at all,
	 * 255 solid. For the contrast it tries strengths on the pixels of the place itself, eight times at most.
	 */
	sheet(place, inks) {
		// Half a sheet leaves half of the unrest. As "busy" ends at 1, this alone never asks for more than three quarters of a
		// sheet: the map should still shine through.
		const calming = Math.ceil(255 * Math.max(0, 1 - CALM / place.busy));
		if (place.contrast >= ENOUGH) { return calming; }
		// Rounding to whole colour values also moves the spread of a square a little. One percent covers it.
		const aim = ENOUGH * 1.01;
		let weak = 0;
		let strong = 255;
		while (strong - weak > 1) {
			const middle = (weak + strong) >> 1;
			if (this.#underSheet(place, inks[place.ink], middle) >= aim) { strong = middle; } else { weak = middle; }
		}
		return Math.max(calming, strong);
	}

	#judge(wish, taken, col, row, cols, rows, darkest, lightest, keepInk) {
		const {inks} = wish;
		const squares = cols * rows;
		const means = this.channels.map(sums => this.#within(sums, col, row, cols, rows) / squares);
		let ink = strongest(inks, darkest, lightest);
		if (keepInk >= 0 && worst(inks[keepInk], darkest, lightest) >= ENOUGH) { ink = keepInk; }
		if (worst(inks[ink], darkest, lightest) < ENOUGH) {
			// There will be a sheet. The ink that suits most of the ground needs the quietest one: white in a dark picture, even
			// when a lamp shines in.
			const ground = mix(linear(means[0]), linear(means[1]), linear(means[2]));
			ink = keepInk >= 0 && worst(inks[keepInk], ground, ground) >= 3 ? keepInk : strongest(inks, ground, ground);
		}
		const contrast = worst(inks[ink], darkest, lightest);

		let variance = 0;
		this.channelsSquared.forEach((sums, i) => {
			variance += Math.max(0, this.#within(sums, col, row, cols, rows) / squares - means[i] ** 2);
		});
		// 0 for a flat sea, 1 for the middle of a city.
		const busy = Math.min(1, 5 * this.#within(this.changes, col, row, cols, rows) / squares + 2.5 * Math.sqrt(variance / 3));

		// Readable comes first. Then a calm ground counts for more than contrast nobody needs.
		let score = (contrast >= ENOUGH ? 1 : 0) + 0.3 * Math.min(contrast, 7) / 7 + 0.7 * (1 - busy);
		// The share of the block that would cover something.
		const covers = taken ? this.#within(taken, col, row, cols, rows) / squares : 0;
		if (covers) { score -= 1 + 4 * covers; }
		if (wish.like) { score -= 1.2 * Math.hypot(...means.map((mean, i) => mean - wish.like[i])); }
		const away = Math.hypot(col + cols / 2 - wish.near[0], row + rows / 2 - wish.near[1]);
		const share = away / Math.hypot(this.cols, this.rows);
		score -= wish.pull * share + (away > wish.reach ? 5 + 10 * share : 0);
		return {col, row, cols, rows, ink, contrast, busy, covers, score};
	}

	#underSheet({col, row, cols, rows}, ink, strength) {
		const {picture: {data, width, height}, side} = this;
		// Browsers round in different ways. This takes the way that is worse for the words.
		const under = Float32Array.from({length: 256}, (_, i) => LINEAR[isLight(ink) ?
			Math.ceil(i * (255 - strength) / 255) :
			Math.floor((i * (255 - strength) + 255 * strength) / 255)]);
		let contrast = 21;
		for (let r = row; r < row + rows; r++) {
			for (let c = col; c < col + cols; c++) {
				let greys = 0;
				let greysSquared = 0;
				let count = 0;
				for (let y = r * side; y < Math.min(height, (r + 1) * side); y++) {
					for (let x = c * side; x < Math.min(width, (c + 1) * side); x++) {
						const i = 4 * (y * width + x);
						const grey = GREY[Math.round(mix(under[data[i]], under[data[i + 1]], under[data[i + 2]]) * 4095)];
						greys += grey;
						greysSquared += grey * grey;
						count++;
					}
				}
				const grey = greys / count;
				const stray = spread(grey, greysSquared / count);
				contrast = Math.min(contrast, worst(ink, linear(Math.max(0, grey - stray)), linear(Math.min(1, grey + stray))));
			}
		}
		return contrast;
	}

	/** For every square: the smallest or largest value in the block that starts there. */
	#extremes(values, cols, rows, pick) {
		const along = new Float32Array(values.length);
		const result = new Float32Array(values.length);
		for (let row = 0; row < this.rows; row++) {
			for (let col = 0; col <= this.cols - cols; col++) {
				const at = row * this.cols + col;
				let value = values[at];
				for (let i = 1; i < cols; i++) { value = pick(value, values[at + i]); }
				along[at] = value;
			}
		}
		for (let row = 0; row <= this.rows - rows; row++) {
			for (let col = 0; col <= this.cols - cols; col++) {
				const at = row * this.cols + col;
				let value = along[at];
				for (let i = 1; i < rows; i++) { value = pick(value, along[at + i * this.cols]); }
				result[at] = value;
			}
		}
		return result;
	}

	/** Sums from the top left corner, so that the sum of any block takes four reads. */
	#sums(values) {
		const line = this.cols + 1;
		const sums = new Float64Array(line * (this.rows + 1));
		for (let row = 0; row < this.rows; row++) {
			let along = 0;
			for (let col = 0; col < this.cols; col++) {
				along += values[row * this.cols + col];
				sums[(row + 1) * line + col + 1] = sums[row * line + col + 1] + along;
			}
		}
		return sums;
	}

	#within(sums, col, row, cols, rows) {
		const line = this.cols + 1;
		const top = row * line;
		const bottom = (row + rows) * line;
		return sums[bottom + col + cols] - sums[bottom + col] - sums[top + col + cols] + sums[top + col];
	}
}
