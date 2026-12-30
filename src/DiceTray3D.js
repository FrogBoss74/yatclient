import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// Tray dimensions must match server/dicePhysics.js
const TRAY = {
  width: 9.0,
  depth: 6.4,
  dieSize: 1.0,
};

// Target upright quaternion for each face value on +Y (matches server/dicePhysics.js)
const VALUE_TO_QUAT = {
  1: new THREE.Quaternion(0, 0, 0, 1),
  6: new THREE.Quaternion(1, 0, 0, 0),
  2: new THREE.Quaternion(0, 0, Math.SQRT1_2, Math.SQRT1_2),
  5: new THREE.Quaternion(0, 0, -Math.SQRT1_2, Math.SQRT1_2),
  3: new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2),
  4: new THREE.Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2),
};

function getHoldSlotPosition(index) {
  const spacing = 1.45;
  const startX = -((5 - 1) * spacing) / 2;
  return new THREE.Vector3(startX + index * spacing, TRAY.dieSize / 2, TRAY.depth / 2 + 1.15);
}

function getDefaultRestPosition(index) {
  const spacing = 1.5;
  const startX = -((5 - 1) * spacing) / 2;
  return new THREE.Vector3(startX + index * spacing, TRAY.dieSize / 2, 0);
}

// High-DPI canvas texture for a die face (1..6)
function createPipTexture(value) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);

  const pipPositions = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.27, 0.23], [0.73, 0.23], [0.27, 0.5], [0.73, 0.5], [0.27, 0.77], [0.73, 0.77]],
  };

  const radius = value === 1 ? 30 : 22;
  const color = value === 1 ? '#b71c1c' : '#181c20';

  for (const [nx, ny] of pipPositions[value]) {
    const cx = nx * size;
    const cy = ny * size;

    // Subtle carved rim shadow
    ctx.beginPath();
    ctx.arc(cx, cy + 2, radius + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill();

    // Main pip
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    // Subtle specular glint inside pip
    ctx.beginPath();
    ctx.arc(cx - radius * 0.25, cy - radius * 0.25, radius * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// Rich procedural mahogany / walnut wood grain + bump texture
function createWoodTextures() {
  const width = 512;
  const height = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bCtx = bumpCanvas.getContext('2d');

  // Warm mahogany base
  ctx.fillStyle = '#5a2d16';
  ctx.fillRect(0, 0, width, height);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, width, height);

  // Flowing wood grain bands
  for (let y = 0; y < height; y++) {
    const wave =
      Math.sin(y * 0.045) * 14 +
      Math.sin(y * 0.13 + 1.4) * 5 +
      Math.cos(y * 0.02) * 9;
    const tone = Math.sin((y + wave) * 0.18);
    const r = Math.round(86 + tone * 24 + (Math.random() - 0.5) * 6);
    const g = Math.round(44 + tone * 14 + (Math.random() - 0.5) * 4);
    const b = Math.round(21 + tone * 7 + (Math.random() - 0.5) * 3);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y, width, 1);

    const bv = Math.round(128 + tone * 34);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(0, y, width, 1);
  }

  // Fine dark wood pores & fibers
  for (let i = 0; i < 1200; i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const len = 18 + Math.random() * 75;
    const dark = Math.random() > 0.35;
    ctx.fillStyle = dark ? 'rgba(28, 11, 4, 0.22)' : 'rgba(155, 92, 48, 0.15)';
    ctx.fillRect(x, y, len, 1.3);

    bCtx.fillStyle = dark ? 'rgba(70,70,70,0.28)' : 'rgba(180,180,180,0.18)';
    bCtx.fillRect(x, y, len, 1.2);
  }

  // Subtle organic wood knot
  const knotX = width * 0.65;
  const knotY = height * 0.35;
  for (let r = 42; r > 4; r -= 4) {
    ctx.beginPath();
    ctx.ellipse(knotX, knotY, r * 1.9, r * 0.55, 0.08, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(34, 14, 5, 0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

// Lush emerald velvet baize with subtle vignette & gold inlay border
function createVelvetTexture() {
  const width = 512;
  const height = 384;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Deep radial velvet lighting gradient
  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.45,
    30,
    width * 0.5,
    height * 0.5,
    width * 0.65
  );
  grad.addColorStop(0, '#1f6f46');
  grad.addColorStop(0.65, '#145333');
  grad.addColorStop(1, '#0c3620');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Soft velvet nap fibers
  for (let i = 0; i < 14000; i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    ctx.fillStyle =
      Math.random() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.065)';
    ctx.fillRect(x, y, 2, 1.5);
  }

  // Subtle inlaid brass/gold casino line around the felt
  ctx.strokeStyle = 'rgba(212, 168, 83, 0.32)';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, width - 40, height - 40);
  ctx.strokeStyle = 'rgba(212, 168, 83, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(27, 27, width - 54, height - 54);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

function createDieMesh(index, pipTextures) {
  const group = new THREE.Group();
  group.userData.dieIndex = index;

  const bodyGeo = new RoundedBoxGeometry(1, 1, 1, 5, 0.15);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xfbf5e8,
    roughness: 0.2,
    metalness: 0.04,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.userData.dieIndex = index;
  group.add(bodyMesh);
  group.userData.bodyMat = bodyMat;

  // 6 face planes matching server/dicePhysics.js FACE_NORMALS:
  // +Y=1, -Y=6, +X=2, -X=5, +Z=3, -Z=4
  const faceDefs = [
    { val: 1, pos: [0, 0.502, 0], rot: [-Math.PI / 2, 0, 0] },
    { val: 6, pos: [0, -0.502, 0], rot: [Math.PI / 2, 0, 0] },
    { val: 2, pos: [0.502, 0, 0], rot: [0, Math.PI / 2, 0] },
    { val: 5, pos: [-0.502, 0, 0], rot: [0, -Math.PI / 2, 0] },
    { val: 3, pos: [0, 0, 0.502], rot: [0, 0, 0] },
    { val: 4, pos: [0, 0, -0.502], rot: [0, Math.PI, 0] },
  ];

  const planeGeo = new THREE.PlaneGeometry(0.78, 0.78);
  for (const f of faceDefs) {
    const mat = new THREE.MeshBasicMaterial({
      map: pipTextures[f.val],
      transparent: true,
      depthWrite: false,
    });
    const plane = new THREE.Mesh(planeGeo, mat);
    plane.position.set(...f.pos);
    plane.rotation.set(...f.rot);
    plane.userData.dieIndex = index;
    group.add(plane);
  }

  return group;
}

// Gentle Web Audio wooden dice clatter sound
function playRollSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const hitTimes = [0.05, 0.14, 0.21, 0.31, 0.44, 0.58, 0.74, 0.92];
    hitTimes.forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220 + Math.random() * 240, now + offset);
      osc.frequency.exponentialRampToValueAtTime(90, now + offset + 0.045);

      const vol = Math.max(0.015, 0.11 - idx * 0.011);
      gain.gain.setValueAtTime(vol, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.05);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.055);
    });

    setTimeout(() => ctx.close().catch(() => {}), 1400);
  } catch {
    // Ignore autoplay restrictions
  }
}

