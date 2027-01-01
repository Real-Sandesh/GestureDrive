/* ============================================================================
   GestureDrive - Premium Arcade Racing Core Engine
   Handles: Game Modes, Checkpoints, AI Opponents, Multi-tier Nitro,
   Drift Physics, Desktop Controller WebSocket, Calibration, and Stunt Scoring.
   ========================================================================== */
(function () {
'use strict';

const T = window.THREE;
const K = window.GDKit;

if (!K) {
  console.error('[GDRacing] GDKit must be loaded before racing-core.js');
}

const GDRacing = window.GDRacing = {
  currentMode: 'free',
  raceState: 'idle', // 'idle' | 'countdown' | 'racing' | 'finished'
  countdown: 0,
  raceTime: 0,
  bestTimes: {},
  lapsTotal: 2,
  currentLap: 1,
  currentCheckpointIdx: 0,
  playerPosition: 1,
  totalRacers: 6,
  
  // Stunt & Drift scoring
  score: 0,
  driftScore: 0,
  stuntMultiplier: 1,
  stuntMultiplierTimer: 0,
  lastNearMissTime: 0,
  
  // Multi-tier Nitro System (Asphalt-style)
  nitro: {
    meter: 65,            // 0 - 100%
    stage: 'none',        // 'none' | 'boost' | 'perfect' | 'shockwave'
    tierMultiplier: 1.0,
    perfectWindow: 0,     // timer for timing perfect nitro window
    perfectActive: false,
    shockwaveActive: false,
    drainRate: 25,        // % per second
    gainMultiplier: 1.2
  },

  // Drift physics
  drift: {
    isDrifting: false,
    angle: 0,             // radians
    duration: 0
  },

  // WebSocket Desktop Controller connection
  ws: {
    socket: null,
    connected: false,
    url: 'ws://localhost:8765',
    reconnectTimer: null,
    data: { steer: 0, gas: false, brake: false, hands: 0, confidence: 0 },
    lastMessageTime: 0,
    calibration: {
      center: 0,
      deadzone: 0.08,
      sensitivity: 1.0,
      smoothing: 0.35
    }
  },

  // Opponent AI
  aiRacers: [],

  // Track & Checkpoint system
  activeTrack: null,
  checkpointObjects: [],
  gateMaterialActive: null,
  gateMaterialNext: null,
  gateMaterialInactive: null
};

/* ---------------------------------------------------------------- Tracks & Waypoints */
// Built along the city road network (grid size CHUNK = 160, road width = 16)
// Roads are centered on multiples of 160: x = 0, z = 0, x = 160, etc.
// Coordinates are intersections on the 160 m street grid. Circuits finish
// along their starting straight, so crossing a lap never snaps the steering.
const layouts = {
  circuit: [
    [[0,0],[0,1],[1,1],[1,2],[-1,2],[-1,-1],[0,-1],[0,0]],
    [[0,0],[0,2],[2,2],[2,4],[-2,4],[-2,1],[-3,1],[-3,-2],[0,-2],[0,0]],
    [[0,0],[0,3],[3,3],[3,1],[5,1],[5,5],[-1,5],[-1,4],[-4,4],[-4,0],[-2,0],[-2,-3],[0,-3],[0,0]],
    [[0,0],[0,2],[-1,2],[-1,3],[-3,3],[-3,1],[-2,1],[-2,-1],[0,-1],[0,0]],
    [[0,0],[0,5],[-2,5],[-2,3],[-4,3],[-4,6],[-6,6],[-6,-2],[-3,-2],[-3,-4],[0,-4],[0,0]],
    [[0,0],[0,2],[2,2],[2,4],[4,4],[4,6],[6,6],[6,3],[8,3],[8,-3],[5,-3],[5,-1],[3,-1],[3,-5],[0,-5],[0,0]],
    [[0,0],[0,6],[4,6],[4,4],[8,4],[8,9],[-5,9],[-5,5],[-8,5],[-8,-4],[-4,-4],[-4,-7],[3,-7],[3,-3],[0,-3],[0,0]]
  ],
  sprint: [
    [[0,-2],[0,0],[1,0],[1,1],[2,1],[2,3]],
    [[0,-2],[0,1],[2,1],[2,3],[-1,3],[-1,5],[3,5],[3,7]],
    [[0,-2],[0,1],[-3,1],[-3,4],[1,4],[1,2],[4,2],[4,7],[0,7],[0,9],[5,9]],
    [[0,0],[-1,0],[-1,1],[-2,1],[-2,2],[-3,2],[-3,3],[-5,3],[-5,0]],
    [[0,0],[0,-6],[-2,-6],[-2,-9],[-6,-9],[-6,-11],[-3,-11],[-3,-14],[-9,-14]],
    [[0,0],[4,0],[4,-2],[7,-2],[7,2],[5,2],[5,5],[10,5],[10,0],[13,0],[13,6],[17,6]],
    [[0,0],[0,7],[4,7],[4,4],[7,4],[7,11],[-3,11],[-3,8],[-6,8],[-6,16],[2,16],[2,14],[6,14],[6,21],[-2,21]]
  ],
  time: [
    [[0,0],[1,0],[1,1],[0,1],[0,0]],
    [[0,0],[2,0],[2,2],[1,2],[1,3],[-2,3],[-2,1],[0,1],[0,0]],
    [[0,0],[3,0],[3,2],[5,2],[5,4],[2,4],[2,3],[0,3],[0,5],[-3,5],[-3,1],[0,1],[0,0]],
    [[0,0],[0,-2],[1,-2],[1,-1],[2,-1],[2,-2],[3,-2],[3,0],[0,0]],
    [[0,0],[-5,0],[-5,3],[-3,3],[-3,1],[-1,1],[-1,5],[2,5],[2,2],[0,2],[0,0]],
    [[0,0],[0,4],[2,4],[2,1],[4,1],[4,4],[6,4],[6,-3],[4,-3],[4,-1],[2,-1],[2,-3],[0,-3],[0,0]],
    [[0,0],[0,-6],[-4,-6],[-4,-2],[-7,-2],[-7,5],[-2,5],[-2,8],[6,8],[6,4],[3,4],[3,1],[8,1],[8,-5],[5,-5],[5,0],[0,0]]
  ]
};
// Preserve the original three save keys and per-course trial records.
const courseIds = ['standard','long','endurance','technical','west','east','grand'];
const courseNames = {
  circuit:['Downtown GP','Market Loop','Skyline GP','Old Quarter','West Ring','East Steps','Grand Tour'],
  sprint:['Coastal Dash','Uptown Run','Northbound','Switchback','South Express','East Crossing','Cross City'],
  time:['Apex Attack','Clock Tower','Skyline Trial','Chicane Row','West Cut','Slalom Park','Outer Limits']
};
GDRacing.courses = Object.fromEntries(Object.entries(courseNames).map(([mode,names])=>
  [mode,names.map((name,i)=>({name,id:courseIds[i],nodes:layouts[mode][i]}))]));
GDRacing.makeTrack = function (mode, options = {}) {
  const {nodes,name} = GDRacing.courses[mode][Math.max(0,courseIds.indexOf(options.length))];
  const laps = mode === 'circuit' ? Math.min(10,Math.max(1,Math.round(options.laps) || 2)) : 1;
  const checkpoints = [{x:nodes[0][0]*160,z:nodes[0][1]*160}];
  // Intermediate gates keep the next target within view on long straights.
  for (let i=1;i<nodes.length;i++) {
    const [x,z] = nodes[i-1], dx = nodes[i][0]-x, dz = nodes[i][1]-z;
    const n = Math.abs(dx)+Math.abs(dz);
    for (let j=1;j<=n;j++) {
      checkpoints.push({x:(x+Math.sign(dx)*j)*160,z:(z+Math.sign(dz)*j)*160});
    }
  }
  const track = {mode, laps, checkpoints, name};
  track.route = buildRoute(track);
  track.rewardCoins = Math.round([250,350,200][['circuit','sprint','time'].indexOf(mode)] *
    (checkpoints.length-1)*laps / ({circuit:20,sprint:7,time:4}[mode]));
  return track;
};

/* ---------------------------------------------------------------- WebSocket Integration */
GDRacing.initWebSocket = function () {
  if (GDRacing.ws.socket) {
    try { GDRacing.ws.socket.close(); } catch (e) {}
  }

  try {
    const ws = new WebSocket(GDRacing.ws.url);
    GDRacing.ws.socket = ws;

    ws.onopen = function () {
      GDRacing.ws.connected = true;
      console.log('[GDRacing] Connected to desktop gesture controller at', GDRacing.ws.url);
      GDRacing.updateControllerUI();
    };

    ws.onmessage = function (evt) {
      try {
        const msg = JSON.parse(evt.data);
        if (typeof msg.steer === 'number') {
          GDRacing.ws.data.steer = msg.steer;
          GDRacing.ws.data.gas = !!msg.gas;
          GDRacing.ws.data.brake = !!msg.brake;
          GDRacing.ws.data.hands = msg.hands || 0;
          GDRacing.ws.data.confidence = msg.confidence || 0;
          GDRacing.ws.lastMessageTime = performance.now();
        }
      } catch (e) {}
    };

    ws.onclose = function () {
      GDRacing.ws.connected = false;
      GDRacing.scheduleReconnect();
      GDRacing.updateControllerUI();
    };

    ws.onerror = function () {
      GDRacing.ws.connected = false;
      GDRacing.updateControllerUI();
    };
  } catch (e) {
    GDRacing.scheduleReconnect();
  }
};

GDRacing.scheduleReconnect = function () {
  if (GDRacing.ws.reconnectTimer) return;
  GDRacing.ws.reconnectTimer = setTimeout(function () {
    GDRacing.ws.reconnectTimer = null;
    GDRacing.initWebSocket();
  }, 4000);
};

GDRacing.updateControllerUI = function () {
  const el = document.getElementById('wsStatusBadge');
  if (el) {
    if (GDRacing.ws.connected) {
      el.className = 'status-badge connected';
      el.textContent = 'Desktop Controller Connected';
    } else {
      el.className = 'status-badge fallback';
      el.textContent = 'Using Browser MediaPipe';
    }
  }
};

/* ---------------------------------------------------------------- Multi-Tier Nitro */
GDRacing.triggerNitro = function () {
  const n = GDRacing.nitro;
  if (n.meter <= 10) {
    GDRacing.playAudioTone(180, 0.1, 'sawtooth');
    return false;
  }

  // Asphalt-style sweet-spot perfect nitro
  if (n.perfectWindow > 0 && n.stage === 'boost') {
    // Player tapped within the blue perfect window!
    n.stage = 'perfect';
    n.tierMultiplier = 1.38;
    n.perfectWindow = 0;
    n.perfectActive = true;
    GDRacing.playNitroSound('perfect');
    GDRacing.showStuntToast('PERFECT NITRO!', 'boost');
    return true;
  }

  // Shockwave Nitro if meter is >= 90%
  if (n.meter >= 88 && n.stage === 'none') {
    n.stage = 'shockwave';
    n.tierMultiplier = 1.62;
    n.shockwaveActive = true;
    GDRacing.playNitroSound('shockwave');
    GDRacing.showStuntToast('SHOCKWAVE NITRO!', 'cheat');
    return true;
  }

  // Regular single-tap boost
  if (n.stage === 'none') {
    n.stage = 'boost';
    n.tierMultiplier = 1.22;
    n.perfectWindow = 0.55; // open a brief window for second tap
    GDRacing.playNitroSound('boost');
    return true;
  }

  return false;
};

GDRacing.addNitro = function (amount) {
  GDRacing.nitro.meter = Math.min(100, GDRacing.nitro.meter + amount * GDRacing.nitro.gainMultiplier);
};

GDRacing.updateNitro = function (dt) {
  const n = GDRacing.nitro;

  if (n.perfectWindow > 0) {
    n.perfectWindow = Math.max(0, n.perfectWindow - dt);
  }

  if (n.stage !== 'none') {
    // Drain meter
    const drain = (n.stage === 'shockwave' ? n.drainRate * 1.4 : n.drainRate) * dt;
    n.meter = Math.max(0, n.meter - drain);

    if (n.meter <= 0) {
      n.stage = 'none';
      n.tierMultiplier = 1.0;
      n.perfectActive = false;
      n.shockwaveActive = false;
    }
  } else {
    // Slow passive recharge
    n.meter = Math.min(100, n.meter + 1.2 * dt);
  }
};

/* ---------------------------------------------------------------- Drift Physics */
// The body yaws first. The rear tires regain lateral grip gradually, so
// countersteering can arrest a slide without snapping the car straight.
GDRacing.updateDrift = function (car, input, handbrake, dt, wet, bike) {
  const d = GDRacing.drift;
  const speed = Math.max(0,car.speed);
  const steer = car.steer;
  const lateral = Math.abs(steer) * speed;
  const loaded = speed > (d.isDrifting ? 6 : 9) && !car.airborne;
  // A short handbrake pull breaks rear grip. Carry the slide on throttle,
  // then catch it by steering back into the direction of travel.
  if (loaded && handbrake && Math.abs(steer) > .12) d.release = .46;
  else d.release = Math.max(0,(d.release || 0)-dt);
  const counter = d.angle * input.steer < -.035;
  const entry = d.release > 0 || (input.brake > .35 && lateral > 9);
  const carry = d.isDrifting && input.gas > .2 && lateral > 5;
  const sliding = loaded && !counter && (entry || carry || lateral > 36 - wet*8);
  const maxAngle = bike ? .25 : .62;
  const load = Math.min(1,speed / 19);
  const amount = entry ? 1 : carry ? .76 : .42;
  const target = sliding ? steer * maxAngle * load * amount * (1+.12*wet) : 0;
  const response = !loaded ? 9 : counter ? 5.8 : sliding ? 4.6 : 3.7-wet*1.1;
  const delta = (target-d.angle) * (1-Math.exp(-dt*response));
  const limit = Math.abs(car.yawRate)*dt*.79;
  d.angle += Math.abs(target)>Math.abs(d.angle) ? Math.max(-limit,Math.min(limit,delta)) : delta;
  car.driftAngle = d.angle;
  const active = loaded && Math.abs(d.angle) > (bike ? .065 : .11);
  if (active) {
    d.duration += dt;
    const intensity = Math.min(1,Math.abs(d.angle)/maxAngle);
    GDRacing.addNitro(14*intensity*dt);
    const pts = speed*12*intensity*dt;
    GDRacing.driftScore += pts;
    GDRacing.score += pts;
  } else if (d.isDrifting) {
    if (d.duration > .6) {
      GDRacing.showStuntToast('DRIFT +' + Math.round(GDRacing.driftScore), 'boost');
      GDRacing.addNitro(10);
    }
    d.duration = 0;
    GDRacing.driftScore = 0;
  }
  d.isDrifting = active;
};

/* ---------------------------------------------------------------- AI Opponents */
GDRacing.initAI = function (scene, track, count) {
  GDRacing.clearAI(scene);
  if (!track || !track.checkpoints || count <= 0) return;

  const defs = K.defs || [];
  // Drivers trade straight-line speed for braking and cornering performance.
  const drivers = [
    ['Mira',1.01,1.09,1.04], ['Leon',1.05,.96,.91], ['Sora',.99,1.13,1.08],
    ['Ravi',1.04,1.01,.97], ['Esme',1.02,1.06,1.01]
  ];
  const pace = {rookie:.82, sport:1, expert:1.14}[GDRacing.difficulty] || 1;
  const startP = track.checkpoints[0];
  const nextP = track.checkpoints[1];
  const dirX = nextP.x - startP.x;
  const dirZ = nextP.z - startP.z;
  const heading = Math.atan2(dirX, dirZ);

  for (let i = 0; i < count; i++) {
    // Pick different vehicles from roster
    const def = defs[(i + 1) % defs.length];
    const [name, straight, corner, brakes] = drivers[i];
    const mesh = def.build({ lod: 0, paint: [0x2288ff, 0xff2244, 0x00cc66, 0xffaa00, 0xaa33ff][i % 5] });
    
    // Staggered grid starting positions behind player
    const row = Math.floor(i / 2) + 1;
    const side = (i % 2 === 0 ? 1 : -1) * 3.5;
    const startX = startP.x + side * Math.cos(heading) - Math.sin(heading) * (row * 12);
    const startZ = startP.z - side * Math.sin(heading) - Math.cos(heading) * (row * 12);

    mesh.position.set(startX, 0, startZ);
    mesh.rotation.y = heading;
    scene.add(mesh);

    GDRacing.aiRacers.push({
      id: 'ai_' + i,
      distance: -row * 12,
      lane: side,
      turnEnd: -Infinity,

      name, homeLane:side, passLane:0, passTime:0,
      mesh: mesh,
      def: def,
      x: startX,
      z: startZ,
      y: 0,
      heading: heading,
      speed: 0,
      steer: 0,
      targetCheckpoint: 1,
      laps: 1,
      finished: false,
      finishTime: 0,
      maxSpeed: (31 + def.phys.maxSpeed*.14) * straight * pace,
      accel: (6 + def.phys.accel*.22)*pace,
      cornerSpeed: 14.3*corner*pace,
      braking: 16*brakes*pace,
      progressScore: -row * 12
    });
  }
};

GDRacing.clearAI = function (scene) {
  GDRacing.aiRacers.forEach(function (ai) {
    if (ai.mesh && ai.mesh.parent) {
      scene.remove(ai.mesh);
      K.dispose(ai.mesh);
    }
  });
  GDRacing.aiRacers = [];
};

// Sample a racing line in metres. Keep turns inside the intersection and put
// their gates on the approach, where the two posts can stand on the kerbs.
function buildRoute(track) {
  const pts = track.checkpoints;
  const nodes = pts.map(p => new T.Vector3(p.x, 0, p.z));
  const path = new T.CurvePath(), gates = [null];
  let from = nodes[0];
  for (let i = 1; i < nodes.length; i++) {
    const corner = nodes[i], next = nodes[i + 1];
    const dir = corner.clone().sub(nodes[i - 1]).normalize();
    const out = next && next.clone().sub(corner).normalize();
    const turn = out ? dir.z * out.x - dir.x * out.z : 0;
    const entry = corner.clone().addScaledVector(dir, turn ? -20 : 0);
    path.add(new T.LineCurve3(from, entry));
    gates.push({ x: entry.x, z: entry.z, dir, turn, distance: path.getLength() });
    from = corner;
    if (turn) {
      from = corner.clone().addScaledVector(out, 20);
      path.add(new T.QuadraticBezierCurve3(entry, corner, from));
    }
  }
  const length = path.getLength(), samples = Math.ceil(length);
  const line = Array.from({ length: samples + 1 }, (_, i) => path.getPoint(i / samples));
  function at(metres) {
    const f = Math.max(0, Math.min(samples, metres * samples / length));
    const i = Math.min(samples - 1, Math.floor(f));
    const a = line[i], b = line[i + 1];
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    const d = metres < 0 ? metres : 0;
    return { x: a.x + (b.x - a.x) * (f - i) + d * Math.sin(heading),
      z: a.z + (b.z - a.z) * (f - i) + d * Math.cos(heading), heading };
  }
  return { gates, length, at, line };
}

GDRacing.updateAI = function (dt, track, playerCar) {
  const race = GDRacing, route = race.route;
  const gate = route.gates[race.currentCheckpointIdx];
  const lapBase = (race.currentLap-1)*route.length;
  // Project onto the current sector only. A nearby parallel street must
  // never advance the player past an uncollected checkpoint.
  const start = race.currentCheckpointIdx === 1 ? 0 : route.gates[race.currentCheckpointIdx-1].distance;
  let nearest = Infinity, progress = start;
  for (let i=Math.floor(start); i<=Math.ceil(gate.distance); i++) {
    const p = route.line[i];
    const d = (p.x-playerCar.x)**2 + (p.z-playerCar.z)**2;
    if (d < nearest) { nearest=d; progress=i; }
  }
  progress = Math.min(gate.distance,progress);
  const tangent = route.at(progress);
  const lane = (playerCar.x-tangent.x)*Math.cos(tangent.heading) - (playerCar.z-tangent.z)*Math.sin(tangent.heading);
  progress += lapBase;
  race.playerProgress = progress;
  const field = race.aiRacers.filter(a=>!a.finished).map(a=>({id:a.id, lane:a.lane, progress:a.progressScore, speed:a.speed}));
  if (nearest < 81) field.push({lane,progress,speed:Math.max(0,playerCar.speed)});
  let position = 1;
  for (const ai of race.aiRacers) {
    if (!ai.finished) {
      const target = route.gates[ai.targetCheckpoint];
      const remaining = target.distance - ai.distance;
      const turning = ai.distance < ai.turnEnd;
      const wet = race.wet || 0;
      const braking = ai.braking*(1-wet*.2);
      const apex = ai.cornerSpeed*(1-wet*.13);
      const limit = turning ? apex : target.turn ? Math.sqrt(apex*apex + 2*braking*Math.max(0,remaining-3)) : ai.maxSpeed;
      let desired = Math.min(ai.maxSpeed,limit);
      const gap = other => other.progress-ai.progressScore;
      const ahead = field.filter(o=>o.id!==ai.id && gap(o)>0 && gap(o)<34 && Math.abs(o.lane-ai.lane)<2.5)
        .sort((a,b)=>gap(a)-gap(b))[0];
      ai.passTime = Math.max(0,ai.passTime-dt);
      const open = lane => !field.some(o=>o.id!==ai.id && Math.abs(o.lane-lane)<2.8 && gap(o)>-9 && gap(o)<17);
      if (ahead && ahead.speed < desired && !turning && remaining>28 && ai.passTime===0) {
        const alternate = ai.lane>0 ? -3.1 : 3.1;
        if (open(alternate)) { ai.passLane=alternate; ai.passTime=2.5; }
      }
      if (ahead) desired = Math.min(desired, Math.max(0,ahead.speed+(gap(ahead)-8)*1.65));
      const line = ai.passTime>0 ? ai.passLane : ai.homeLane*(turning ? .68 : .87);
      if (open(line)) ai.lane += Math.max(-3.9*dt,Math.min(3.9*dt,line-ai.lane));
      const delta = desired - ai.speed;
      const accel = Math.max(-(ahead ? 30 : braking),Math.min(ai.accel,delta / dt));
      ai.speed += accel*dt;
      ai.distance += ai.speed*dt;
      if (ai.distance >= target.distance) {
        if (target.turn) ai.turnEnd = target.distance + 33;
        ai.targetCheckpoint++;
        if (ai.targetCheckpoint === route.gates.length) {
          if (ai.laps === race.lapsTotal) {
            ai.finished = true;
            ai.finishTime = race.raceTime;
            ai.distance = route.length;
          } else {
            ai.laps++;
            ai.targetCheckpoint = 1;
            ai.distance -= route.length;
            ai.turnEnd = 0;
          }
        }
      }
      const p = route.at(ai.distance);
      const steer = Math.sin(ai.heading - p.heading) / Math.max(dt, 0.001);
      ai.heading = p.heading;
      ai.x = p.x + ai.lane * Math.cos(p.heading);
      ai.z = p.z - ai.lane * Math.sin(p.heading);
      ai.mesh.position.set(ai.x, 0, ai.z);
      ai.mesh.rotation.y = p.heading;
      ai.mesh.visible = !ai.finished;
      if (Math.hypot(ai.x - playerCar.x, ai.z - playerCar.z) < 110) {
        K.animateVehicle(ai.mesh, {speed: ai.speed, steer: Math.max(-1,Math.min(1,steer)), accel, night: race.night.value, brake: accel < -1, boost: 0, dt});
      }
    }
    ai.progressScore = (ai.laps - 1) * route.length + ai.distance;
    if (ai.finished || ai.progressScore > progress) position++;
  }
  race.playerPosition = position;
};

// A single instanced strip of chevrons follows the road through bends.
function buildArrows(route) {
  const geo = new T.PlaneGeometry(5.6, 5.8);
  geo.rotateX(-Math.PI / 2);
  const capacity = Math.ceil(route.length / 6);
  const data = new T.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  geo.setAttribute('guide', data);
  const mat = new T.ShaderMaterial({
    uniforms: { night:GDRacing.night, start:{value:0}, end:{value:0} },
    transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1,
    vertexShader:`
      attribute vec2 guide;
      varying vec2 local;
      varying vec2 info;
      void main() {
        local = position.xz;
        info = guide;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader:`
      varying vec2 local;
      varying vec2 info;
      uniform float night, start, end;
      void main() {
        if (info.x < start || info.x > end) discard;
        vec2 p = vec2(abs(local.x), local.y);
        float d = max(abs(p.y + p.x - .86) * .707 - .46, p.x - 1.54);
        float edge = 1. - smoothstep(-.035,.035,d);
        float halo = exp(-max(d,0.) * 3.8);
        vec3 cyan = vec3(.006,.78,1.);
        vec3 core = mix(cyan, vec3(1.,.39,.055), info.y);
        vec3 rgb = mix(core * (.05 + night * .82), core, edge);
        float alpha = max(edge, halo * (.85 - .22 * night));
        gl_FragColor = vec4(rgb, alpha);
        #include <encodings_fragment>
      }`
  });
  const mesh = new T.InstancedMesh(geo, mat, capacity);
  const dummy = new T.Object3D();
  mesh.frustumCulled = false;
  let count = 0, gateIdx = 1;
  for (let d = 5; d < route.length; d += 6) {
    const p = route.at(d);
    while (route.gates[gateIdx].distance < d) gateIdx++;
    const gate = route.gates[gateIdx];
    const brake = gate.turn && gate.distance - d < 29;
    dummy.position.set(p.x, 0.185, p.z);
    dummy.rotation.y = p.heading;
    dummy.updateMatrix();
    mesh.setMatrixAt(count, dummy.matrix);
    data.setXY(count++, d, brake ? 1 : 0);
  }
  mesh.count = count;
  return mesh;
}

GDRacing.night = {value:0};
GDRacing.buildCheckpointMeshes = function (scene, track) {
  GDRacing.clearCheckpointMeshes(scene);
  const route = GDRacing.route = track.route;
  const group = GDRacing.course = new T.Group();
  const arrows = buildArrows(route);
  group.add(arrows);
  route.guide = arrows.material.uniforms;
  const frame = new T.BoxGeometry(1,1,1);
  const dark = new T.MeshBasicMaterial({color:K.C(0x142238),toneMapped:false});
  const light = new T.MeshBasicMaterial({color:K.C(0x22eaff), toneMapped:false});
  const white = new T.MeshBasicMaterial({color:K.C(0xdaf2fa), toneMapped:false});
  const halo = new T.ShaderMaterial({
    uniforms:{night:GDRacing.night}, side:T.DoubleSide, transparent:true,
    blending:T.AdditiveBlending, depthWrite:false,
    vertexShader:`
      varying vec2 v;
      void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader:`
      varying vec2 v;
      uniform float night;
      void main(){
        float glow = pow(1. - abs(v.x * 2. - 1.), 3.) * smoothstep(0., .14, min(v.y,1.-v.y));
        gl_FragColor = vec4(.0,.71,1.,glow * (.08 + .55 * night));
        #include <encodings_fragment>
      }`
  });
  const haloPlane = new T.PlaneGeometry(1,1);
  for (let i = 1; i < route.gates.length; i++) {
    const gate = route.gates[i], arch = new T.Group();
    arch.position.set(gate.x, 0, gate.z);
    arch.rotation.y = Math.atan2(gate.dir.x, gate.dir.z);
    function part(mat,x,y,z,w,h,d) {
      const m = new T.Mesh(frame,mat);
      m.position.set(x,y,z); m.scale.set(w,h,d); arch.add(m);
    }
    for (const side of [-1,1]) {
      part(dark,side*8.45,3.6,0,0.8,7.2,0.8);
      part(light,side*8.45,3.8,-0.42,0.36,6.2,0.05);
      part(white,side*8.45,0.55,0,1,0.85,1);
      const strip = new T.Mesh(haloPlane, halo);
      strip.position.set(side*8.45,3.8,-0.48); strip.scale.set(3.8,8,1); arch.add(strip);
    }
    part(dark,0,7.15,0,17.7,0.85,0.8);
    part(light,0,6.74,0,17.7,0.12,0.88);
    const rim = new T.Mesh(haloPlane, halo);
    rim.position.set(0,6.72,-0.5); rim.scale.set(2.3,19,1); rim.rotation.z = Math.PI/2; arch.add(rim);
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#102037'; ctx.fillRect(0,0,512,64);
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.font = 'bold 44px sans-serif';
    const last = i === route.gates.length - 1;
    ctx.fillText(last ? (track.laps > 1 ? 'LAP / FINISH' : 'FINISH') :
      (gate.turn > 0 ? 'LEFT' : gate.turn < 0 ? 'RIGHT' : 'STRAIGHT') + '   /   ' + i, 256, 48);
    const label = new T.Mesh(new T.PlaneGeometry(7,0.86),new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas)}));
    label.rotation.y = Math.PI; label.position.set(0,7.2,-0.42); arch.add(label);
    if (last) {
      for (let j = 0; j < 20; j++) part(white,j*0.8-7.6,0.15,j%2*0.8,0.8,0.025,0.8);
    }
    group.add(arch);
    GDRacing.checkpointObjects.push(arch);
  }
  scene.add(group);
  GDRacing.updateCheckpointVisuals();
};

