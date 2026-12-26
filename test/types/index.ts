import {type LngLat, type Map} from 'maplibre-gl';
import {CalmSpot, type CalmSpotPlace} from 'maplibre-gl-calm-spot';

declare const map: Map;
declare const place: LngLat;

const title = new CalmSpot('Europe at night', {position: 'bottom-right', inks: ['navy', '#fff'], margin: 20}).addTo(map);
title.setContent(document.createElement('h1')).look().remove();
const element: HTMLElement | undefined = title.getElement();

map.addControl(new CalmSpot('Ionian Sea', {near: [18.6, 37.8], reach: 100, className: 'sea'}));
new CalmSpot('Ionian Sea', {near: place, sheet: false, avoid: '.my-legend'}).addTo(map);
title.addEventListener('place', ({detail}) => {
	const found: CalmSpotPlace = detail;
	console.log(found.ink, element);
});

// @ts-expect-error there is no such corner
new CalmSpot('Nowhere', {position: 'outside'});
