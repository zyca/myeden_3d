import * as THREE from 'three';

/**
 * Procedural Canvas Micro-Detail Textures & Living Atmosphere Enhancer for Whiterun.
 * Eliminates flat plastic surfaces in both the main camera and every citizen's Eye-Cam,
 * and adds living clouds, soaring mountain hawks, warm flickering hearth flames, and water shimmer.
 */

function makeNoiseCanvas(size, drawFn) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  drawFn(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createProceduralTextures() {
  // 1. Organic Tundra Grass & Earth Grain (breaks up flat olive-tan slopes!)
  const terrainBump = makeNoiseCanvas(256, (ctx, s) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 4200; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      const r = 1 + Math.random() * 4.5;
      const v = 90 + Math.floor(Math.random() * 90);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, r, r * (0.6 + Math.random() * 1.4));
    }
    // Subtle grass tuft streaks
    ctx.strokeStyle = 'rgba(220,220,220,0.28)';
    for (let i = 0; i < 450; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (Math.random() - 0.5) * 4, y - 5 - Math.random() * 7);
      ctx.stroke();
    }
  });
  terrainBump.repeat.set(28, 28);

  // 2. Carved Nordic Stone Masonry Bump
  const stoneBump = makeNoiseCanvas(256, (ctx, s) => {
    ctx.fillStyle = '#7c7c7c';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const rowH = s / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 28;
      for (let x = -32; x < s + 32; x += 56) {
        const shade = 115 + Math.floor(Math.random() * 55);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x + offset + 2, r * rowH + 2, 52, rowH - 4);
      }
    }
    for (let i = 0; i < 2000; i++) {
      const v = 70 + Math.floor(Math.random() * 110);
      ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
    }
  });
  stoneBump.repeat.set(6, 6);

  // 3. Weathered Timber & Oak Grain Bump
  const woodBump = makeNoiseCanvas(256, (ctx, s) => {
    ctx.fillStyle = '#888888';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      const v = 95 + Math.floor(Math.sin(y * 0.25) * 22 + Math.random() * 38);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, s, 2);
    }
    ctx.fillStyle = 'rgba(40,40,40,0.45)';
    for (let p = 0; p < s; p += 42) ctx.fillRect(0, p, s, 2);
  });
  woodBump.repeat.set(4, 4);

  // 4. Woven Fabric / Thatch / Shingle Bump
  const clothBump = makeNoiseCanvas(128, (ctx, s) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 4) {
      for (let x = 0; x < s; x += 4) {
        const v = ((x + y) % 8 === 0) ? 165 : 105;
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 3, 3);
      }
    }
  });
  clothBump.repeat.set(5, 5);

  // 5. Water Shimmer Ripple Bump
  const waterBump = makeNoiseCanvas(256, (ctx, s) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 650; i++) {
      const x = Math.random() * s;
      const y = Math.random() * s;
      const w = 14 + Math.random() * 28;
      const v = 110 + Math.floor(Math.random() * 75);
      ctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
      ctx.fillRect(x, y, w, 2);
    }
  });
  waterBump.repeat.set(14, 14);

  return { terrainBump, stoneBump, woodBump, clothBump, waterBump };
}

