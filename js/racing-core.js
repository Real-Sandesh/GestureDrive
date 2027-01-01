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
    targetAngle: 0,
    direction: 0,         // -1 left, 1 right
    duration: 0,
    minSpeed: 14          // m/s required to break traction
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
GDRacing.tracks = {
  circuit_downtown: {
    name: 'Metropolis Grand Prix',
    mode: 'circuit',
    laps: 2,
    rewardCoins: 250,
    checkpoints: [
      { x: -4, z: 0, name: 'Start/Finish' },
      { x: -4, z: 160, name: 'Turn 1' },
      { x: 160, z: 160, name: 'Skyline Stretch' },
      { x: 160, z: 320, name: 'Neon Underpass' },
      { x: 0, z: 320, name: 'Harbor Bend' },
      { x: -160, z: 320, name: 'Industrial Curve' },
      { x: -160, z: 160, name: 'Metro Straight' },
      { x: -160, z: 0, name: 'Final Hairpin' }
    ]
  },
  sprint_highway: {
    name: 'Coastal Sprint',
    mode: 'sprint',
    laps: 1,
    rewardCoins: 350,
    checkpoints: [
      { x: -4, z: -320, name: 'Starting Gate' },
      { x: -4, z: -160, name: 'Tunnel Exit' },
      { x: -4, z: 0, name: 'City Center' },
      { x: 160, z: 0, name: 'Bridge Approach' },
      { x: 160, z: 160, name: 'Overpass Ramp' },
      { x: 320, z: 160, name: 'Ocean Boulevard' },
      { x: 320, z: 320, name: 'Palm Strip' },
      { x: 320, z: 480, name: 'Finish Line' }
    ]
  },
  time_attack: {
    name: 'Apex Time Attack',
    mode: 'time',
    laps: 1,
    rewardCoins: 200,
    checkpoints: [
      { x: -4, z: 0, name: 'Gate 1' },
      { x: 160, z: 0, name: 'Gate 2' },
      { x: 160, z: 160, name: 'Gate 3' },
      { x: 0, z: 160, name: 'Gate 4' },
      { x: -4, z: 0, name: 'Finish' }
    ]
  }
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
GDRacing.updateDrift = function (car, input, keys, dt, S) {
  const d = GDRacing.drift;
  const speed = Math.abs(car.speed);
  const wantDrift = (keys.Space || (Math.abs(input.steer) > 0.55 && input.brake > 0)) && speed > d.minSpeed && !car.airborne;

  if (wantDrift) {
    if (!d.isDrifting) {
      d.isDrifting = true;
      d.duration = 0;
      d.direction = Math.sign(input.steer || car.steer || 1);
      GDRacing.playDriftScreech(true);
    }
    
    d.duration += dt;
    d.targetAngle = d.direction * Math.min(0.55, 0.22 + (speed / S.maxSpeed) * 0.3);
    d.angle += (d.targetAngle - d.angle) * Math.min(1, dt * 7.5);

    // Build nitro while drifting!
    GDRacing.addNitro(14 * dt);
    
    // Accumulate drift points
    const pts = Math.round(speed * 12 * dt);
    GDRacing.driftScore += pts;
    GDRacing.score += pts;
  } else {
    if (d.isDrifting) {
      d.isDrifting = false;
      GDRacing.playDriftScreech(false);
      if (d.duration > 0.6) {
        GDRacing.showStuntToast('DRIFT +' + Math.round(GDRacing.driftScore), 'boost');
        GDRacing.addNitro(10);
      }
      GDRacing.driftScore = 0;
    }
    // Return to neutral smoothly
    d.angle += (0 - d.angle) * Math.min(1, dt * 10);
  }

  car.driftAngle = d.angle;
};

/* ---------------------------------------------------------------- AI Opponents */
GDRacing.initAI = function (scene, track, count) {
  GDRacing.clearAI(scene);
  if (!track || !track.checkpoints || count <= 0) return;

  const defs = K.defs || [];
  const aiNames = ['Viper', 'Apex', 'Phantom', 'Blaze', 'Pulse', 'Specter', 'Tornado'];
  const startP = track.checkpoints[0];
  const nextP = track.checkpoints[1];
  const dirX = nextP.x - startP.x;
  const dirZ = nextP.z - startP.z;
  const heading = Math.atan2(dirX, dirZ);

  for (let i = 0; i < count; i++) {
    // Pick different vehicles from roster
    const def = defs[(i + 1) % defs.length];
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
      name: aiNames[i % aiNames.length],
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
      maxSpeed: def.phys.maxSpeed * (0.92 + Math.random() * 0.12),
      accel: def.phys.accel * (0.95 + Math.random() * 0.1),
      turnSpeed: def.phys.turn * 1.1,
      progressScore: 0
    });
  }
};

