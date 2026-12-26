# Credits and licences

Everything the simulator shows, plays or runs that did not start in this repository. What is
not listed here was made for it and is under the [MIT License](LICENSE).

## Pictures

| File | From | Licence |
| --- | --- | --- |
| `sim/wood.webp`, `sim/wood-relief.webp` | [Coated Pine](https://polyhaven.com/a/coated_pine), Charlotte Baglioni and Rico Cilliers, Poly Haven | [CC0](https://polyhaven.com/license) |
| `sim/view.webp` | [Belvedere](https://polyhaven.com/a/belvedere), Greg Zaal and Rico Cilliers, Poly Haven | [CC0](https://polyhaven.com/license) |
| `sim/sky.webp`, `sim/sky-small.webp` | [Kloppenheim 06 (Pure Sky)](https://polyhaven.com/a/kloppenheim_06_puresky), Greg Zaal and Jarod Guest, Poly Haven | [CC0](https://polyhaven.com/license) |

## Loaded from jsDelivr, not copied here

| What | Version | Licence |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) | 0.188.0 | MIT |
| [MicroPython](https://github.com/micropython/micropython) for WebAssembly | 1.29.0-6 | MIT |
| [uqr](https://github.com/unjs/uqr), the pairing code | 0.1.3 | MIT |
| [Archivo](https://github.com/Omnibus-Type/Archivo), the typeface, packed by Fontsource | 5.3.1 | SIL Open Font License 1.1 |

## Code

The start-up sequence of the VL53L1X in `drone/vl53l1x.py` is the one of ST's Ultra Lite
Driver, taken from [Adafruit_CircuitPython_VL53L1X](https://github.com/adafruit/Adafruit_CircuitPython_VL53L1X) (MIT).

## Made here

- `sim/props.glb`: `tools/props.mjs`, from the models in `tools/props/`
- `sim/light.webp`, `sim/light.json`: `tools/bake.mjs`
- Every sound: `sim/sound.js` makes it while it plays
- Grain of the walls, streets and roofs: `sim/grain.js`, when the page opens
- Buildings, streets, trees, people, attic and drone: drawn by the code in `sim/`