GDRacing.updateCheckpointVisuals = function () {
  const route = GDRacing.route, idx = GDRacing.currentCheckpointIdx;
  route.guide.start.value = idx > 1 ? route.gates[idx - 1].distance - 2 : 0;
  route.guide.end.value = route.gates[idx].distance + 90;
  GDRacing.checkpointObjects.forEach((arch, i) => { arch.visible = i + 1 === GDRacing.currentCheckpointIdx; });
};

GDRacing.clearCheckpointMeshes = function (scene) {
  const group = GDRacing.course;
  if (!group) return;
  scene.remove(group);
  const resources = new Set();
  group.traverse(obj => {
    if (!obj.isMesh) return;
    resources.add(obj.geometry); resources.add(obj.material);
    if (obj.material.map) resources.add(obj.material.map);
    if (obj.isInstancedMesh) obj.dispose();
  });
  resources.forEach(resource => resource.dispose());
  GDRacing.course = GDRacing.route = null;
  GDRacing.checkpointObjects = [];
};

GDRacing.startMode = function (modeKey, scene, playerCar, options = {}) {
  GDRacing.currentMode = modeKey;
  GDRacing.difficulty = options.difficulty || 'sport';
  GDRacing.lapTimes = [];
  GDRacing.splits = [];
  GDRacing.lapStart = 0;
  GDRacing.playerProgress = 0;
  GDRacing.lastSide = null;
  Object.assign(GDRacing.drift, {isDrifting:false, angle:0, duration:0, release:0});
  playerCar.driftAngle = 0;
  GDRacing.nitro.meter = 75;
  GDRacing.nitro.stage = 'none';
  GDRacing.nitro.perfectWindow = 0;
  GDRacing.score = 0;
  GDRacing.driftScore = 0;

  if (modeKey === 'free') {
    GDRacing.activeTrack = null;
    GDRacing.raceState = 'idle';
    GDRacing.clearCheckpointMeshes(scene);
    GDRacing.clearAI(scene);
    GDRacing.hideRaceHUD();
    return;
  }

  const track = GDRacing.makeTrack(modeKey,options);
  GDRacing.activeTrack = track;
  GDRacing.lapsTotal = track.laps;
  GDRacing.currentLap = 1;
  GDRacing.currentCheckpointIdx = 1;
  GDRacing.raceTime = 0;
  GDRacing.lastNearMissTime = 0;
  GDRacing.playerPosition = 1;
  GDRacing.totalRacers = modeKey === 'time' ? 1 : 6;

  // Position player at starting checkpoint
  const startP = track.checkpoints[0];
  const nextP = track.checkpoints[1];
  const heading = Math.atan2(nextP.x - startP.x, nextP.z - startP.z);
  playerCar.x = startP.x;
  playerCar.z = startP.z;
  playerCar.heading = heading;
  playerCar.speed = 0;

  // Build 3D gates and spawn AI
  GDRacing.buildCheckpointMeshes(scene, track);
  if (modeKey !== 'time') {
    GDRacing.initAI(scene, track, 5);
  } else {
    GDRacing.clearAI(scene);
  }

  // Begin starting countdown: 3... 2... 1... GO!
  GDRacing.raceState = 'countdown';
  GDRacing.countdown = 3.6;
  GDRacing.showRaceHUD();
  GDRacing.playAudioTone(440, 0.15, 'sine');
};

