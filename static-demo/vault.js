import * as THREE from "./vendor/three.module.js";
import { RoomEnvironment } from "./vendor/environments/RoomEnvironment.js";

const CHAMBERS = [
  { id: "clinical", label: "Clinical", access: "Nurse · Physician", x: -6.85 },
  { id: "collective", label: "Collective", access: "Nurse · Physician · Pharmacy", x: -2.2 },
  { id: "pharmacy", label: "Pharmacy", access: "Pharmacist", x: 2.35 },
  { id: "billing", label: "Billing", access: "Billing only", x: 6.85 },
];

const ROLE = {
  nurse: "Night nurse",
  physician: "Day physician",
  pharmacist: "Pharmacist",
  billing: "Billing",
};

const ROLE_HOME = {
  nurse: "clinical",
  physician: "clinical",
  pharmacist: "pharmacy",
  billing: "billing",
};

const ACTION = {
  read_chart: "requested the clinical chart",
  promote: "attempted promotion",
  read_collective: "requested approved learning",
  open_handover: "requested the handover",
  record_night: "tried to record the night learning",
  reconcile: "requested reconciliation",
  read_billing: "requested the billing record",
  why: "requested the decision trace",
  timeline: "requested the timeline",
  correction: "tried to record a correction",
  benchmark: "requested the benchmark",
};

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let stacked = false;
const STACK = {
  clinical: { x: -2.35, y: 2.05 },
  collective: { x: 2.35, y: 2.05 },
  pharmacy: { x: -2.35, y: -2.15 },
  billing: { x: 2.35, y: -2.15 },
};
function chamberX(id) {
  if (stacked) return STACK[id].x;
  return CHAMBERS.find((c) => c.id === id).x;
}
function chamberY(id) {
  return stacked ? STACK[id].y : 0.02;
}
function chamberPos(id) {
  return { x: chamberX(id), y: chamberY(id) };
}

