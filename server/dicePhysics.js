// Server-side 3D physics dice simulator using cannon-es.
// Runs a deterministic throw in ~2ms and returns compact keyframes + final face values
// so all connected clients play back the exact same 3D roll with zero drift.

const CANNON = require('cannon-es');

// Tray dimensions (shared with the Three.js DiceTray3D component)
const TRAY = {
  width: 9.0,       // X: -4.5 to +4.5
  depth: 6.4,       // Z: -3.2 to +3.2
  wallHeight: 3.5,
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

// Resting slots for held dice along the front wooden rail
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

function randomQuaternion() {
  // Uniform random unit quaternion (Shoemake's method)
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

/**
 * Simulate rolling all unheld dice inside the 3D tray.
 * @param {number[]} currentValues - Current 5 dice values [1..6] (or 0 before first roll)
 * @param {boolean[]} holdMask - 5 booleans; true = keep die on hold rail
 * @param {Array|null} previousFinalStates - Optional previous resting transforms
 * @returns {{ values: number[], frames: Array, finalStates: Array }}
 */
function simulateDiceRoll(currentValues, holdMask, previousFinalStates = null) {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -28, 0),
  });
  world.broadphase = new CANNON.NaiveBroadphase();
  world.solver.iterations = 12;

  const diceMat = new CANNON.Material('dice');
  const floorMat = new CANNON.Material('floor');
  const wallMat = new CANNON.Material('wall');

  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, floorMat, {
      friction: 0.42,
      restitution: 0.42,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, wallMat, {
      friction: 0.25,
      restitution: 0.62,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, diceMat, {
      friction: 0.3,
      restitution: 0.5,
    })
  );

  // Floor plane (Y = 0)
  const floorBody = new CANNON.Body({ mass: 0, material: floorMat });
  floorBody.addShape(new CANNON.Plane());
  floorBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floorBody);

  // 4 tray walls
  const halfW = TRAY.width / 2;
  const halfD = TRAY.depth / 2;
  const wallThick = 0.5;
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

  // Create bodies for unheld dice
  const halfDie = TRAY.dieSize / 2;
  const dieShape = new CANNON.Box(new CANNON.Vec3(halfDie, halfDie, halfDie));
  const bodies = new Array(5).fill(null);

  const rollingIndices = [];
  for (let i = 0; i < 5; i++) {
    if (!holdMask[i]) rollingIndices.push(i);
  }

  // Throw from left/back-left side into the center of the tray with lively spin
  const throwSide = Math.random() < 0.5 ? -1 : 1;

  rollingIndices.forEach((dieIndex, orderIdx) => {
    const body = new CANNON.Body({
      mass: 1,
      material: diceMat,
      shape: dieShape,
      linearDamping: 0.14,
      angularDamping: 0.18,
    });

    const spreadZ = (orderIdx - (rollingIndices.length - 1) / 2) * 1.15;
    const startX = throwSide * randRange(2.4, 3.4) + randRange(-0.25, 0.25);
    const startY = randRange(3.2, 4.6) + orderIdx * 0.22;
    const startZ = Math.max(-halfD + 0.8, Math.min(halfD - 0.8, spreadZ + randRange(-0.35, 0.35)));

    body.position.set(startX, startY, startZ);
    body.quaternion.copy(randomQuaternion());

    body.velocity.set(
      -throwSide * randRange(6.0, 10.5),
      randRange(-2.5, 1.5),
      randRange(-4.0, 4.0)
    );

    body.angularVelocity.set(
      randRange(-18, 18),
      randRange(-18, 18),
      randRange(-18, 18)
    );

    world.addBody(body);
    bodies[dieIndex] = body;
  });

  // Helper to capture frame snapshot for all 5 dice
  const captureFrame = () => {
    const frame = [];
    for (let i = 0; i < 5; i++) {
      const b = bodies[i];
      if (b) {
        frame.push([
          round3(b.position.x),
          round3(b.position.y),
          round3(b.position.z),
          round3(b.quaternion.x),
          round3(b.quaternion.y),
          round3(b.quaternion.z),
          round3(b.quaternion.w),
        ]);
      } else {
        // Held die stays cleanly on its hold slot
        const pos = getHoldSlotPosition(i);
        const val = currentValues[i] || 1;
        const quat = (previousFinalStates && previousFinalStates[i] && previousFinalStates[i].quat)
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

  const dt = 1 / 60;
  const maxSteps = 220; // ~3.6 seconds max
  const frames = [captureFrame()];
  let settledSteps = 0;

  for (let step = 1; step <= maxSteps; step++) {
    world.step(dt);

    // Record every 2nd step (30fps keyframes, interpolated smoothly at 60fps on client)
    if (step % 2 === 0) {
      frames.push(captureFrame());
    }

    // Check if all rolling dice have settled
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

  // Ensure dice are flat & extract exact top face values
  const values = currentValues.slice();
  const finalStates = [];

  for (let i = 0; i < 5; i++) {
    const b = bodies[i];
    if (b) {
      const val = readTopFace(b.quaternion);
      values[i] = val;
      finalStates.push({
        pos: [round3(b.position.x), round3(Math.max(halfDie, b.position.y)), round3(b.position.z)],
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