GDRacing.updateRaceLoop = function (dt, playerCar, onFinishCallback) {
  if (GDRacing.raceState === 'countdown') {
    GDRacing.countdown -= dt;
    const cdEl = document.getElementById('raceCountdownBanner');
    const count = Math.ceil(GDRacing.countdown - 0.6);
    cdEl.style.display = 'block';
    cdEl.textContent = count > 0 ? String(count) : 'GO!';
    cdEl.className = count > 0 ? 'countdown-num' : 'countdown-num cgo';
    if (count <= 0) {
      GDRacing.raceState = 'racing';
      GDRacing.playAudioTone(880, 0.4, 'sawtooth');
    }
    return;
  }
  if (GDRacing.raceState !== 'racing') return;
  if (GDRacing.raceTime < .6 && GDRacing.raceTime + dt >= .6) {
    document.getElementById('raceCountdownBanner').style.display = 'none';
  }
  GDRacing.raceTime += dt;

  const track = GDRacing.activeTrack;
  if (!track) return;

  GDRacing.updateAI(dt, track, playerCar);
  const gate = GDRacing.route.gates[GDRacing.currentCheckpointIdx];
  const dx = playerCar.x - gate.x, dz = playerCar.z - gate.z;
  const side = dx * gate.dir.x + dz * gate.dir.z;
  const across = dx * gate.dir.z - dz * gate.dir.x;
  // Require a forward crossing between the posts. A missed gate stays active.
  if (GDRacing.lastSide !== null && GDRacing.lastSide < 0 && side >= 0 && Math.abs(across) <= 8) {
    GDRacing.onCheckpointPassed(gate, onFinishCallback);
    GDRacing.lastSide = null;
  } else {
    GDRacing.lastSide = side;
  }

  // Check near-misses with traffic or AI
  GDRacing.checkNearMisses(playerCar);
};

