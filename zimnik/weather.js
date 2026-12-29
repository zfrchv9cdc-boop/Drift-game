// Weather and time: blends between skies, wind and what falls, and keeps account of the snow and water lying on the ground.
import { U, NOW, cond, clamp, lerp, skyAt, bakeEnv } from './world.js';
//               cloud snow rain fog   wind
const KINDS = { clear: [.10, 0, 0, 0, 2.2], snow: [.78, .42, 0, .0032, 3.2], blizzard: [1, 1, 0, .027, 20], fog: [.62, 0, 0, .0115, .8], rain: [.96, 0, 1, .0014, 5.5] };
const NEXT = { clear: ['snow', 'fog', 'clear', 'rain'], snow: ['blizzard', 'blizzard', 'clear', 'snow', 'fog'], blizzard: ['snow', 'clear'], fog: ['clear', 'snow', 'rain'], rain: ['fog', 'clear', 'snow'] };
export const LABEL = { clear: 'Clear', snow: 'Snowfall', blizzard: 'Blizzard', fog: 'Fog', rain: 'Rain' };
const smoothstep01 = v => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
export class Weather {
  constructor(o) { Object.assign(this, o); this.want = 'auto'; this.kind = 'clear'; this.now = [...KINDS.clear]; this.left = 75; this.lying = .5; this.wet = 0; this.t = 0; this.envH = -9; this.envC = -9; this.envT = 0; this.gust = 0; this.sky = { cloud: 0, fog: 0 }; this.flow = true; }
  set(k, fast) { this.want = k; if (k !== 'auto') this.kind = k; else this.left = 40; if (fast) { this.now = [...KINDS[this.kind]]; if (k === 'clear' || k === 'fog') { this.wet = 0; this.lying = .5; } else if (k === 'rain') { this.wet = .9; this.lying = .08; } else if (k === 'snow') this.lying = .6; else if (k === 'blizzard') this.lying = .9; } }
  step(dt, ctx, stream) {
    this.t += dt; if (this.flow) this.hour = (this.hour + dt / 60) % 24;                     // a whole day passes in 24 minutes
    if (this.want === 'auto' && (this.left -= dt) < 0) { const l = NEXT[this.kind]; this.kind = l[(Math.random() * l.length) | 0]; this.left = 70 + Math.random() * 90; }
    const g = KINDS[this.kind], k = 1 - Math.exp(-dt / 7); for (let i = 0; i < 5; i++) this.now[i] += (g[i] - this.now[i]) * k; const [cloud, snow, rain, fog, wind] = this.now;
    // what lies on the ground answers slowly
    this.lying = clamp(this.lying + dt * (snow * (.010 + .016 * smoothstep01((snow - .6) / .4)) - rain * .012 - (NOW.night < .5 && cloud < .5 ? .0006 : 0)), .05, 1); this.wet = clamp(this.wet + dt * (rain * .022 - .0045 * (1 - rain)), 0, 1); cond.snow = this.lying; cond.wet = this.wet;
    const w = .5 + .5 * Math.sin(this.t * .31) * Math.sin(this.t * .127 + 1) + .25 * Math.sin(this.t * 1.3); this.gust += (clamp(w, 0, 1) * clamp(wind / 9, .12, 1) - this.gust) * Math.min(1, dt * 2); const v = wind * (.65 + .6 * this.gust), a = .6 + .5 * Math.sin(this.t * .021);
    U.uWind.value.set(Math.cos(a) * v, Math.sin(a) * v); U.uGust.value = this.gust; const d = U.uDrift.value; d.x += U.uWind.value.x * dt; d.z += U.uWind.value.y * dt; d.y += dt; U.uSnowOn.value = this.lying; U.uWetOn.value = this.wet; U.uRain.value = rain; U.uSnowing.value = snow; this.snow = snow; this.rain = rain; this.wind = v; this.cloud = cloud;
    this.sky.cloud = cloud; this.sky.fog = fog * (snow > .6 ? .62 + .95 * this.gust : .85 + .3 * this.gust); skyAt(this.hour, this.sky, ctx); stream.light(U.uSun.value); this.envT -= dt;
    if (this.envT < 0 && (Math.abs(this.hour - this.envH) > .22 || Math.abs(cloud - this.envC) > .18)) { this.envH = this.hour; this.envC = cloud; this.envT = 4; bakeEnv(ctx); }
  }
}
