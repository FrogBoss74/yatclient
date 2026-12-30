import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createStyledPipTexture, DEFAULT_DICE_THEME } from './diceThemes';

export default function TitleDie3D({ size = 44, theme = DEFAULT_DICE_THEME }) {
  const mountRef = useRef(null);
  const boostRef = useRef(0);

  const themeKey = JSON.stringify(theme);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const activeTheme = theme || DEFAULT_DICE_THEME;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 20);
    camera.position.set(0, 0, 3.1);

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(size, size);
    renderer.setClearColor(0x000000, 0);
    renderer.outputEncoding = THREE.sRGBEncoding;
    container.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0xffffff, 0.78);
    scene.add(ambient);

    const key = new THREE.DirectionalLight(0xfff5e0, 1.2);
    key.position.set(3, 4, 5);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xffd27d, 0.5);
    rim.position.set(-3, -2, 2);
    scene.add(rim);

    const dieGroup = new THREE.Group();
    const bodyGeo = new RoundedBoxGeometry(1, 1, 1, 4, 0.16);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(activeTheme.bodyColor || '#fbf5e8'),
      roughness: activeTheme.roughness ?? 0.22,
      metalness: activeTheme.metalness ?? 0.08,
      emissive: new THREE.Color(activeTheme.emissiveColor || '#000000'),
      emissiveIntensity: activeTheme.emissiveIntensity ?? 0,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    dieGroup.add(body);

    const faceDefs = [
      { val: 1, pos: [0, 0.503, 0], rot: [-Math.PI / 2, 0, 0] },
      { val: 6, pos: [0, -0.503, 0], rot: [Math.PI / 2, 0, 0] },
      { val: 2, pos: [0.503, 0, 0], rot: [0, Math.PI / 2, 0] },
      { val: 5, pos: [-0.503, 0, 0], rot: [0, -Math.PI / 2, 0] },
      { val: 3, pos: [0, 0, 0.503], rot: [0, 0, 0] },
      { val: 4, pos: [0, 0, -0.503], rot: [0, Math.PI, 0] },
    ];

    const planeGeo = new THREE.PlaneGeometry(0.78, 0.78);
    const disposables = [bodyGeo, bodyMat, planeGeo];

    for (const f of faceDefs) {
      const tex = createStyledPipTexture(f.val, activeTheme, 128);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
      });
      const plane = new THREE.Mesh(planeGeo, mat);
      plane.position.set(...f.pos);
      plane.rotation.set(...f.rot);
      dieGroup.add(plane);
      disposables.push(tex, mat);
    }

    scene.add(dieGroup);

    let rafId = 0;
    const startTime = performance.now();

    function animate(now) {
      rafId = requestAnimationFrame(animate);
      const t = (now - startTime) * 0.001;

      if (boostRef.current > 0.001) {
        boostRef.current *= 0.94;
      } else {
        boostRef.current = 0;
      }

      const speed = 1 + boostRef.current * 8;
      dieGroup.rotation.x += 0.014 * speed;
      dieGroup.rotation.y += 0.02 * speed;
      dieGroup.rotation.z += 0.007 * speed;
      dieGroup.position.y = Math.sin(t * 2.4) * 0.07;

      renderer.render(scene, camera);
    }

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, themeKey]);

  return (
    <div
      ref={mountRef}
      className="title-die-3d"
      style={{ width: size, height: size }}
      onClick={() => {
        boostRef.current = 1.5;
      }}
      title="Tap to spin!"
      aria-hidden="true"
    />
  );
}