GDRacing.clearAI = function (scene) {
  GDRacing.aiRacers.forEach(function (ai) {
    if (ai.mesh && ai.mesh.parent) {
      scene.remove(ai.mesh);
    }
  });
  GDRacing.aiRacers = [];
};

GDRacing.updateAI = function (dt, track, playerCar) {
  if (!track || !track.checkpoints.length || GDRacing.raceState !== 'racing') return;

  const pts = track.checkpoints;
  const numPts = pts.length;

  GDRacing.aiRacers.forEach(function (ai) {
    if (ai.finished) {
      ai.speed = Math.max(0, ai.speed - 15 * dt);
      ai.mesh.position.set(ai.x, 0, ai.z);
      return;
    }

    const target = pts[ai.targetCheckpoint];
    const dx = target.x - ai.x;
    const dz = target.z - ai.z;
    const dist = Math.hypot(dx, dz);

    // Target checkpoint reached
    if (dist < 14) {
      ai.targetCheckpoint = (ai.targetCheckpoint + 1) % numPts;
      if (ai.targetCheckpoint === 0) {
        ai.laps++;
        if (track.mode === 'circuit' && ai.laps > GDRacing.lapsTotal) {
          ai.finished = true;
          ai.finishTime = GDRacing.raceTime;
        } else if (track.mode === 'sprint') {
          ai.finished = true;
          ai.finishTime = GDRacing.raceTime;
        }
      }
    }

    // Steering toward target
    const targetHeading = Math.atan2(dx, dz);
    let diff = targetHeading - ai.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    ai.steer = Math.max(-1, Math.min(1, diff * 2.2));
    ai.heading += ai.steer * ai.turnSpeed * dt;

    // Speed acceleration / corner braking
    const cornerSlowdown = Math.max(0.65, 1 - Math.abs(ai.steer) * 0.35);
    const targetSpeed = ai.maxSpeed * cornerSlowdown;
    if (ai.speed < targetSpeed) {
      ai.speed = Math.min(targetSpeed, ai.speed + ai.accel * dt);
    } else {
      ai.speed = Math.max(targetSpeed, ai.speed - 20 * dt);
    }

    ai.x += Math.sin(ai.heading) * ai.speed * dt;
    ai.z += Math.cos(ai.heading) * ai.speed * dt;

    ai.mesh.position.set(ai.x, 0, ai.z);
    ai.mesh.rotation.y = ai.heading;

    // Calculate ranking progress score
    ai.progressScore = ai.laps * 100000 + (ai.targetCheckpoint === 0 ? numPts : ai.targetCheckpoint) * 2000 - dist;

    // Opponent wheel & vehicle animation
    if (K.animateVehicle) {
      K.animateVehicle(ai.mesh, {
        speed: ai.speed,
        steer: ai.steer,
        accel: 10,
        night: 0,
        brake: 0,
        boost: 0,
        dt: dt
      });
    }
  });

  // Calculate player progress score and rank
  const playerTarget = pts[GDRacing.currentCheckpointIdx];
  const pDist = Math.hypot(playerTarget.x - playerCar.x, playerTarget.z - playerCar.z);
  const playerProgress = GDRacing.currentLap * 100000 + GDRacing.currentCheckpointIdx * 2000 - pDist;

  let pos = 1;
  GDRacing.aiRacers.forEach(function (ai) {
    if (ai.progressScore > playerProgress) pos++;
  });
  GDRacing.playerPosition = pos;
};