export function enhanceWhiterunWorld(worldRoot, scene, navGraph) {
  const tex = createProceduralTextures();
  const waterMaterials = [];
  const noticePaperMeshes = [];
  const touchedMats = new Set();

  worldRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if ((obj.name || '').startsWith('NoticePaper')) {
      noticePaperMeshes.push(obj);
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const objName = (obj.name || '').toLowerCase();

    for (const mat of mats) {
      if (touchedMats.has(mat)) continue;
      touchedMats.add(mat);
      const mName = (mat.name || '').toLowerCase();

      if (mName.includes('water') || mName.includes('river') || objName.includes('river')) {
        mat.bumpMap = tex.waterBump;
        mat.bumpScale = 0.08;
        mat.roughness = 0.16;
        mat.metalness = 0.12;
        waterMaterials.push(mat);
      } else if (mName.includes('grass') || mName.includes('tundra') || mName.includes('ground') || mName.includes('terrain') || mName.includes('dirt') || mName.includes('rock') || mName.includes('mountain')) {
        mat.bumpMap = tex.terrainBump;
        mat.bumpScale = mName.includes('rock') || mName.includes('mountain') ? 0.35 : 0.22;
        mat.roughness = Math.max(0.84, mat.roughness || 0.88);
      } else if (mName.includes('stone') || mName.includes('cobble') || mName.includes('wall') || mName.includes('plaster') || mName.includes('brick')) {
        mat.bumpMap = tex.stoneBump;
        mat.bumpScale = 0.18;
        mat.roughness = Math.max(0.76, mat.roughness || 0.82);
      } else if (mName.includes('wood') || mName.includes('timber') || mName.includes('bark') || mName.includes('oak') || mName.includes('plank')) {
        mat.bumpMap = tex.woodBump;
        mat.bumpScale = 0.14;
        mat.roughness = Math.max(0.72, mat.roughness || 0.78);
      } else if (mName.includes('roof') || mName.includes('thatch') || mName.includes('cloth') || mName.includes('canopy') || mName.includes('banner') || mName.includes('carpet')) {
        mat.bumpMap = tex.clothBump;
        mat.bumpScale = 0.12;
        mat.roughness = Math.max(0.82, mat.roughness || 0.86);
      } else if (mName.includes('warmwindow')) {
        // Softer candlelit amber glow instead of stark white rectangles
        mat.color = new THREE.Color(0xffc978);
        mat.emissive = new THREE.Color(0xff9c3a);
        mat.roughness = 0.35;
      }
      mat.needsUpdate = true;
    }
  });

  // 1. High-Altitude Drifting Nordic Clouds
  const clouds = [];
  const cloudMat = new THREE.MeshLambertMaterial({
    color: 0xf4eee6,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  for (let i = 0; i < 14; i++) {
    const g = new THREE.Group();
    const puffs = 3 + (i % 3);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(8 + Math.random() * 7, 10, 8), cloudMat);
      m.position.set((p - 1) * 9, (Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 5);
      m.scale.set(1.8, 0.34, 1.0);
      g.add(m);
    }
    const cx = -130 + Math.random() * 260;
    const cy = 68 + Math.random() * 24;
    const cz = -140 + Math.random() * 220;
    g.position.set(cx, cy, cz);
    scene.add(g);
    clouds.push({ group: g, speed: 0.55 + Math.random() * 0.55 });
  }

  // 2. Soaring Mountain Hawks circling high above Dragonsreach & the Valley
  const hawks = [];
  const hawkMat = new THREE.MeshBasicMaterial({ color: 0x2b241d, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const hGroup = new THREE.Group();
    const wingGeo = new THREE.PlaneGeometry(0.95, 0.28);
    const wingL = new THREE.Mesh(wingGeo, hawkMat);
    wingL.position.x = -0.45;
    wingL.rotation.x = -Math.PI / 2;
    const wingR = new THREE.Mesh(wingGeo, hawkMat);
    wingR.position.x = 0.45;
    wingR.rotation.x = -Math.PI / 2;
    hGroup.add(wingL, wingR);
    scene.add(hGroup);
    hawks.push({
      group: hGroup,
      wingL,
      wingR,
      cx: (i % 2 === 0 ? -8 : 24) + (Math.random() - 0.5) * 18,
      cz: -26 + (i * -14),
      y: 26 + i * 4.5,
      radius: 18 + i * 6,
      angle: i * 1.6,
      speed: 0.14 + Math.random() * 0.06,
    });
  }

  // 3. Soft Flickering Hearth & Brazier Flames (subtle embers instead of oversized geometric cone!)
  const flames = [];
  const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xffd26a, transparent: true, opacity: 0.72 });
  const flameOuterMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a, transparent: true, opacity: 0.45 });
  for (const b of navGraph?.braziers || []) {
    const fg = new THREE.Group();
    fg.position.set(b.pos[0], b.pos[1] - 0.24, b.pos[2]);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.42, 7), flameOuterMat);
    outer.position.y = 0.18;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.26, 6), flameInnerMat);
    inner.position.y = 0.13;
    fg.add(outer, inner);
    scene.add(fg);
    flames.push({ group: fg, outer, inner, phase: Math.random() * 6.28 });
  }

  // 4. Dynamic Parchment Ink Writing on the 3D Town Noticeboard Papers!
  function updateNoticeboardTexture(notes = []) {
    if (noticePaperMeshes.length === 0) return;
    noticePaperMeshes.forEach((mesh, idx) => {
      const note = notes[idx % Math.max(1, notes.length)];
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 320;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#e5d4b0';
      ctx.fillRect(0, 0, 256, 320);
      ctx.strokeStyle = '#9e855c';
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, 240, 304);
      // Wax seal dot at top
      ctx.fillStyle = '#9a2824';
      ctx.beginPath();
      ctx.arc(128, 32, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d1e12';
      ctx.font = 'bold 20px Georgia, serif';
      ctx.fillText(note ? `${note.author}:` : 'Whiterun Notice:', 22, 74);
      ctx.font = '16px Georgia, serif';
      const words = (note ? note.text : 'Town orders & market prices posted daily.').split(' ');
      let line = '';
      let y = 108;
      for (const w of words) {
        if ((line + w).length > 22) {
          ctx.fillText(line.trim(), 22, y);
          line = w + ' ';
          y += 24;
          if (y > 290) break;
        } else {
          line += w + ' ';
        }
      }
      if (line.trim() && y <= 290) ctx.fillText(line.trim(), 22, y);
      const paperTex = new THREE.CanvasTexture(c);
      paperTex.colorSpace = THREE.SRGBColorSpace;
      mesh.material = new THREE.MeshStandardMaterial({
        map: paperTex,
        roughness: 0.9,
        metalness: 0.0,
      });
    });
  }

  return {
    updateNoticeboardTexture,
    update(dt, elapsed, dayFactor) {
      // Gentle river ripple flow
      tex.waterBump.offset.x = (elapsed * 0.04) % 1;
      tex.waterBump.offset.y = (elapsed * 0.018) % 1;

      // Drifting clouds tinted by daylight
      cloudMat.opacity = 0.18 + dayFactor * 0.30;
      for (const c of clouds) {
        c.group.position.x += c.speed * dt;
        if (c.group.position.x > 165) c.group.position.x = -165;
      }

      // Soaring hawks
      for (const h of hawks) {
        h.angle += h.speed * dt;
        const nx = h.cx + Math.cos(h.angle) * h.radius;
        const nz = h.cz + Math.sin(h.angle) * h.radius;
        h.group.position.set(nx, h.y + Math.sin(elapsed * 0.5 + h.angle) * 1.1, nz);
        h.group.rotation.y = -h.angle;
        const flap = Math.sin(elapsed * 3.8 + h.angle * 2) * 0.22;
        h.wingL.rotation.z = flap;
        h.wingR.rotation.z = -flap;
      }

      // Flickering flame tongues
      for (const f of flames) {
        const s1 = 0.85 + 0.28 * Math.sin(elapsed * 11.0 + f.phase);
        const s2 = 0.88 + 0.22 * Math.cos(elapsed * 15.0 + f.phase);
        f.outer.scale.set(0.92 + 0.12 * s2, s1, 0.92 + 0.12 * s2);
        f.inner.scale.set(0.9, s2, 0.9);
      }
    },
  };
}
