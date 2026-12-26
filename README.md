# maplibre-gl-calm-spot

Words on a [MapLibre](https://maplibre.org) map that find a calm place by themselves, in the colour that can be read there.

A title walks to a quiet part of the view when the map moves, and steps aside for markers, popups and controls. The name of an ocean stays on
the water, close to its place, keeps clear of other names, and goes down behind the horizon of a globe. Works with MapLibre GL JS 5 and 6.

![A globe turns. The title and the names of the oceans find new places.](pictures/globe.webp)

**[Try it](https://alexadams6ix.github.io/maplibre-gl-calm-spot/demo/)** on a globe, city lights, streets in 3D and a photo.

## Use

```js
import {CalmSpot} from 'maplibre-gl-calm-spot';

// A title in the lower left part of the view
new CalmSpot('The blue planet', {position: 'bottom-left'}).addTo(map);

// A name that belongs to a place on the earth
new CalmSpot('Gulf of Guinea', {near: [2, 1], reach: 110}).addTo(map);
```

There is nothing to set up: MapLibre allows the pixels of its canvas to be read, whatever the map is made of.

### Install

```
npm install github:alexadams6ix/maplibre-gl-calm-spot#1.0.1
```

In a page without a bundler, also in one that loads MapLibre 5 with a `<script>` tag:

```html
<script type="module">
    import {CalmSpot} from 'https://cdn.jsdelivr.net/gh/alexadams6ix/maplibre-gl-calm-spot@1.0.1/src/CalmSpot.js';

    new CalmSpot('The blue planet').addTo(map);
</script>
```

### Style

The words are plain HTML in an element with the class `maplibregl-calm-spot`. Set the font, the width and the padding there. The plugin sets
colour, background and position.

```css
.maplibregl-calm-spot { font: 600 20px/1.25 system-ui; max-width: 14em; }
```

## Reference

#### new CalmSpot(content, options?)

`content` is HTML text or an element. CalmSpot is a control: `map.addControl()` and `map.removeControl()` do the same as its own `addTo(map)`
and `remove()`.

| Option | Default | |
| --- | --- | --- |
| `position` | `'top-left'` | The part of the view a title likes: `top-left`, `top`, `top-right`, `left`, `center`, `right`, `bottom-left`, `bottom` or `bottom-right`. |
| `near` | `null` | The place on the earth that a name belongs to. The name goes with the map, keeps to the colour of ground that its place has, and is hidden while the place is out of view or behind the globe. Used instead of `position`. |
| `reach` | `Infinity` | How many pixels the middle of the words may be away from there. |
| `pull` | `0.35` | How strongly the words hold to `position` or `near`. 0: not at all, 1: hardly ever elsewhere. |
| `inks` | `['#111', '#fff']` | The colours the words may take. |
| `sheet` | `true` | Put a see-through sheet under the words where the ground is too restless without it. |
| `margin` | `12` | Pixels to keep free at the edge of the map. |
| `avoid` | markers, popups, controls | CSS selector of everything in the map that the words must not cover. |
| `className` | `''` | Added to the class of the element. |

| Method | |
| --- | --- |
| `setContent(content)` | New words. They look for their place in the next frame. |
| `look()` | Looks at the map again. Needed only after a change that MapLibre does not tell about, such as a marker that was moved. |
| `getElement()` | The element with the words. |

The event `place` comes after every look: `spot.addEventListener('place', event => …)`, with `{x, y, ink, sheet, contrast, busy}` in
`event.detail`. `contrast` is the contrast in the worst spot under the words before the sheet, `busy` goes from 0 for open water to 1 for the
middle of a city.

## How it decides

While MapLibre draws a frame, the plugin copies it into a small picture, 480 pixels on its longer side at most, and cuts that into squares
whose side is a third of the font size. For each square it knows how light it is, how far its pixels stray from that, and how much the colour
changes from pixel to pixel. All words on a map share the picture.

1. A place is good when one of the inks reaches a contrast of 4.5 in the worst square under the words. That is what
   [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) asks for in normal text.
2. Among good places, a calm one wins over one with more contrast, and a near one over a far one.
3. Where the contrast is too low or the ground too restless, a sheet goes under the words. The plugin tries it out on the pixels and takes
   the weakest that does the job. Against restlessness alone it never takes more than 75%, so that the map still shines through.
4. The words walk for a clearly better place only, and only when the map has come to rest. On a map that never rests they may walk once a
   second. People who asked their system for less motion see them jump.

One look at a map of 1080 × 533 pixels takes 4 to 10 milliseconds on a laptop from 2023, on a screen with two pixels to a point. While the map
moves, the plugin uses a tenth of the time at most, and only a machine that needs more than 50 milliseconds for a look spends more. At rest
it does nothing, and it asks for no frames.

## What it cannot see

- Anything that is not drawn into the canvas of the map: CSS filters, HTML laid over it, and layers of other libraries that bring a canvas of
  their own, such as deck.gl without `interleaved`.
- Mountains in front of a place. With 3D terrain a name stays when its place is hidden behind a ridge.
- Water. It knows colours: the name of a sea stays on blue because its place is blue.

## Tests

`npm test` runs the maths on random pictures, and real maps with MapLibre 5 and 6 in Chromium. `BROWSERS=firefox,webkit npm test` takes
other browsers, and GitHub runs all three. The contrast of the words is measured in a photo of the screen, also in the middle of a drag.

## Who makes this

The [imagera.ai Team](https://imagera.ai/). We put a lot of words on pictures. The code was written with AI assistance (Claude Code) and
tested as described above. Found a map where the words stand badly?
[Tell us](https://github.com/alexadams6ix/maplibre-gl-calm-spot/issues) the style, the place and the zoom. There is one for
[Leaflet](https://github.com/alexadams6ix/Leaflet.CalmSpot) too.

MIT licence. The map pictures on this page and in the demo come from [NASA GIBS](https://www.earthdata.nasa.gov/gibs) and
[OpenFreeMap](https://openfreemap.org/), the photo was made with Imagera.