/* ---------------------------------------------------------------- 3D Checkpoint Gates */
GDRacing.buildCheckpointMeshes = function (scene, track) {
  GDRacing.clearCheckpointMeshes(scene);
  if (!track || !track.checkpoints) return;

  const pts = track.checkpoints;
  const numPts = pts.length;

  GDRacing.gateMaterialActive = new T.MeshBasicMaterial({ color: 0x4cc9ff, wireframe: false });
  GDRacing.gateMaterialNext = new T.MeshBasicMaterial({ color: 0xffaa00, transparent: true, opacity: 0.65 });

  pts.forEach(function (pt, idx) {
    const nextIdx = (idx + 1) % numPts;
    const nextPt = pts[nextIdx];
    const dx = nextPt.x - pt.x;
    const dz = nextPt.z - pt.z;
    const angle = Math.atan2(dx, dz) + Math.PI / 2;

    const gateGroup = new T.Group();
    gateGroup.position.set(pt.x, 0, pt.z);
    gateGroup.rotation.y = angle;

    // Left & Right luminous pillars
    const pillarGeo = new T.CylinderGeometry(0.5, 0.6, 9, 8);
    const leftPillar = new T.Mesh(pillarGeo, GDRacing.gateMaterialNext);
    leftPillar.position.set(-9, 4.5, 0);
    const rightPillar = new T.Mesh(pillarGeo, GDRacing.gateMaterialNext);
    rightPillar.position.set(9, 4.5, 0);
    gateGroup.add(leftPillar);
    gateGroup.add(rightPillar);

    // Crossbar
    const barGeo = new T.BoxGeometry(19, 1.2, 1.2);
    const bar = new T.Mesh(barGeo, GDRacing.gateMaterialNext);
    bar.position.set(0, 9, 0);
    gateGroup.add(bar);

    // Glowing gate banner
    const bannerGeo = new T.PlaneGeometry(16, 5);
    const bannerMat = new T.MeshBasicMaterial({
      color: 0x2288ff,
      transparent: true,
      opacity: 0.35,
      side: T.DoubleSide
    });
    const banner = new T.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, 6, 0);
    gateGroup.add(banner);

    gateGroup.userData = { idx: idx, isFinish: idx === 0, bannerMat: bannerMat };
    scene.add(gateGroup);
    GDRacing.checkpointObjects.push(gateGroup);
  });

  GDRacing.updateCheckpointVisuals();
};

GDRacing.updateCheckpointVisuals = function () {
  const cur = GDRacing.currentCheckpointIdx;
  const num = GDRacing.checkpointObjects.length;

  GDRacing.checkpointObjects.forEach(function (obj, i) {
    const isActive = i === cur;
    const isNext = i === (cur + 1) % num;
    
    obj.visible = (isActive || isNext);
    if (obj.userData.bannerMat) {
      if (isActive) {
        obj.userData.bannerMat.color.setHex(obj.userData.isFinish ? 0x46e29b : 0x4cc9ff);
        obj.userData.bannerMat.opacity = 0.55;
      } else {
        obj.userData.bannerMat.color.setHex(0xffaa00);
        obj.userData.bannerMat.opacity = 0.25;
      }
    }
  });
};

GDRacing.clearCheckpointMeshes = function (scene) {
  GDRacing.checkpointObjects.forEach(function (obj) {
    if (obj.parent) scene.remove(obj);
  });
  GDRacing.checkpointObjects = [];
};

