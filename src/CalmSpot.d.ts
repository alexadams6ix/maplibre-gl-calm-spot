import type {IControl, LngLatLike, Map} from 'maplibre-gl';

export interface CalmSpotOptions {
	/** Colours the words may take. Default: `['#111', '#fff']`. */
	inks?: string[];
	/** The part of the view a title likes. Default: `'top-left'`. */
	position?: 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right';
	/** The place on the earth that a name belongs to. Used instead of `position`. */
	near?: LngLatLike | null;
	/** How strongly the words hold to `position` or `near`: 0 not at all, 1 hardly ever elsewhere. Default: 0.35. */
	pull?: number;
	/** Pixels the middle of the words may be away from there. Default: no limit. */
	reach?: number;
	/** Pixels to keep free at the edge of the map. Default: 12. */
	margin?: number;
	/** Put a see-through sheet under the words where the ground is too restless without it. Default: true. */
	sheet?: boolean;
	/** CSS selector of everything in the map that the words must not cover. Default: markers, popups and controls. */
	avoid?: string;
	/** Added to the class `maplibregl-calm-spot`. */
	className?: string;
}

/** What the event `place` tells in its `detail`. */
export interface CalmSpotPlace {
	/** Left edge of the words in pixels of the view. */
	x: number;
	/** Upper edge of the words in pixels of the view. */
	y: number;
	/** The colour from `inks` that was taken. */
	ink: string;
	/** Strength of the sheet, 0 to 1. */
	sheet: number;
	/** Contrast in the worst spot under the words, before the sheet. */
	contrast: number;
	/** 0 for a flat ground, 1 for the middle of a city. */
	busy: number;
}

/** Words on a map that look for a calm place, and for the colour that can be read there. */
export class CalmSpot extends EventTarget implements IControl {
	constructor(content: string | HTMLElement, options?: CalmSpotOptions);
	options: CalmSpotOptions;
	addTo(map: Map): this;
	remove(): this;
	/** The element that holds the words, once they have been on a map. */
	getElement(): HTMLElement | undefined;
	/** New words. They look for their place in the next frame. */
	setContent(content: string | HTMLElement): this;
	/** Looks at the map again. Needed only after a change that MapLibre does not tell about, such as a marker that was moved. */
	look(): this;
	/** Called by the map. */
	onAdd(map: Map): HTMLElement;
	/** Called by the map. */
	onRemove(map: Map): void;
	addEventListener(type: 'place', listener: (event: CustomEvent<CalmSpotPlace>) => void, options?: boolean | AddEventListenerOptions): void;
	addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
}
