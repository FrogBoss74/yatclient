// Server-side 3D physics dice simulator using cannon-es.
// Runs a deterministic throw in ~20ms and returns compact keyframes + final face values
// so all connected clients play back the exact same 3D roll with zero drift.

const CANNON = require('cannon-es');

// Tray dimensions (shared with the Three.js DiceTray3D component)
const TRAY = {
  width: 9.0,       // X: -4.5 to +4.5
  depth: 6.4,       // Z: -3.2 to +3.2
  wallHeight: 14.0, // Tall invisible containment walls so dice NEVER escape the tray
  ceilingY: 8.0,    // Invisible ceiling cap
  dieSize: 1.0,
};

// Local face normals matching DiceTray3D's die mesh:
// +Y = 1, -Y = 6, +X = 2, -X = 5, +Z = 3, -Z = 4 (opposite faces sum to 7)
const FACE_NORMALS = [
  { value: 1, normal: new CANNON.Vec3(0, 1, 0) },
  { value: 6, normal: new CANNON.Vec3(0, -1, 0) },
  { value: 2, normal: new CANNON.Vec3(1, 0, 0) },
  { value: 5, normal: new CANNON.Vec3(-1, 0, 0) },
  { value: 3, normal: new CANNON.Vec3(0, 0, 1) },
  { value: 4, normal: new CANNON.Vec3(0, 0, -1) },
];

// Target quaternion for a clean resting die showing `value` on +Y (used for held/initial dice)
const VALUE_TO_QUAT = {
  1: [0, 0, 0, 1],
  6: [1, 0, 0, 0],
  2: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
  5: [0, 0, -Math.SQRT1_2, Math.SQRT1_2],
  3: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
  4: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
};

function getHoldSlotPosition(index) {
  const spacing = 1.45;
  const startX = -((5 - 1) * spacing) / 2;
  return [startX + index * spacing, TRAY.dieSize / 2, TRAY.depth / 2 + 1.15];
}