/* ---------------------------------------------------------------- Race State Machine */
GDRacing.startMode = function (modeKey, scene, playerCar) {
  GDRacing.currentMode = modeKey;
  GDRacing.nitro.meter = 75;
  GDRacing.nitro.stage = 'none';
  GDRacing.nitro.perfectWindow = 0;
  GDRacing.score = 0;
  GDRacing.driftScore = 0;

  if (modeKey === 'free') {
    GDRacing.raceState = 'idle';
    GDRacing.clearCheckpointMeshes(scene);
    GDRacing.clearAI(scene);
    GDRacing.hideRaceHUD();
    return;
  }

  const trackKey = (modeKey === 'sprint') ? 'sprint_highway' :
                   (modeKey === 'time') ? 'time_attack' : 'circuit_downtown';
  const track = GDRacing.tracks[trackKey];
  GDRacing.activeTrack = track;
  GDRacing.lapsTotal = track.laps;
  GDRacing.currentLap = 1;
  GDRacing.currentCheckpointIdx = 1;
  GDRacing.raceTime = 0;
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
    if (cdEl) {
      cdEl.style.display = 'block';
      if (GDRacing.countdown > 2.6) {
        cdEl.textContent = '3';
        cdEl.className = 'countdown-num c3';
      } else if (GDRacing.countdown > 1.6) {
        cdEl.textContent = '2';
        cdEl.className = 'countdown-num c2';
      } else if (GDRacing.countdown > 0.6) {
        cdEl.textContent = '1';
        cdEl.className = 'countdown-num c1';
      } else if (GDRacing.countdown > 0) {
        cdEl.textContent = 'GO!';
        cdEl.className = 'countdown-num cgo';
      } else {
        cdEl.style.display = 'none';
        GDRacing.raceState = 'racing';
        GDRacing.playAudioTone(880, 0.4, 'sawtooth');
      }
    }
    return;
  }

  if (GDRacing.raceState !== 'racing') return;

  GDRacing.raceTime += dt;

  const track = GDRacing.activeTrack;
  if (!track) return;

  const targetPt = track.checkpoints[GDRacing.currentCheckpointIdx];
  const dist = Math.hypot(targetPt.x - playerCar.x, targetPt.z - playerCar.z);

  // Checkpoint crossed
  if (dist < 18) {
    GDRacing.onCheckpointPassed(targetPt, onFinishCallback);
  }

  // Update AI positions
  GDRacing.updateAI(dt, track, playerCar);

  // Check near-misses with traffic or AI
  GDRacing.checkNearMisses(playerCar);
};

GDRacing.onCheckpointPassed = function (pt, onFinishCallback) {
  const track = GDRacing.activeTrack;
  const numPts = track.checkpoints.length;

  GDRacing.playAudioTone(660, 0.12, 'sine');
  GDRacing.addNitro(15);
  GDRacing.showStuntToast('CHECKPOINT!', 'boost');

  GDRacing.currentCheckpointIdx = (GDRacing.currentCheckpointIdx + 1) % numPts;

  // Completed a lap
  if (GDRacing.currentCheckpointIdx === 0) {
    GDRacing.currentLap++;
    if (GDRacing.currentLap > GDRacing.lapsTotal) {
      GDRacing.finishRace(onFinishCallback);
      return;
    } else {
      GDRacing.showStuntToast('FINAL LAP!', 'cheat');
      GDRacing.currentCheckpointIdx = 1;
    }
  }

  GDRacing.updateCheckpointVisuals();
};

GDRacing.finishRace = function (onFinishCallback) {
  GDRacing.raceState = 'finished';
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
  const now = performance.now();
  if (now - GDRacing.lastNearMissTime < 800) return;
  if (Math.abs(car.speed) < 18) return;

  GDRacing.aiRacers.forEach(function (ai) {
    const dist = Math.hypot(ai.x - car.x, ai.z - car.z);
    if (dist > 2.6 && dist < 5.2) {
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
    gain.connect(ctx.destination);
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
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(now + 0.6);
  } catch (e) {}
};

GDRacing.playDriftScreech = function (start) {
  // subtle audio feedback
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