export function createVault(canvas, labelRoot) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  const mobileGpu = window.matchMedia("(max-width: 820px)").matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobileGpu ? 1.25 : 1.75));
  renderer.setClearColor(0x030303, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = !window.matchMedia("(max-width: 820px)").matches;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x030303, 18, 34);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
  camera.position.set(0.35, 2.85, 12.4);
  camera.lookAt(0.05, 0.15, 0);

  scene.add(new THREE.HemisphereLight(0xd9d2c4, 0x080808, 0.35));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
  key.position.set(-5.5, 8.5, 6.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 28;
  key.shadow.camera.left = -12;
  key.shadow.camera.right = 12;
  key.shadow.camera.top = 8;
  key.shadow.camera.bottom = -6;
  key.shadow.bias = -0.0004;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xf0d7a4, 3.2);
  rim.position.set(7.5, 4.2, -5.5);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0x9eb0c4, 0.55);
  fill.position.set(2, 2.5, 8);
  scene.add(fill);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 18),
    new THREE.MeshBasicMaterial({ color: 0x09090a }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.78;
  floor.receiveShadow = true;
  scene.add(floor);

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x3c4650,
    metalness: 0,
    roughness: 0.04,
    transmission: 0.92,
    thickness: 0.45,
    ior: 1.45,
    transparent: true,
    opacity: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const backMat = new THREE.MeshStandardMaterial({
    color: 0x12161a,
    metalness: 0.35,
    roughness: 0.55,
    envMapIntensity: 0.4,
  });
  const titanium = new THREE.MeshStandardMaterial({
    color: 0xb7b1a6,
    metalness: 1,
    roughness: 0.22,
    envMapIntensity: 1.35,
  });
  const titaniumDark = new THREE.MeshStandardMaterial({
    color: 0x6e6a62,
    metalness: 1,
    roughness: 0.32,
    envMapIntensity: 1.1,
  });

  const chambers = {};
  const W = 3.55, H = 3.7, D = 2.1;

  function bar(sx, sy, sz, x, y, z, mat = titanium) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    return mesh;
  }

  function addFrame(group) {
    const t = 0.11;
    const zf = D / 2;
    const zb = -D / 2;
    group.add(
      bar(W + 0.18, t, t, 0, H / 2, zf),
      bar(W + 0.18, t, t, 0, -H / 2, zf),
      bar(t, H, t, -W / 2, 0, zf),
      bar(t, H, t, W / 2, 0, zf),
      bar(W + 0.18, t, t, 0, H / 2, zb),
      bar(W + 0.18, t, t, 0, -H / 2, zb),
      bar(t, H, t, -W / 2, 0, zb),
      bar(t, H, t, W / 2, 0, zb),
      bar(t, t, D, -W / 2, H / 2, 0),
      bar(t, t, D, W / 2, H / 2, 0),
      bar(t, t, D, -W / 2, -H / 2, 0),
      bar(t, t, D, W / 2, -H / 2, 0),
    );
  }

  for (const c of CHAMBERS) {
    const group = new THREE.Group();
    group.position.set(c.x, 0.02, 0);
    group.userData.base = true;
    group.rotation.y = -0.16;

    const back = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, H - 0.08, 0.06), backMat);
    back.position.z = -D / 2 + 0.05;
    group.add(back);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), glassMat.clone());
    glass.renderOrder = 2;
    group.add(glass);
    addFrame(group);

    const base = new THREE.Mesh(new THREE.BoxGeometry(W + 0.34, 0.14, D + 0.34), titaniumDark);
    base.position.y = -H / 2 - 0.1;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const glow = new THREE.PointLight(0xe0b45a, 0.6, 3.6, 1.8);
    glow.position.set(0, 0.15, 0.15);
    group.add(glow);

    const idleCard = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.45, 0.06),
      new THREE.MeshBasicMaterial({ color: 0xf0d08a, transparent: true, opacity: 0.28 }),
    );
    idleCard.position.set(0, 0.05, 0.15);
    group.add(idleCard);
    const idleCard2 = idleCard.clone();
    idleCard2.position.set(0.28, -0.18, 0.28);
    idleCard2.material = idleCard.material.clone();
    idleCard2.material.opacity = 0.16;
    group.add(idleCard2);

    scene.add(group);
    chambers[c.id] = { group, glass, glow, shards: [], count: 0, idleCard };

    const tag = document.createElement("div");
    tag.className = "vault-label";
    tag.dataset.chamber = c.id;
    tag.innerHTML = '<span class="vault-name">' + c.label + '</span><span class="vault-count" data-count="' + c.id + '">0</span><span class="vault-access">' + c.access + '</span>';
    labelRoot.appendChild(tag);
    chambers[c.id].tag = tag;
  }

  const gateX = (chamberX("clinical") + chamberX("collective")) / 2;
  const gate = new THREE.Group();
  gate.position.set(gateX, -0.15, 1.35);
  const gold = new THREE.MeshStandardMaterial({
    color: 0xf0d08a,
    emissive: 0xc4923a,
    emissiveIntensity: 0.85,
    metalness: 0.9,
    roughness: 0.22,
  });
  const arch = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.075, 18, 56, Math.PI), gold);
  gate.add(arch);
  const postL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.35, 0.12), titanium);
  postL.position.set(-0.62, -0.68, 0);
  const postR = postL.clone();
  postR.position.x = 0.62;
  const sill = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.42), gold);
  sill.position.set(0, -1.38, 0.05);
  gate.add(postL, postR, sill);
  scene.add(gate);

  const volume = new THREE.Mesh(
    new THREE.ConeGeometry(1.15, 3.4, 28, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xd7b56d,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );
  volume.position.set(gateX, 1.55, 0.4);
  volume.visible = false;

  const gateTag = document.createElement("div");
  gateTag.className = "vault-gate";
  gateTag.textContent = "Promotion gate";
  labelRoot.appendChild(gateTag);

  const eventTag = document.createElement("div");
  eventTag.className = "vault-event";
  eventTag.hidden = true;
  labelRoot.appendChild(eventTag);

  function makeBeam() {
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.07, 1, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xf0d08a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    const halo = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.2, 1, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xd7b56d, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    core.add(halo);
    scene.add(core);
    return { core, halo };
  }
  const beam = makeBeam();

  const impact = new THREE.Group();
  const impactCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 22, 16),
    new THREE.MeshBasicMaterial({ color: 0xffb08a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  const impactRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.34, 0.035, 12, 40),
    new THREE.MeshBasicMaterial({ color: 0xe25a3c, transparent: true, opacity: 0, depthWrite: false }),
  );
  impact.add(impactCore, impactRing);
  scene.add(impact);

  const shards = [];
  function makeShard() {
    const mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.48, 0),
      new THREE.MeshBasicMaterial({
        color: 0xffd27a,
      }),
    );
    mesh.scale.set(1.35, 2.05, 1.35);
    mesh.material.toneMapped = false;
    const halo = new THREE.PointLight(0xffc56a, 3.2, 2.4, 1.6);
    mesh.add(halo);
    scene.add(mesh);
    shards.push(mesh);
    return mesh;
  }

  function clearShards() {
    for (const s of shards) scene.remove(s);
    shards.length = 0;
    for (const c of Object.values(chambers)) {
      c.shards = [];
      c.count = 0;
    }
  }

  function placeShard(datapack, index, status) {
    const chamber = chambers[datapack] || chambers.clinical;
    const mesh = makeShard();
    const col = index % 2;
    const row = Math.floor(index / 2);
    mesh.position.set(
      chamber.group.position.x + (col - 0.5) * 0.72,
      chamber.group.position.y - 0.2 + row * 1.05,
      D / 2 - 0.32,
    );
    mesh.rotation.y = 0.4 + index * 0.3;
    if (status === "superseded") {
      mesh.material.color.set(0x7d7466);
    }
    chamber.shards.push(mesh);
    chamber.count += 1;
    return mesh;
  }

  function updateCounts() {
    for (const c of CHAMBERS) {
      const badge = chambers[c.id].tag.querySelector(".vault-count");
      if (badge) badge.textContent = String(chambers[c.id].count);
      chambers[c.id].glow.intensity = chambers[c.id].count ? 5.5 : 1.6;
    }
  }

  function sync(nextMemories) {
    clearShards();
    const counts = {};
    for (const m of nextMemories || []) {
      const dp = m.datapack || "clinical";
      counts[dp] = counts[dp] || 0;
      placeShard(dp, counts[dp], m.status);
      counts[dp] += 1;
    }
    updateCounts();
  }

  function project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return {
      left: (v.x * 0.5 + 0.5) * canvas.clientWidth,
      top: (-v.y * 0.5 + 0.5) * canvas.clientHeight,
    };
  }

  function positionLabels() {
    for (const c of CHAMBERS) {
      const p = project(chamberX(c.id), chamberY(c.id) + (stacked ? 1.45 : -1.95), 1.15);
      chambers[c.id].tag.style.left = p.left + "px";
      chambers[c.id].tag.style.top = Math.min(canvas.clientHeight - 18, p.top) + "px";
    }
    const g = project((chamberX("clinical") + chamberX("collective")) / 2, (stacked ? chamberY("clinical") : 0) + 1.15, 1.45);
    gateTag.style.left = g.left + "px";
    gateTag.style.top = g.top + "px";
  }

  function applyLayout() {
    const w = canvas.clientWidth || 1200;
    stacked = w < 720;
    for (const c of CHAMBERS) {
      chambers[c.id].group.position.set(chamberX(c.id), chamberY(c.id), 0);
    }
    const gx = (chamberX("clinical") + chamberX("collective")) / 2;
    const gy = stacked ? chamberY("clinical") - 0.15 : -0.15;
    gate.position.set(gx, gy, 1.35);
  }

  let orbitYaw = 0;
  let orbitPitch = 0;
  function fitCamera() {
    const w = canvas.clientWidth || 1200;
    const h = canvas.clientHeight || 430;
    const aspect = w / Math.max(h, 1);
    camera.aspect = aspect;
    // Keep the four chambers filling a wide stage without cropping the frames.
    const span = stacked ? 8.4 : 19.4;
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const distH = (span / 2) / (Math.tan(vFov / 2) * aspect);
    const distV = (stacked ? 9.6 : 5.15) / (2 * Math.tan(vFov / 2));
    const dist = Math.max(distH, distV, stacked ? 6.2 : 7.4);
    const x = 0.15 + Math.sin(orbitYaw) * dist;
    const z = Math.cos(orbitYaw) * dist;
    const y = 2.55 + orbitPitch;
    camera.position.set(x, y, z);
    camera.lookAt(0.05, stacked ? -0.15 : -0.05, 0);
    camera.updateProjectionMatrix();
  }

  let drag = null;
  canvas.style.touchAction = "pan-y";
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, yaw: orbitYaw, pitch: orbitPitch };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    orbitYaw = Math.max(-0.55, Math.min(0.55, drag.yaw + dx * 0.004));
    orbitPitch = Math.max(-0.8, Math.min(1.2, drag.pitch + dy * 0.006));
    fitCamera();
    positionLabels();
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  function resize() {
    const w = canvas.clientWidth || 1200;
    const h = canvas.clientHeight || 430;
    renderer.setSize(w, h, false);
    applyLayout();
    fitCamera();
    positionLabels();
  }

  const clock = new THREE.Clock();
  function tick() {
    const t = clock.getElapsedTime();
    if (!reduced) {
      shards.forEach((s, i) => {
        s.rotation.y = t * 0.55 + i * 0.45;
        s.position.y += Math.sin(t * 1.3 + i) * 0.0008;
      });
      gate.rotation.y = Math.sin(t * 0.35) * 0.04;
    }
    renderer.render(scene, camera);
    positionLabels();
    requestAnimationFrame(tick);
  }

  function tween(duration, fn) {
    if (reduced) { fn(1); return Promise.resolve(); }
    return new Promise((resolve) => {
      const start = performance.now();
      function step(now) {
        const p = Math.min(1, (now - start) / duration);
        fn(p);
        if (p < 1) requestAnimationFrame(step);
        else resolve();
      }
      requestAnimationFrame(step);
    });
  }

  function showEvent(text, kind) {
    eventTag.hidden = false;
    eventTag.textContent = text;
    eventTag.className = "vault-event" + (kind ? " " + kind : "");
  }

  function aimBeam(from, to, color) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = Math.max(0.2, dir.length());
    beam.core.scale.set(1, len, 1);
    beam.core.position.copy(from).add(to).multiplyScalar(0.5);
    beam.core.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    beam.core.material.color.set(color);
    beam.halo.material.color.set(color);
  }

  function setBeamOpacity(core, halo) {
    beam.core.material.opacity = core;
    beam.halo.material.opacity = halo;
  }

  function homeOf(role) {
    return ROLE_HOME[role] || "billing";
  }

  async function animateWrite(role) {
    const who = ROLE[role] || role || "Night nurse";
    showEvent(who + " · wrote clinical memory", "ok");
    const target = chambers.clinical.shards[chambers.clinical.shards.length - 1];
    chambers.clinical.glow.intensity = 9;
    if (!target) return;
    const end = target.scale.clone();
    target.scale.set(0.01, 0.01, 0.01);
    await tween(780, (p) => {
      const e = 1 - Math.pow(1 - p, 3);
      target.scale.set(end.x * e, end.y * e, end.z * e);
    });
    target.scale.copy(end);
  }

  async function animatePromote(role) {
    const who = ROLE[role] || "Day physician";
    showEvent(who + " · promoted through the gate", "ok");
    const from = new THREE.Vector3(chamberX("clinical") + 0.7, chamberY("clinical") + 0.2, 0.45);
    const to = new THREE.Vector3(chamberX("collective") - 0.35, chamberY("collective") + 0.15, 0.4);
    const flyer = makeShard();
    flyer.position.copy(from);
    await tween(1600, (p) => {
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      flyer.position.lerpVectors(from, to, e);
      flyer.position.y = 0.2 + Math.sin(Math.PI * e) * 1.05;
      flyer.position.z = 0.45 + Math.sin(Math.PI * e) * 1.15;
    });
    scene.remove(flyer);
    const idx = shards.indexOf(flyer);
    if (idx >= 0) shards.splice(idx, 1);
  }

  async function animateCollectiveRead(role) {
    const who = ROLE[role] || role || "Pharmacist";
    showEvent(who + " · read collective only", "ok");
    const from = new THREE.Vector3(chamberX("collective"), chamberY("collective") + 0.25, 0.85);
    const destId = role === "pharmacist" ? "pharmacy" : role === "billing" ? "billing" : "collective";
    const to = destId === "collective"
      ? new THREE.Vector3(chamberX("collective"), chamberY("collective") - 0.15, 3.3)
      : new THREE.Vector3(chamberX(destId) - 0.2, chamberY(destId) + 0.15, D / 2 + 0.15);
    aimBeam(from, to, 0xf0d08a);
    await tween(900, (p) => {
      setBeamOpacity(0.25 + p * 0.7, 0.08 + p * 0.22);
    });
    setBeamOpacity(0.85, 0.28);
    impact.position.copy(to);
    impactCore.material.color.set(0xffe2a4);
    impactRing.material.color.set(0xd7b56d);
    impactCore.material.opacity = 0.8;
    impactRing.material.opacity = 0.7;
  }

  async function animateBlocked(role, ledgerId, action) {
    const who = ROLE[role] || role || "Billing";
    const verb = ACTION[action] || "was blocked";
    showEvent("DENIED · ledger #" + ledgerId + " · " + who + " " + verb, "denied");
    const home = homeOf(role);
    const fromX = chamberX(home);
    const from = new THREE.Vector3(fromX, chamberY(home) + 0.55, D / 2 + 0.35);
    const to = new THREE.Vector3(chamberX("clinical") + 0.15, chamberY("clinical") + 0.2, D / 2 + 0.08);
    if (home === "clinical") {
      from.set(chamberX("clinical") - 0.1, chamberY("clinical") + 1.55, 3.6);
    }
    aimBeam(from, to, 0xff8a62);
    impact.position.copy(to);
    impact.lookAt(camera.position);
    impactCore.material.color.set(0xffc2a0);
    impactRing.material.color.set(0xe25a3c);
    const glass = chambers.clinical.glass;
    await tween(1100, (p) => {
      const flash = Math.sin(Math.min(1, p) * Math.PI);
      setBeamOpacity(0.35 + flash * 0.6, 0.12 + flash * 0.28);
      impactCore.material.opacity = 0.4 + flash * 0.6;
      impactRing.material.opacity = 0.35 + flash * 0.65;
      impactRing.scale.setScalar(0.7 + flash * 0.8);
      glass.material.color.setRGB(0.55 + flash * 0.35, 0.32, 0.26);
    });
    setBeamOpacity(0.9, 0.32);
    impactCore.material.opacity = 1;
    impactRing.material.opacity = 0.95;
    glass.material.color.set(0xa24a3c);
  }

  function clearEvent() {
    eventTag.hidden = true;
    setBeamOpacity(0, 0);
    impactCore.material.opacity = 0;
    impactRing.material.opacity = 0;
    chambers.clinical.glass.material.color.set(0x8ea0ae);
  }

  window.addEventListener("resize", resize);
  resize();
  tick();

  return { sync, animateWrite, animatePromote, animateCollectiveRead, animateBlocked, clearEvent, resize };
}
