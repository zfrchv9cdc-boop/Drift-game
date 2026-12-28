// One 4x4, three builds. z is forward, y up, x left; metres, kilograms, newtons per metre.
const base = {
  len: 4.25, wb: 1.30, track: .80, R: .42, tw: .30, hub: .02, rest: .30, com: .57, awd: true, bal: 1, rear: .98,
  hull: [[.88, -.12, 2.05], [-.88, -.12, 2.05], [.88, -.10, -2.1], [-.88, -.10, -2.1], [.78, 1.30, .35], [-.78, 1.30, .35], [.78, 1.30, -1.9], [-.78, 1.30, -1.9], [.9, -.2, .1], [-.9, -.2, .1]],
};
// Double wishbones all round; axle = moving mass of one end. front/rear springs, bump and rebound damping (fraction of critical), bump stops, anti-roll bars
export const SPECS = {
  kedr: { ...base, name: 'Kedr', kind: 'stock', note: 'Light and honest. Finds its way everywhere, slowly', color: '#2f4a3a', mass: 1650, torque: 172, curve: [[700, .55], [1400, .80], [2400, .97], [3200, 1], [4200, .95], [5200, .80], [6000, .60]], red: 5600, inertia: .22, drag: 1.0, final: 4.3, mu: .96, axle: 95, susp: { kF: 23500, kR: 25500, zbF: .32, zrF: .60, zbR: .32, zrR: .60, stop: .25, stopK: 7, arbF: 5200, arbR: 1200 } },
  baikal: { ...base, name: 'Baikal', kind: 'expedition', note: 'Loaded for a month in the forest. Soft, heavy, unstoppable', color: '#8c8570', mass: 2250, torque: 245, curve: [[700, .66], [1200, .92], [1900, 1], [3000, .98], [4000, .86], [4800, .66], [5400, .45]], red: 4900, inertia: .34, drag: 1.25, final: 4.3, mu: 1.0, axle: 120, com: .64, hub: -.05, susp: { kF: 30000, kR: 35500, zbF: .34, zrF: .64, zbR: .34, zrR: .64, stop: .26, stopK: 7, arbF: 9000, arbR: 3500 } },
  sobol: { ...base, name: 'Sobol', kind: 'trophy', note: 'Stripped for winter raids. Long travel, eager throttle', color: '#a3241c', mass: 1580, torque: 215, curve: [[700, .50], [1600, .74], [2800, .92], [4000, 1], [5200, .97], [6200, .84], [7000, .62]], red: 6700, inertia: .18, drag: .95, final: 4.1, mu: 1.05, axle: 100, com: .62, hub: -.03, susp: { kF: 23000, kR: 24500, zbF: .42, zrF: .70, zbR: .42, zrR: .70, stop: .28, stopK: 6, arbF: 5000, arbR: 2000 } },
};
for (const k in SPECS) { const s = SPECS[k]; s.com = +(s.R - s.mass * 9.81 / 4 / 165000 - s.hub + s.rest - .11).toFixed(4); }   // comFrom: ride height at rest, so models and physics agree