GDRacing.onCheckpointPassed = function (pt, onFinishCallback) {
  const track = GDRacing.activeTrack;
  const numPts = track.checkpoints.length;

  GDRacing.playAudioTone(660, 0.12, 'sine');
  GDRacing.addNitro(15);
  if (GDRacing.currentCheckpointIdx < numPts - 1) GDRacing.showStuntToast('CHECKPOINT!', 'boost');

  GDRacing.splits.push(GDRacing.raceTime);
  GDRacing.currentCheckpointIdx = (GDRacing.currentCheckpointIdx + 1) % numPts;

  // Completed a lap
  if (GDRacing.currentCheckpointIdx === 0) {
    GDRacing.lapTimes.push(GDRacing.raceTime - GDRacing.lapStart);
    GDRacing.lapStart = GDRacing.raceTime;
    if (GDRacing.currentLap === GDRacing.lapsTotal) {
      GDRacing.currentCheckpointIdx = numPts - 1;
      GDRacing.finishRace(onFinishCallback);
      return;
    } else {
      GDRacing.currentLap++;
      GDRacing.showStuntToast(GDRacing.currentLap === GDRacing.lapsTotal ? 'FINAL LAP!' : 'LAP ' + GDRacing.currentLap, 'cheat');
      GDRacing.currentCheckpointIdx = 1;
    }
  }

  GDRacing.updateCheckpointVisuals();
};

