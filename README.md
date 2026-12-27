# Rum Drift

A browser drifting game set in a desert inspired by Wadi Rum, Jordan. Cars dig ruts, pile up sand banks and leave tracks behind them. Built with three.js, with no build step.

## Run it

Browsers block modules opened straight from disk, so serve the folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. An internet connection is needed for three.js and the fonts.

## Controls

| | Touch | Keyboard |
|---|---|---|
| Steer | Turn the wheel | Arrow keys or A / D |
| Gas, brake | Pedals: slide up to press harder | Up / Down or W / S |
| Handbrake | Pull the lever | Space |
| Camera, reset | Buttons at the top | C, R |
| Headlights, mute, menu | Mute and menu buttons | H, M, Esc |

## Files

| File | What it holds |
|---|---|
| `world.js` | The map: 2 km of dunes, mud flat, gravel, canyon, road and railway, plus rocks, sky and light. Generated from code, so there is no separate map file |
| `props.js` | Camp, station and train, village, ruin, palms, power lines |
| `sand.js` | Tracks, flying sand and dust |
| `hero.js`, `car.json` | Coupe and rally car (`car.json` is the 3D model stored as text) |
| `models/car.glb` | The same model as a normal 3D file, for Blender and similar. The game does not load it |
| `car.js` | The pickup, built in code |
| `specs.js`, `physics.js` | Car settings, suspension, tyres, engine |
| `race.js` | Rivals, laps, drift scoring |
| `main.js` | Loading, game loop, cameras, input |
| `hud.js`, `touch.js`, `audio.js`, `index.html` | Interface, touch controls, sound, page |

## Credits

The coupe and rally car are based on "Car Concept" from the Khronos Group glTF Sample Assets, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: logos, wipers and plate removed, colours changed, rally parts added.
https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept

three.js is used under the MIT licence.

The game's own code is under the licence in `LICENSE`. The car model (`car.json`, `models/car.glb`) stays under CC BY 4.0.
