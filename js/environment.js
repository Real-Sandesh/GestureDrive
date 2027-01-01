/* Reusable scene effects. All geometry is shared or bounded for long drives. */
(function (T) {
'use strict';

function createWeather(scene, mode) {
  const dryInterval = () => 240 + Math.random() * 300;
  const rain = {value: mode === 'rain' ? 1 : 0}, wet = {value: rain.value};
  let countdown = dryInterval(), shower = false;
  const clock = {value:0};
  const geo = new T.BufferGeometry(), drops = new Float32Array(1800 * 6);
  for (let i = 0; i < drops.length; i += 6) {
    const x = Math.random()*50, z = Math.random()*50, y = Math.random()*16;
    drops.set([x,y,z,x,y,z],i);
  }
  geo.setAttribute('position', new T.BufferAttribute(drops,3));
  geo.setAttribute('tip', new T.BufferAttribute(Float32Array.from({length:drops.length/3}, (_,i) => i%2),1));
  const mat = new T.ShaderMaterial({
    uniforms:{rain,clock}, transparent:true, depthWrite:false,
    vertexShader:`
      uniform float clock;
      attribute float tip;
      varying float fade;
      void main(){
        vec3 p = position + vec3(2.3,-24.,1.1)*clock;
        p.xz = mod(p.xz - cameraPosition.xz + 25.,50.) - 25.;
        fade = (1.-smoothstep(12.,25.,length(p.xz))) * (.2 + tip*.8);
        p.xz += cameraPosition.xz;
        p.y = mod(p.y,16.) + max(0.,cameraPosition.y-6.);
        p += vec3(-.045,.48,-.022)*tip;
        gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
      }`,
    fragmentShader:`
      uniform float rain;
      varying float fade;
      void main(){
        gl_FragColor=vec4(.54,.68,.82,fade*rain*.45);
        #include <encodings_fragment>
      }`
  });
  const lines = new T.LineSegments(geo,mat);
  lines.frustumCulled = false;
  lines.visible = false;
  lines.renderOrder = 5;
  scene.add(lines);
  return {
    rain, wet,
    setMode(next) {
      mode = next;
      shower = false;
      countdown = dryInterval();
      if (mode === 'dry') rain.value = wet.value = 0;
      if (mode === 'rain') rain.value = wet.value = 1;
    },
    update(dt, low) {
      if (mode === 'auto' && (countdown -= dt) <= 0) {
        shower = !shower;
        countdown = shower ? 28 + Math.random()*24 : dryInterval();
      }
      const target = mode === 'rain' || shower ? 1 : 0;
      rain.value += (target-rain.value)*(1-Math.exp(-dt*.55));
      wet.value += (rain.value-wet.value)*(1-Math.exp(-dt*(target ? .23 : .05)));
      lines.visible = rain.value > .01;
      if (lines.visible) {
        clock.value += dt;
        geo.setDrawRange(0,low ? 1400 : 3600);
      }
    }
  };
}

// Two connected ribbons for cars, one for bikes. Recycle the oldest segments.
function createTracks(scene) {
  const capacity = 1200, vertices = new Float32Array(capacity*18);
  const geo = new T.BufferGeometry();
  const attr = new T.BufferAttribute(vertices,3).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position',attr);
  geo.setDrawRange(0,0);
  const mesh = new T.Mesh(geo,new T.MeshBasicMaterial({
    color:0x030507, transparent:true, opacity:.66, depthWrite:false,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1, side:T.DoubleSide
  }));
  mesh.frustumCulled = false;
  scene.add(mesh);
  let cursor = 0, previous = null;
  return {
    reset(clear) {
      previous = null;
      if (clear) { cursor=0; geo.setDrawRange(0,0); }
    },
    update(car,spec,bike,slip,wet) {
      if (slip < .18) { previous=null; return; }
      const dx = Math.sin(car.heading), dz = Math.cos(car.heading);
      const rear = bike ? spec.zR : spec.wheels.rear.z;
      const point = {x:car.x+dx*rear, z:car.z+dz*rear, dx, dz};
      const distance = previous ? Math.hypot(point.x-previous.x,point.z-previous.z) : Infinity;
      if (distance < .14) return;
      if (distance < 6) {
        const half = bike ? .07 : spec.wheels.rear.w*.47;
        const offset = bike ? 0 : spec.wheels.rear.x;
        for (const side of bike ? [0] : [-1,1]) {
          let i = (cursor++ % capacity)*18;
          const write = (p,k) => {
            const lateral = side*offset + k*half;
            vertices[i++]=p.x+p.dz*lateral;
            vertices[i++]=.137;
            vertices[i++]=p.z-p.dx*lateral;
          };
          write(previous,-1); write(previous,1); write(point,1);
          write(previous,-1); write(point,1); write(point,-1);
        }
        mesh.material.opacity = .64-.21*wet;
        geo.setDrawRange(0,Math.min(capacity,cursor)*6);
        attr.needsUpdate=true;
      }
      previous=point;
    }
  };
}

// Clustered crowns and uneven branch tips replace perfectly round silhouettes.
function treeGeometries(merge,rand) {
  const trunk = [new T.CylinderGeometry(.31,.66,1,8)];
  const crown = [], pine = [];
  for (let i=0;i<6;i++) {
    const angle = i*2.4;
    const limb = new T.CylinderGeometry(.065,.15,.97,5);
    limb.rotateZ(-.85);
    limb.translate(.34,.43+rand()*.17,0);
    limb.rotateY(angle);
    trunk.push(limb);
    const lobe = new T.IcosahedronGeometry(.54+rand()*.19,0);
    lobe.translate(Math.cos(angle)*.48,rand()*.47-.18,Math.sin(angle)*.48);
    crown.push(lobe);
  }
  const top = new T.IcosahedronGeometry(.74,1);
  top.translate(0,.44,0); crown.push(top);
  for (let i=0;i<3;i++) {
    const tier = new T.ConeGeometry(1-i*.24,.65,13);
    const pos = tier.attributes.position;
    for (let j=0;j<pos.count;j++) {
      const x=pos.getX(j), z=pos.getZ(j);
      if (x*x+z*z < .001) continue;
      const a=Math.atan2(z,x), scale=.92+.16*Math.sin(6*a+i);
      pos.setXYZ(j,x*scale,pos.getY(j)+.076*Math.sin(5*a),z*scale);
    }
    tier.rotateY(i*.8); tier.translate(0,i*.19-.18,0);
    tier.computeVertexNormals(); pine.push(tier);
  }
  return {trunk:merge(trunk), pine:merge(pine), crown:merge(crown)};
}
window.GDEnvironment = {createWeather,createTracks,treeGeometries};
})(THREE);