GDRacing.finishRace = function (onFinishCallback) {
  GDRacing.raceState = 'finished';
  GDRacing.hideRaceHUD();
  document.getElementById('gateHelp').hidden = true;
  const pos = GDRacing.playerPosition;
  const win = pos === 1;
  const track = GDRacing.activeTrack;
  const reward = Math.round(track.rewardCoins * (win ? 1.5 : (pos === 2 ? 1.0 : (pos === 3 ? 0.75 : 0.4))));

  // Play win / lose fanfare
  if (win) {
    GDRacing.playVictoryFanfare();
  } else {
    GDRacing.playAudioTone(220, 0.4, 'triangle');
  }

  // Show results modal
  GDRacing.showResultsModal({
    modeName: track.name,
    position: pos,
    totalRacers: GDRacing.totalRacers,
    time: GDRacing.formatTime(GDRacing.raceTime),
    rewardCoins: reward,
    isWin: win
  });

  if (typeof onFinishCallback === 'function') {
    onFinishCallback(reward, win);
  }
};

/* ---------------------------------------------------------------- Near Miss Detection */
GDRacing.checkNearMisses = function (car) {
  // Award only after clearing a rival. Contact invalidates the entire pass.
  const now = GDRacing.raceTime*1000;
  GDRacing.aiRacers.forEach(function (ai) {
    if (ai.finished) return;
    const dx = ai.x-car.x, dz = ai.z-car.z;
    const dist = Math.hypot(dx,dz);
    const ahead = dx*Math.sin(car.heading)+dz*Math.cos(car.heading);
    if (dist>8) {
      ai.approaching = ai.touched = false;
    } else if (ahead>2 && dist<5.2 && car.speed>18) {
      ai.approaching = true;
    } else if (ai.approaching && ahead < -3) {
      ai.approaching = false;
      if (ai.touched || car.speed<18 || car.airborne || now-GDRacing.lastNearMissTime<800) return;
      GDRacing.lastNearMissTime = now;
      GDRacing.addNitro(18);
      GDRacing.showStuntToast('NEAR MISS +150', 'boost');
      GDRacing.score += 150;
      GDRacing.playAudioTone(520, 0.1, 'sawtooth');
    }
  });
};