function readTopFace(quaternion) {
  let bestVal = 1;
  let bestY = -Infinity;
  const rotated = new CANNON.Vec3();

  for (const face of FACE_NORMALS) {
    quaternion.vmult(face.normal, rotated);
    if (rotated.y > bestY) {
      bestY = rotated.y;
      bestVal = face.value;
    }
  }
  return bestVal;
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function randomQuaternion() {
  const u1 = Math.random();
  const u2 = Math.random() * Math.PI * 2;
  const u3 = Math.random() * Math.PI * 2;
  const sq1 = Math.sqrt(1 - u1);
  const sq2 = Math.sqrt(u1);
  return new CANNON.Quaternion(
    sq1 * Math.sin(u2),
    sq1 * Math.cos(u2),
    sq2 * Math.sin(u3),
    sq2 * Math.cos(u3)
  );
}

function simulateDiceRoll(currentValues, holdMask, previousFinalStates = null) {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -30, 0),
  });
  world.broadphase = new CANNON.NaiveBroadphase();
  world.solver.iterations = 14;

  const diceMat = new CANNON.Material('dice');
  const floorMat = new CANNON.Material('floor');
  const wallMat = new CANNON.Material('wall');

  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, floorMat, {
      friction: 0.45,
      restitution: 0.36,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, wallMat, {
      friction: 0.3,
      restitution: 0.48,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, diceMat, {
      friction: 0.32,
      restitution: 0.44,
    })
  );

  // Floor plane (Y = 0)
  const floorBody = new CANNON.Body({ mass: 0, material: floorMat });
  floorBody.addShape(new CANNON.Plane());
  floorBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floorBody);

  // Invisible ceiling so energetic collisions can never launch a die out of view
  const ceilingBody = new CANNON.Body({ mass: 0, material: wallMat });
  ceilingBody.addShape(new CANNON.Plane());
  ceilingBody.quaternion.setFromEuler(Math.PI / 2, 0, 0);
  ceilingBody.position.set(0, TRAY.ceilingY, 0);
  world.addBody(ceilingBody);

  // 4 tall containment walls inset slightly to match the inner padded velvet cushion
  const padInset = 0.14;
  const halfW = TRAY.width / 2 - padInset;
  const halfD = TRAY.depth / 2 - padInset;
  const wallThick = 1.0;
  const wallH = TRAY.wallHeight;

  const wallConfigs = [
    { pos: [0, wallH / 2, -halfD - wallThick / 2], half: [halfW + wallThick, wallH / 2, wallThick / 2] }, // back
    { pos: [0, wallH / 2, halfD + wallThick / 2], half: [halfW + wallThick, wallH / 2, wallThick / 2] },  // front
    { pos: [-halfW - wallThick / 2, wallH / 2, 0], half: [wallThick / 2, wallH / 2, halfD + wallThick] }, // left
    { pos: [halfW + wallThick / 2, wallH / 2, 0], half: [wallThick / 2, wallH / 2, halfD + wallThick] },  // right
  ];

  for (const cfg of wallConfigs) {
    const wall = new CANNON.Body({ mass: 0, material: wallMat });
    wall.addShape(new CANNON.Box(new CANNON.Vec3(...cfg.half)));
    wall.position.set(...cfg.pos);
    world.addBody(wall);
  }

  const halfDie = TRAY.dieSize / 2;
  const maxX = halfW - halfDie - 0.04;
  const maxZ = halfD - halfDie - 0.04;
  const dieShape = new CANNON.Box(new CANNON.Vec3(halfDie, halfDie, halfDie));
  const bodies = new Array(5).fill(null);

  const rollingIndices = [];
  for (let i = 0; i < 5; i++) {
    if (!holdMask[i]) rollingIndices.push(i);
  }

  const throwSide = Math.random() < 0.5 ? -1 : 1;

  rollingIndices.forEach((dieIndex, orderIdx) => {
    const body = new CANNON.Body({
      mass: 1,
      material: diceMat,
      shape: dieShape,
      linearDamping: 0.16,
      angularDamping: 0.2,
    });

    const spreadZ = (orderIdx - (rollingIndices.length - 1) / 2) * 0.95;
    const startX = clamp(
      throwSide * randRange(1.8, 2.7) + randRange(-0.2, 0.2),
      -maxX + 0.2,
      maxX - 0.2
    );
    const startY = randRange(2.1, 3.0) + orderIdx * 0.18;
    const startZ = clamp(spreadZ + randRange(-0.25, 0.25), -maxZ + 0.3, maxZ - 0.3);

    body.position.set(startX, startY, startZ);
    body.quaternion.copy(randomQuaternion());

    body.velocity.set(
      -throwSide * randRange(5.2, 8.6),
      randRange(-2.2, -0.4),
      randRange(-3.2, 3.2)
    );

    body.angularVelocity.set(
      randRange(-16, 16),
      randRange(-16, 16),
      randRange(-16, 16)
    );

    world.addBody(body);
    bodies[dieIndex] = body;
  });

  const captureFrame = () => {
    const frame = [];
    for (let i = 0; i < 5; i++) {
      const b = bodies[i];
      if (b) {
        frame.push([
          round3(clamp(b.position.x, -maxX, maxX)),
          round3(clamp(b.position.y, halfDie, TRAY.ceilingY - halfDie)),
          round3(clamp(b.position.z, -maxZ, maxZ)),
          round3(b.quaternion.x),
          round3(b.quaternion.y),
          round3(b.quaternion.z),
          round3(b.quaternion.w),
        ]);
      } else {
        const pos = getHoldSlotPosition(i);
        const val = currentValues[i] || 1;
        const quat =
          previousFinalStates && previousFinalStates[i] && previousFinalStates[i].quat
            ? previousFinalStates[i].quat
            : VALUE_TO_QUAT[val];
        frame.push([
          round3(pos[0]),
          round3(pos[1]),
          round3(pos[2]),
          round3(quat[0]),
          round3(quat[1]),
          round3(quat[2]),
          round3(quat[3]),
        ]);
      }
    }
    return frame;
  };

  // Sub-stepped physics (1/120s) prevents fast dice from ever tunneling through walls
  const subDt = 1 / 120;
  const maxSteps = 220;
  const frames = [captureFrame()];
  let settledSteps = 0;

  for (let step = 1; step <= maxSteps; step++) {
    world.step(subDt);
    world.step(subDt);

    // Extra safety clamp inside walls during simulation
    for (const idx of rollingIndices) {
      const b = bodies[idx];
      if (b.position.x < -maxX) { b.position.x = -maxX; b.velocity.x = Math.abs(b.velocity.x) * 0.5; }
      if (b.position.x > maxX) { b.position.x = maxX; b.velocity.x = -Math.abs(b.velocity.x) * 0.5; }
      if (b.position.z < -maxZ) { b.position.z = -maxZ; b.velocity.z = Math.abs(b.velocity.z) * 0.5; }
      if (b.position.z > maxZ) { b.position.z = maxZ; b.velocity.z = -Math.abs(b.velocity.z) * 0.5; }
    }

    if (step % 2 === 0) {
      frames.push(captureFrame());
    }

    let allStill = true;
    for (const idx of rollingIndices) {
      const b = bodies[idx];
      if (b.velocity.length() > 0.08 || b.angularVelocity.length() > 0.12 || b.position.y > halfDie + 0.15) {
        allStill = false;
        break;
      }
    }

    if (allStill) {
      settledSteps++;
      if (settledSteps >= 12) {
        frames.push(captureFrame());
        break;
      }
    } else {
      settledSteps = 0;
    }
  }

  const values = currentValues.slice();
  const finalStates = [];

  for (let i = 0; i < 5; i++) {
    const b = bodies[i];
    if (b) {
      const val = readTopFace(b.quaternion);
      values[i] = val;
      finalStates.push({
        pos: [
          round3(clamp(b.position.x, -maxX, maxX)),
          round3(Math.max(halfDie, b.position.y)),
          round3(clamp(b.position.z, -maxZ, maxZ)),
        ],
        quat: [round3(b.quaternion.x), round3(b.quaternion.y), round3(b.quaternion.z), round3(b.quaternion.w)],
        value: val,
      });
    } else {
      const val = currentValues[i] || 1;
      const pos = getHoldSlotPosition(i);
      const quat = VALUE_TO_QUAT[val];
      finalStates.push({
        pos: pos.map(round3),
        quat: quat.map(round3),
        value: val,
      });
    }
  }

  return {
    values,
    frames,
    frameRate: 30,
    finalStates,
  };
}

module.exports = {
  TRAY,
  VALUE_TO_QUAT,
  getHoldSlotPosition,
  simulateDiceRoll,
};