export default function DiceTray3D({
  diceValues,
  holdMask,
  rollPacket,
  finalStates,
  canHold,
  soundEnabled = true,
  onToggleHold,
  onAnimationStateChange,
}) {
  const mountRef = useRef(null);
  const stateRef = useRef({
    diceValues,
    holdMask,
    finalStates,
    canHold,
    onToggleHold,
    onAnimationStateChange,
    soundEnabled,
  });

  useEffect(() => {
    stateRef.current = {
      diceValues,
      holdMask,
      finalStates,
      canHold,
      onToggleHold,
      onAnimationStateChange,
      soundEnabled,
    };
  }, [diceValues, holdMask, finalStates, canHold, onToggleHold, onAnimationStateChange, soundEnabled]);

  const animRef = useRef({
    active: false,
    rollId: 0,
    frames: null,
    frameRate: 30,
    startTime: 0,
  });

  useEffect(() => {
    if (!rollPacket || !rollPacket.frames || rollPacket.rollId === animRef.current.rollId) {
      return;
    }
    animRef.current = {
      active: true,
      rollId: rollPacket.rollId,
      frames: rollPacket.frames,
      frameRate: rollPacket.frameRate || 30,
      startTime: performance.now(),
    };
    if (stateRef.current.onAnimationStateChange) {
      stateRef.current.onAnimationStateChange(true);
    }
    if (stateRef.current.soundEnabled) {
      playRollSound();
    }
  }, [rollPacket]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 390;

    // Scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b141c);

    // Camera — fills viewport edge-to-edge on both desktop and portrait mobile phones
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    function updateCameraForAspect(w, h) {
      const aspect = w / Math.max(h, 1);
      camera.aspect = aspect;
      if (aspect < 1.15) {
        // Portrait / square mobile phone: steeper overhead angle so the ~10.2x9.5 tray fills the full width
        camera.fov = 46;
        const distScale = 1.05 / Math.max(aspect, 0.72);
        camera.position.set(0, 13.0 * distScale, 4.0 * distScale);
        camera.lookAt(0, 0, 0.75);
      } else {
        // Desktop / landscape
        camera.fov = 40;
        const zoomOut = aspect < 1.45 ? 1.45 / aspect : 1;
        camera.position.set(0, 11.4 * zoomOut, 9.0 * zoomOut);
        camera.lookAt(0, 0, 0.65);
      }
      camera.updateProjectionMatrix();
    }
    updateCameraForAspect(width, height);

    // Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    // Warm tabletop lighting
    const ambient = new THREE.AmbientLight(0xfff4e0, 0.52);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.15);
    keyLight.position.set(4.5, 14.5, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 30;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xc2e2ff, 0.38);
    rimLight.position.set(-7, 9, -5);
    scene.add(rimLight);

    const warmGlow = new THREE.PointLight(0xffcf87, 0.45, 22);
    warmGlow.position.set(0, 7.5, 1.5);
    scene.add(warmGlow);

    // Procedural materials
    const { map: woodMap, bumpMap: woodBump } = createWoodTextures();
    const woodMat = new THREE.MeshStandardMaterial({
      map: woodMap,
      bumpMap: woodBump,
      bumpScale: 0.035,
      roughness: 0.36,
      metalness: 0.06,
    });

    const darkWoodMat = new THREE.MeshStandardMaterial({
      map: woodMap,
      bumpMap: woodBump,
      bumpScale: 0.025,
      color: 0x9e7458,
      roughness: 0.46,
      metalness: 0.05,
    });

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9b15f,
      roughness: 0.25,
      metalness: 0.85,
    });

    const velvetTex = createVelvetTexture();
    const velvetMat = new THREE.MeshStandardMaterial({
      map: velvetTex,
      roughness: 0.94,
      metalness: 0.0,
    });

    const innerFeltMat = new THREE.MeshStandardMaterial({
      color: 0x11472a,
      roughness: 0.95,
      metalness: 0.0,
    });

    // Velvet tray floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(TRAY.width, 0.3, TRAY.depth), velvetMat);
    floor.position.set(0, -0.15, 0);
    floor.receiveShadow = true;
    scene.add(floor);

    // Realistic beveled wooden frame walls
    const rimH = 1.25;
    const rimT = 0.62;
    const halfW = TRAY.width / 2;
    const halfD = TRAY.depth / 2;

    const wallDefs = [
      { size: [TRAY.width + rimT * 2, rimH, rimT], pos: [0, rimH / 2 - 0.15, -halfD - rimT / 2] },
      { size: [TRAY.width + rimT * 2, rimH, rimT], pos: [0, rimH / 2 - 0.15, halfD + rimT / 2] },
      { size: [rimT, rimH, TRAY.depth], pos: [-halfW - rimT / 2, rimH / 2 - 0.15, 0] },
      { size: [rimT, rimH, TRAY.depth], pos: [halfW + rimT / 2, rimH / 2 - 0.15, 0] },
    ];
    for (const r of wallDefs) {
      const geo = new RoundedBoxGeometry(r.size[0], r.size[1], r.size[2], 3, 0.09);
      const mesh = new THREE.Mesh(geo, woodMat);
      mesh.position.set(...r.pos);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }

    // Inner padded green velvet cushion strips lining the wooden tray walls
    const padH = 0.72;
    const padT = 0.08;
    const padDefs = [
      { size: [TRAY.width, padH, padT], pos: [0, padH / 2, -halfD + padT / 2] },
      { size: [TRAY.width, padH, padT], pos: [0, padH / 2, halfD - padT / 2] },
      { size: [padT, padH, TRAY.depth], pos: [-halfW + padT / 2, padH / 2, 0] },
      { size: [padT, padH, TRAY.depth], pos: [halfW - padT / 2, padH / 2, 0] },
    ];
    for (const p of padDefs) {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(...p.size), innerFeltMat);
      pad.position.set(...p.pos);
      pad.receiveShadow = true;
      scene.add(pad);
    }

    // Polished brass corner caps & decorative studs on the wooden tray
    const cornerPositions = [
      [-halfW - rimT / 2, rimH - 0.14, -halfD - rimT / 2],
      [halfW + rimT / 2, rimH - 0.14, -halfD - rimT / 2],
      [-halfW - rimT / 2, rimH - 0.14, halfD + rimT / 2],
      [halfW + rimT / 2, rimH - 0.14, halfD + rimT / 2],
    ];
    const cornerCapGeo = new RoundedBoxGeometry(rimT + 0.06, 0.12, rimT + 0.06, 2, 0.03);
    const studGeo = new THREE.CylinderGeometry(0.08, 0.09, 0.06, 16);
    for (const cp of cornerPositions) {
      const cap = new THREE.Mesh(cornerCapGeo, brassMat);
      cap.position.set(cp[0], cp[1], cp[2]);
      cap.castShadow = true;
      scene.add(cap);

      const stud = new THREE.Mesh(studGeo, brassMat);
      stud.position.set(cp[0], cp[1] + 0.07, cp[2]);
      scene.add(stud);
    }

    // Carved wooden front "HELD DICE" ledge with recessed velvet pockets & brass rings
    const holdLedgeGeo = new RoundedBoxGeometry(TRAY.width + rimT * 2, 0.42, 1.85, 3, 0.08);
    const holdLedge = new THREE.Mesh(holdLedgeGeo, darkWoodMat);
    holdLedge.position.set(0, -0.21, halfD + rimT + 0.72);
    holdLedge.castShadow = true;
    holdLedge.receiveShadow = true;
    scene.add(holdLedge);

    const pocketGeo = new THREE.CircleGeometry(0.5, 28);
    const ringGeo = new THREE.TorusGeometry(0.52, 0.035, 10, 28);
    for (let i = 0; i < 5; i++) {
      const slotPos = getHoldSlotPosition(i);

      const pocket = new THREE.Mesh(pocketGeo, innerFeltMat);
      pocket.rotation.x = -Math.PI / 2;
      pocket.position.set(slotPos.x, 0.008, slotPos.z);
      pocket.receiveShadow = true;
      scene.add(pocket);

      const ring = new THREE.Mesh(ringGeo, brassMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(slotPos.x, 0.02, slotPos.z);
      scene.add(ring);
    }

    // Create 5 dice meshes
    const pipTextures = {};
    for (let v = 1; v <= 6; v++) {
      pipTextures[v] = createPipTexture(v);
    }

    const diceMeshes = [];
    for (let i = 0; i < 5; i++) {
      const die = createDieMesh(i, pipTextures);
      die.position.copy(getDefaultRestPosition(i));
      die.quaternion.copy(VALUE_TO_QUAT[(i % 6) + 1]);
      scene.add(die);
      diceMeshes.push(die);
    }

    // Raycaster for click/tap-to-hold (ignores touch scroll gestures)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let hoveredIndex = -1;
    let downPos = null;

    function getHitDieIndex(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(diceMeshes, true);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.dieIndex;
        if (typeof idx === 'number') return idx;
      }
      return -1;
    }

    function handlePointerMove(e) {
      if (e.pointerType === 'touch') return;
      if (animRef.current.active || !stateRef.current.canHold) {
        hoveredIndex = -1;
        renderer.domElement.style.cursor = 'default';
        return;
      }
      hoveredIndex = getHitDieIndex(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hoveredIndex >= 0 ? 'pointer' : 'default';
    }

    function handlePointerDown(e) {
      downPos = { x: e.clientX, y: e.clientY };
    }

    function handlePointerUp(e) {
      if (!downPos) return;
      const dx = e.clientX - downPos.x;
      const dy = e.clientY - downPos.y;
      downPos = null;
      // Ignore if the user was scrolling instead of tapping
      if (Math.hypot(dx, dy) > 12) return;
      if (animRef.current.active || !stateRef.current.canHold) return;
      const idx = getHitDieIndex(e.clientX, e.clientY);
      if (idx >= 0 && stateRef.current.onToggleHold) {
        stateRef.current.onToggleHold(idx);
      }
    }

    renderer.domElement.style.touchAction = 'pan-x pan-y';
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        updateCameraForAspect(w, h);
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const qA = new THREE.Quaternion();
    const qB = new THREE.Quaternion();
    const targetPos = new THREE.Vector3();
    const targetQuat = new THREE.Quaternion();

    const colorNormal = new THREE.Color(0xfbf5e8);
    const colorHeld = new THREE.Color(0xffe599);
    const colorHover = new THREE.Color(0xe3f6ff);

    let rafId = 0;
    function animate(now) {
      rafId = requestAnimationFrame(animate);

      const { holdMask: curHold, diceValues: curVals, finalStates: curFinals, canHold: allowHold } =
        stateRef.current;

      for (let i = 0; i < 5; i++) {
        const mat = diceMeshes[i].userData.bodyMat;
        if (curHold && curHold[i]) {
          mat.color.lerp(colorHeld, 0.2);
          mat.emissive.setHex(0x3a2800);
        } else if (!animRef.current.active && allowHold && hoveredIndex === i) {
          mat.color.lerp(colorHover, 0.25);
          mat.emissive.setHex(0x102838);
        } else {
          mat.color.lerp(colorNormal, 0.2);
          mat.emissive.setHex(0x000000);
        }
      }

      if (animRef.current.active && animRef.current.frames) {
        const frames = animRef.current.frames;
        const elapsedSec = (now - animRef.current.startTime) / 1000;
        const floatFrame = elapsedSec * animRef.current.frameRate;
        const idxA = Math.floor(floatFrame);

        if (idxA >= frames.length - 1) {
          const last = frames[frames.length - 1];
          for (let i = 0; i < 5; i++) {
            const d = last[i];
            diceMeshes[i].position.set(d[0], d[1], d[2]);
            diceMeshes[i].quaternion.set(d[3], d[4], d[5], d[6]);
          }
          animRef.current.active = false;
          if (stateRef.current.onAnimationStateChange) {
            stateRef.current.onAnimationStateChange(false);
          }
        } else {
          const idxB = idxA + 1;
          const alpha = floatFrame - idxA;
          const frameA = frames[idxA];
          const frameB = frames[idxB];

          for (let i = 0; i < 5; i++) {
            const a = frameA[i];
            const b = frameB[i];
            pA.set(a[0], a[1], a[2]);
            pB.set(b[0], b[1], b[2]);
            qA.set(a[3], a[4], a[5], a[6]);
            qB.set(b[3], b[4], b[5], b[6]);

            diceMeshes[i].position.lerpVectors(pA, pB, alpha);
            diceMeshes[i].quaternion.slerpQuaternions(qA, qB, alpha);
          }
        }
      } else {
        for (let i = 0; i < 5; i++) {
          const val = (curVals && curVals[i]) || 0;
          const isHeld = Boolean(curHold && curHold[i]);

          if (isHeld) {
            targetPos.copy(getHoldSlotPosition(i));
            targetQuat.copy(VALUE_TO_QUAT[val || 1]);
          } else if (curFinals && curFinals[i] && val > 0) {
            const fs = curFinals[i];
            targetPos.set(fs.pos[0], fs.pos[1], fs.pos[2]);
            targetQuat.set(fs.quat[0], fs.quat[1], fs.quat[2], fs.quat[3]);
          } else {
            targetPos.copy(getDefaultRestPosition(i));
            targetQuat.copy(VALUE_TO_QUAT[val || ((i % 6) + 1)]);
          }

          diceMeshes[i].position.lerp(targetPos, 0.16);
          diceMeshes[i].quaternion.slerp(targetQuat, 0.16);
        }
      }

      renderer.render(scene, camera);
    }

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div className="dice-tray-wrapper">
      <div ref={mountRef} className="dice-tray-canvas" />
      <div className="dice-tray-legend">
        <span>3D Mahogany &amp; Velvet Dice Tray</span>
        <span>
          {canHold
            ? 'Click any die to hold / release it on the brass rail'
            : 'Watch the 3D roll live'}
        </span>
      </div>
    </div>
  );
}