/* ---------------------------------------------------------------- UI Helpers */
GDRacing.showRaceHUD = function () {
  const hud = document.getElementById('raceModeHUD');
  if (!hud) return;
  const race = GDRacing;
  const circuit = race.currentMode === 'circuit';
  const gates = race.activeTrack.checkpoints.length - 1;
  document.getElementById('rankBlock').hidden = race.totalRacers === 1;
  document.getElementById('hudRankTotal').textContent = ' / ' + race.totalRacers;
  document.getElementById('lapLabel').textContent = circuit ? 'Lap' : 'Gate';
  document.getElementById('hudLapTotal').textContent = ' / ' + (circuit ? race.lapsTotal : gates);
  document.getElementById('gateProgress').style.gap = gates>40 ? '1px' : gates>22 ? '2px' : '';
  document.getElementById('gateProgress').replaceChildren(...Array.from({length: gates}, () => document.createElement('i')));
  hud.style.display = 'flex';
};

GDRacing.hideRaceHUD = function () {
  const hud = document.getElementById('raceModeHUD');
  if (hud) hud.style.display = 'none';
  document.getElementById('raceCountdownBanner').style.display = 'none';
};

GDRacing.showStuntToast = function (text, type) {
  const toasts = document.getElementById('toasts');
  if (!toasts) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.innerHTML = '<b>' + text + '</b>';
  toasts.appendChild(el);
  setTimeout(function () {
    if (el.parentNode) el.parentNode.removeChild(el);
  }, 1800);
};

