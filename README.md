# Zimnik and Rum Drift

Two browser driving games made with three.js. No build step.

- **`zimnik/`**: an endless Siberian forest winter road for one detailed 4x4. Snow, mud, ice, streams, stretches of old tarmac and sand, weather, day and night.
- **This folder**: Rum Drift, a desert drifting game.

To run either one, serve this folder (`python3 -m http.server 8000`) and open http://localhost:8000/zimnik/ or http://localhost:8000/.

## Zimnik controls

| | Touch | Keyboard |
|---|---|---|
| Steer, gas, brake | Wheel and pedals | Arrow keys or WASD |
| Handbrake | Lever | Space |
| Low range, differential lock | 4L, Lock | L, K |
| Camera, reset, headlights | Buttons at the top | C, R, H |

`land.js` makes the endless land and track, `forest.js` the trees, `jeep.js` the car, `physics.js` suspension and tyres, `sand.js` and `dirt.js` tracks, thrown mud and dirt on the car, `weather.js` weather and time, `water.js` reflections and refraction, `cine.js` light and picture effects, `audio.js` sound.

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