GDRacing.showResultsModal = function (res) {
  const modal = document.getElementById('raceResultsModal');
  if (!modal) return;
  
  document.getElementById('resTitle').textContent = res.isWin ? 'VICTORY!' : 'RACE FINISHED';
  document.getElementById('resTitle').className = res.isWin ? 'res-win' : 'res-finish';
  document.getElementById('resPos').textContent = res.position + (res.position === 1 ? 'ST' : (res.position === 2 ? 'ND' : (res.position === 3 ? 'RD' : 'TH')));
  document.getElementById('resTotal').textContent = '/ ' + res.totalRacers;
  document.getElementById('resTime').textContent = res.time;
  document.getElementById('resCoins').textContent = '+' + res.rewardCoins;
  
  const solo = GDRacing.currentMode === 'time';
  document.getElementById('resPos').parentElement.style.display = solo ? 'none' : '';
  if (solo) document.getElementById('resTitle').textContent = 'TIME TRIAL';
  document.getElementById('resBest').hidden = !solo;
  document.getElementById('raceInfo').hidden = document.getElementById('driftMeter').hidden = true;
  document.getElementById('resEvent').textContent = res.modeName;
  const details = document.getElementById('resDetails');
  details.replaceChildren();
  function row(label, value, personal=false) {
    const line = document.createElement('div');
    line.classList.toggle('personal',personal);
    const stat = document.createElement('b');
    stat.textContent = value;
    line.append(label,stat);
    details.append(line);
  }
  const r = GDRacing;
  if (solo) {
    let previous = 0;
    for (let i=1;i<=3;i++) {
      const end = r.splits[Math.ceil(i*r.splits.length/3)-1];
      row('Sector '+i,r.formatTime(end-previous));
      previous = end;
    }
  } else {
    if (r.currentMode==='circuit') row('Fastest lap',r.formatTime(Math.min(...r.lapTimes)));
    const field = [...r.aiRacers].sort((a,b)=>a.finished && b.finished ?
      a.finishTime-b.finishTime : b.progressScore-a.progressScore);
    field.splice(res.position-1,0,null);
    field.forEach((ai,i)=>row((i+1)+'   '+(ai ? ai.name : 'You'), !ai ? res.time :
      ai.finished ? r.formatTime(ai.finishTime) : 'Racing', !ai));
  }
  modal.style.display = 'flex';
};

GDRacing.formatTime = function (seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return (mins < 10 ? '0' : '') + mins + ':' + (secs < 10 ? '0' : '') + secs + '.' + (ms < 10 ? '0' : '') + ms;
};

/* ---------------------------------------------------------------- Web Audio Synthesizer */
GDRacing.audioCtx = null;
GDRacing.initAudio = function () {
  if (!GDRacing.audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) GDRacing.audioCtx = new AudioContext();
  }
  if (GDRacing.audioCtx && GDRacing.audioCtx.state === 'suspended') {
    GDRacing.audioCtx.resume();
  }
};

GDRacing.playAudioTone = function (freq, dur, type) {
  GDRacing.initAudio();
  const ctx = GDRacing.audioCtx;
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(gain);
    gain.connect(GDRacing.output || ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur);
  } catch (e) {}
};

GDRacing.playNitroSound = function (kind) {
  GDRacing.initAudio();
  const ctx = GDRacing.audioCtx;
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    
    if (kind === 'shockwave') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(750, now + 0.35);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(300, now);
      osc.frequency.exponentialRampToValueAtTime(900, now + 0.25);
      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.4);
    }
    osc.connect(gain);
    gain.connect(GDRacing.output || ctx.destination);
    osc.start();
    osc.stop(now + 0.6);
  } catch (e) {}
};

GDRacing.playVictoryFanfare = function () {
  [523.25, 659.25, 783.99, 1046.50].forEach(function (f, i) {
    setTimeout(function () {
      GDRacing.playAudioTone(f, 0.25, 'triangle');
    }, i * 120);
  });
};

// Initialize desktop controller WebSocket on page start
window.addEventListener('DOMContentLoaded', function () {
  GDRacing.initWebSocket();
});

})();
