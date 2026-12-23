import { useEffect, useMemo, useRef, useState } from 'react';
import { DoorOpen, Eye, Footprints, Layers, Move, RotateCcw } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  type ParsedGaussianSplatCloud,
  type SpatialManifest,
  type SpatialNavigationEdge,
  type SpatialWaypointNode,
  parseGaussianPlyBuffer,
  parseSplatBinaryBuffer,
  sortSplatIndicesBackToFront,
} from './splatParser';

export interface GaussianSplatViewerProps {
  modelUrl?: string;
  manifestUrl?: string;
  localModelBuffer?: ArrayBuffer | null;
  localModelFormat?: 'splat' | 'ply';
  localManifest?: SpatialManifest | null;
  propertyTitle?: string;
  onFallbackPanorama?: () => void;
}

const SPLAT_VERTEX_SHADER = `
precision highp float;

attribute vec2 quadPos;
attribute vec3 splatCenter;
attribute vec3 splatScale;
attribute vec4 splatRot;
attribute vec4 splatColor;

uniform vec2 viewport;
uniform float focalX;
uniform float focalY;
uniform float splatScaleMul;

varying vec2 vQuad;
varying vec4 vColor;

mat3 quatToMat3(vec4 q) {
  float w = q.x;
  float x = q.y;
  float y = q.z;
  float z = q.w;
  return mat3(
    1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + z * w),       2.0 * (x * z - y * w),
    2.0 * (x * y - z * w),       1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + x * w),
    2.0 * (x * z + y * w),       2.0 * (y * z - x * w),       1.0 - 2.0 * (x * x + y * y)
  );
}

void main() {
  vec4 cam = viewMatrix * vec4(splatCenter, 1.0);
  vec4 clip = projectionMatrix * cam;
  if (cam.z > -0.15 || clip.w <= 0.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vColor = vec4(0.0);
    vQuad = vec2(0.0);
    return;
  }

  // Build 3D covariance Sigma = R * S * S^T * R^T in world space
  mat3 R = quatToMat3(normalize(splatRot));
  mat3 S = mat3(
    splatScale.x * splatScaleMul, 0.0, 0.0,
    0.0, splatScale.y * splatScaleMul, 0.0,
    0.0, 0.0, splatScale.z * splatScaleMul
  );
  mat3 M = R * S;
  mat3 Sigma3D = M * transpose(M);

  // Project covariance into 2D screen space via Jacobian J of perspective camera
  mat3 W = mat3(viewMatrix);
  vec3 t = cam.xyz;
  float invZ = 1.0 / (-t.z);
  float invZ2 = invZ * invZ;
  // Jacobian rows transposed for GLSL column-major mat3
  mat3 J = mat3(
    focalX * invZ, 0.0,           -(focalX * t.x) * invZ2,
    0.0,           focalY * invZ, -(focalY * t.y) * invZ2,
    0.0,           0.0,           0.0
  );
  mat3 T = transpose(J) * W;
  mat3 cov2dFull = T * Sigma3D * transpose(T);

  float a = cov2dFull[0][0] + 0.3;
  float b = cov2dFull[0][1];
  float c = cov2dFull[1][1] + 0.3;

  float mid = 0.5 * (a + c);
  float disc = max(0.01, (a - c) * (a - c) * 0.25 + b * b);
  float sqrtDisc = sqrt(disc);
  float lambda1 = mid + sqrtDisc;
  float lambda2 = max(0.1, mid - sqrtDisc);

  float r1 = min(ceil(3.0 * sqrt(lambda1)), 420.0);
  float r2 = min(ceil(3.0 * sqrt(lambda2)), 420.0);

  vec2 eigenVec1 = normalize(abs(b) > 1e-5 ? vec2(b, lambda1 - a) : vec2(1.0, 0.0));
  vec2 eigenVec2 = vec2(-eigenVec1.y, eigenVec1.x);

  vec2 ndcCenter = clip.xy / clip.w;
  vec2 screenOffset = (quadPos.x * r1 * eigenVec1 + quadPos.y * r2 * eigenVec2) * 2.0 / viewport;

  gl_Position = vec4(ndcCenter + screenOffset, clip.z / clip.w, 1.0);
  vQuad = quadPos * 2.0;
  vColor = splatColor;
}
`;

const SPLAT_FRAGMENT_SHADER = `
precision highp float;

varying vec2 vQuad;
varying vec4 vColor;

void main() {
  float r2 = dot(vQuad, vQuad);
  if (r2 > 4.0) discard;
  float gauss = exp(-0.5 * r2);
  float alpha = gauss * vColor.a;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(vColor.rgb, alpha);
}
`;

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return true;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software/i.test(renderer);
  } catch {
    return false;
  }
}

function createFloorArrowMarker(edge: SpatialNavigationEdge): THREE.Group {
  const group = new THREE.Group();
  const isEntry = edge.kind === 'room_entry';

  // Composite 3-part grounded floor arrow / room portal marker (per 3D guidelines)
  const baseMat = new THREE.MeshStandardMaterial({
    color: isEntry ? 0xecb122 : 0xf7f2e9,
    roughness: 0.35,
    metalness: 0.25,
    emissive: isEntry ? 0x453106 : 0x22201b,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: isEntry ? 0x141416 : 0xecb122,
    roughness: 0.4,
    metalness: 0.5,
  });

  // 1. Contact disc
  const discGeo = new THREE.CylinderGeometry(isEntry ? 0.24 : 0.19, isEntry ? 0.26 : 0.21, 0.025, 24);
  const disc = new THREE.Mesh(discGeo, baseMat);
  disc.position.y = 0.012;
  group.add(disc);

  // 2. Outer chamfered ring
  const ringGeo = new THREE.TorusGeometry(isEntry ? 0.22 : 0.175, 0.018, 10, 28);
  const ring = new THREE.Mesh(ringGeo, trimMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.028;
  group.add(ring);

  // 3. Directional chevron OR doorway arch for room_entry
  if (isEntry) {
    const pillarGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.32, 10);
    const leftP = new THREE.Mesh(pillarGeo, trimMat);
    leftP.position.set(-0.09, 0.17, 0);
    const rightP = new THREE.Mesh(pillarGeo, trimMat);
    rightP.position.set(0.09, 0.17, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.04), baseMat);
    topBar.position.set(0, 0.33, 0);
    group.add(leftP, rightP, topBar);
  } else {
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.12);
    arrowShape.lineTo(0.11, -0.05);
    arrowShape.lineTo(0.04, -0.05);
    arrowShape.lineTo(0.04, -0.11);
    arrowShape.lineTo(-0.04, -0.11);
    arrowShape.lineTo(-0.04, -0.05);
    arrowShape.lineTo(-0.11, -0.05);
    arrowShape.closePath();
    const chevronGeo = new THREE.ExtrudeGeometry(arrowShape, {
      depth: 0.02,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    const chevron = new THREE.Mesh(chevronGeo, trimMat);
    chevron.rotation.x = -Math.PI / 2;
    chevron.position.y = 0.03;
    group.add(chevron);
  }

  group.position.set(edge.floorPosition[0], edge.floorPosition[1], edge.floorPosition[2]);
  if (typeof edge.yawDeg === 'number') {
    group.rotation.y = (-edge.yawDeg * Math.PI) / 180;
  }
  group.userData = { edge };
  return group;
}

export function GaussianSplatViewer({
  modelUrl,
  manifestUrl,
  localModelBuffer,
  localModelFormat,
  localManifest,
  propertyTitle,
  onFallbackPanorama,
}: GaussianSplatViewerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [cloudStats, setCloudStats] = useState<{ count: number; label: string } | null>(null);
  const [manifest, setManifest] = useState<SpatialManifest | null>(localManifest ?? null);
  const [activeNodeId, setActiveNodeId] = useState<string>('');
  const [hoveredEdgeLabel, setHoveredEdgeLabel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hudCollapsed, setHudCollapsed] = useState(false);

  const navigateFnRef = useRef<((nodeId: string) => void) | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);

  const activeNode: SpatialWaypointNode | undefined = useMemo(() => {
    if (!manifest?.nodes?.length) return undefined;
    return manifest.nodes.find((n) => n.id === activeNodeId) || manifest.nodes[0];
  }, [manifest, activeNodeId]);

  const currentFloorEdges: SpatialNavigationEdge[] = useMemo(() => {
    if (!manifest?.edges?.length || !activeNode) return [];
    return manifest.edges.filter((e) => e.fromNodeId === activeNode.id);
  }, [manifest, activeNode]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let frameId = 0;
    let timerId = 0;
    let cleanupScene: (() => void) | null = null;

    const boot = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        let buffer: ArrayBuffer;
        let isPly = false;
        if (localModelBuffer) {
          buffer = localModelBuffer;
          isPly = localModelFormat === 'ply';
        } else if (modelUrl) {
          const resp = await fetch(modelUrl, { credentials: 'include' });
          if (!resp.ok) throw new Error(`دریافت فایل مدل سه‌بعدی ناموفق بود (${resp.status}).`);
          buffer = await resp.arrayBuffer();
          isPly = modelUrl.toLowerCase().endsWith('.ply');
        } else {
          throw new Error('آدرس یا فایل مدل سه‌بعدی مشخص نشده است.');
        }

        let resolvedManifest: SpatialManifest | null = localManifest ?? null;
        if (!resolvedManifest && manifestUrl) {
          try {
            const mResp = await fetch(manifestUrl, { credentials: 'include' });
            if (mResp.ok) resolvedManifest = await mResp.json();
          } catch {
            resolvedManifest = null;
          }
        }
        if (disposed) return;

        const cloud: ParsedGaussianSplatCloud = isPly
          ? parseGaussianPlyBuffer(buffer, true)
          : parseSplatBinaryBuffer(buffer);

        setManifest(resolvedManifest);
        const startNode =
          resolvedManifest?.nodes?.find((n) => n.id === resolvedManifest.startNodeId) ||
          resolvedManifest?.nodes?.[0];
        if (startNode) setActiveNodeId(startNode.id);
        setCloudStats({
          count: cloud.count,
          label: isPly ? '3DGS (.PLY)' : '3DGS (.SPLAT)',
        });

        // Build WebGL2 Three.js Gaussian Splatting Renderer
        const width = Math.max(300, host.clientWidth || 800);
        const height = Math.max(280, host.clientHeight || 520);
        const renderer = new THREE.WebGLRenderer({
          antialias: false,
          powerPreference: 'high-performance',
        });
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const isSoftwareGl = detectSoftwareGl(gl);
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(width, height);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.innerHTML = '';
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#141416');

        const camera = new THREE.PerspectiveCamera(62, width / height, 0.05, 160);
        const initialCamPos = startNode
          ? new THREE.Vector3(...startNode.position)
          : new THREE.Vector3(cloud.center[0], cloud.center[1] + 0.35, cloud.center[2] + 2.4);
        const initialTarget = startNode
          ? new THREE.Vector3(...startNode.lookAt)
          : new THREE.Vector3(...cloud.center);
        camera.position.copy(initialCamPos);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = !isSoftwareGl;
        controls.dampingFactor = 0.09;
        controls.target.copy(initialTarget);
        controls.minDistance = 0.15;
        controls.maxDistance = 18;
        controls.update();

        // Warm/cool studio lighting for composite 3D floor arrows & room markers
        scene.add(new THREE.HemisphereLight(0xfff4df, 0x1e1f24, 1.35));
        const keyLight = new THREE.DirectionalLight(0xfff7e6, 1.4);
        keyLight.position.set(3, 6, 4);
        scene.add(keyLight);

        // Instanced Gaussian Splatting Quad Geometry
        const quadGeo = new THREE.InstancedBufferGeometry();
        const quadCorners = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
        quadGeo.setAttribute('quadPos', new THREE.BufferAttribute(quadCorners, 2));
        quadGeo.setIndex([0, 1, 2, 0, 2, 3]);

        // Pre-allocate sorted buffers
        const sortedCenters = new Float32Array(cloud.count * 3);
        const sortedScales = new Float32Array(cloud.count * 3);
        const sortedRots = new Float32Array(cloud.count * 4);
        const sortedColors = new Float32Array(cloud.count * 4);

        const centerAttr = new THREE.InstancedBufferAttribute(sortedCenters, 3);
        const scaleAttr = new THREE.InstancedBufferAttribute(sortedScales, 3);
        const rotAttr = new THREE.InstancedBufferAttribute(sortedRots, 4);
        const colorAttr = new THREE.InstancedBufferAttribute(sortedColors, 4);
        quadGeo.setAttribute('splatCenter', centerAttr);
        quadGeo.setAttribute('splatScale', scaleAttr);
        quadGeo.setAttribute('splatRot', rotAttr);
        quadGeo.setAttribute('splatColor', colorAttr);
        quadGeo.instanceCount = cloud.count;

        const updateFocalUniforms = (w: number, h: number) => {
          const fy = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
          const fx = fy;
          splatMat.uniforms.viewport.value.set(w, h);
          splatMat.uniforms.focalX.value = fx;
          splatMat.uniforms.focalY.value = fy;
        };

        const splatMat = new THREE.ShaderMaterial({
          vertexShader: SPLAT_VERTEX_SHADER,
          fragmentShader: SPLAT_FRAGMENT_SHADER,
          uniforms: {
            viewport: { value: new THREE.Vector2(width, height) },
            focalX: { value: width },
            focalY: { value: height },
            splatScaleMul: { value: 1.0 },
          },
          transparent: true,
          depthTest: true,
          depthWrite: false,
          blending: THREE.NormalBlending,
        });
        updateFocalUniforms(width, height);

        const splatMesh = new THREE.Mesh(quadGeo, splatMat);
        splatMesh.frustumCulled = false;
        splatMesh.renderOrder = 1;
        scene.add(splatMesh);

        // Mount real Floor Navigation Arrows & Room Entry Portals anchored on COLMAP ground plane
        const markerGroup = new THREE.Group();
        const interactables: THREE.Object3D[] = [];
        const edgeMarkersByFrom = new Map<string, THREE.Group[]>();

        const rebuildMarkersForNode = (nodeId: string) => {
          markerGroup.clear();
          interactables.length = 0;
          if (!resolvedManifest) return;
          const matching = resolvedManifest.edges.filter((e) => e.fromNodeId === nodeId);
          const list: THREE.Group[] = [];
          for (const edge of matching) {
            const marker = createFloorArrowMarker(edge);
            markerGroup.add(marker);
            interactables.push(marker);
            list.push(marker);
          }
          edgeMarkersByFrom.set(nodeId, list);
        };

        scene.add(markerGroup);
        if (startNode) rebuildMarkersForNode(startNode.id);

        // Depth sort helper
        const applyDepthSort = () => {
          camera.updateMatrixWorld();
          const indices = sortSplatIndicesBackToFront(
            cloud.positions,
            cloud.count,
            camera.matrixWorldInverse.elements
          );
          for (let dst = 0; dst < cloud.count; dst++) {
            const src = indices[dst];
            const d3 = dst * 3;
            const s3 = src * 3;
            sortedCenters[d3 + 0] = cloud.positions[s3 + 0];
            sortedCenters[d3 + 1] = cloud.positions[s3 + 1];
            sortedCenters[d3 + 2] = cloud.positions[s3 + 2];

            sortedScales[d3 + 0] = cloud.scales[s3 + 0];
            sortedScales[d3 + 1] = cloud.scales[s3 + 1];
            sortedScales[d3 + 2] = cloud.scales[s3 + 2];

            const d4 = dst * 4;
            const s4 = src * 4;
            sortedRots[d4 + 0] = cloud.rotations[s4 + 0];
            sortedRots[d4 + 1] = cloud.rotations[s4 + 1];
            sortedRots[d4 + 2] = cloud.rotations[s4 + 2];
            sortedRots[d4 + 3] = cloud.rotations[s4 + 3];

            sortedColors[d4 + 0] = cloud.colors[s4 + 0] / 255;
            sortedColors[d4 + 1] = cloud.colors[s4 + 1] / 255;
            sortedColors[d4 + 2] = cloud.colors[s4 + 2] / 255;
            sortedColors[d4 + 3] = cloud.colors[s4 + 3] / 255;
          }
          centerAttr.needsUpdate = true;
          scaleAttr.needsUpdate = true;
          rotAttr.needsUpdate = true;
          colorAttr.needsUpdate = true;
        };

        applyDepthSort();

        // Smooth camera flight state for floor-arrow / room-entry transitions
        const transitionGoal: {
          active: boolean;
          camPos: THREE.Vector3;
          target: THREE.Vector3;
        } = {
          active: false,
          camPos: new THREE.Vector3(),
          target: new THREE.Vector3(),
        };

        const flyToNode = (nodeId: string) => {
          const targetNode = resolvedManifest?.nodes?.find((n) => n.id === nodeId);
          if (!targetNode) return;
          transitionGoal.camPos.set(...targetNode.position);
          transitionGoal.target.set(...targetNode.lookAt);
          transitionGoal.active = true;
          setActiveNodeId(targetNode.id);
          rebuildMarkersForNode(targetNode.id);
          requestRender();
        };
        navigateFnRef.current = flyToNode;

        resetViewRef.current = () => {
          transitionGoal.camPos.copy(initialCamPos);
          transitionGoal.target.copy(initialTarget);
          transitionGoal.active = true;
          if (startNode) {
            setActiveNodeId(startNode.id);
            rebuildMarkersForNode(startNode.id);
          }
          requestRender();
        };

        // Pre-allocated scratch math for raycasting & keyboard WASD walking
        const raycaster = new THREE.Raycaster();
        const pointerNdc = new THREE.Vector2();
        const _forward = new THREE.Vector3();
        const _right = new THREE.Vector3();
        const pressedKeys = new Set<string>();
        const lastSortDir = new THREE.Vector3();
        const lastSortPos = camera.position.clone();
        const _currDir = new THREE.Vector3();
        camera.getWorldDirection(lastSortDir);

        let renderBusy = false;
        let renderDirty = false;
        let prevTime = performance.now();

        const afterDraw = (cb: () => void) => {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) return;
            const st = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
            if (st === gl.UNSIGNALED) {
              timerId = window.setTimeout(poll, 5);
            } else {
              if (sync) gl.deleteSync(sync);
              timerId = window.setTimeout(cb, 80);
            }
          };
          timerId = window.setTimeout(poll, 5);
        };

        const stepAndRender = () => {
          if (disposed) return;
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min(0.1, Math.max(0.001, (now - prevTime) / 1000));
          prevTime = now;

          let keepAnimating = false;
          if (transitionGoal.active) {
            const alpha = 1 - Math.exp(-6.5 * dt);
            camera.position.lerp(transitionGoal.camPos, alpha);
            controls.target.lerp(transitionGoal.target, alpha);
            if (
              camera.position.distanceTo(transitionGoal.camPos) < 0.02 &&
              controls.target.distanceTo(transitionGoal.target) < 0.02
            ) {
              camera.position.copy(transitionGoal.camPos);
              controls.target.copy(transitionGoal.target);
              transitionGoal.active = false;
            } else {
              keepAnimating = true;
            }
          }

          if (pressedKeys.size > 0) {
            transitionGoal.active = false;
            camera.getWorldDirection(_forward);
            _forward.y = 0;
            if (_forward.lengthSq() > 1e-6) _forward.normalize();
            _right.crossVectors(_forward, THREE.Object3D.DEFAULT_UP).normalize();
            const speed = 2.4 * dt;
            if (pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp')) {
              camera.position.addScaledVector(_forward, speed);
              controls.target.addScaledVector(_forward, speed);
            }
            if (pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown')) {
              camera.position.addScaledVector(_forward, -speed);
              controls.target.addScaledVector(_forward, -speed);
            }
            if (pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft')) {
              camera.position.addScaledVector(_right, -speed);
              controls.target.addScaledVector(_right, -speed);
            }
            if (pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight')) {
              camera.position.addScaledVector(_right, speed);
              controls.target.addScaledVector(_right, speed);
            }
            keepAnimating = true;
          }

          if (controls.update()) keepAnimating = true;

          // Re-sort splats only when view vector rotated > 4° or camera moved > 0.25m
          camera.getWorldDirection(_currDir);
          if (
            _currDir.angleTo(lastSortDir) > 0.07 ||
            camera.position.distanceTo(lastSortPos) > 0.25
          ) {
            applyDepthSort();
            lastSortDir.copy(_currDir);
            lastSortPos.copy(camera.position);
          }

          renderer.render(scene, camera);

          const finish = () => {
            renderBusy = false;
            if (keepAnimating || renderDirty) requestRender();
          };
          if (isSoftwareGl) afterDraw(finish);
          else finish();
        };

        const requestRender = () => {
          if (disposed) return;
          if (renderBusy) {
            renderDirty = true;
            return;
          }
          renderBusy = true;
          frameId = window.requestAnimationFrame(stepAndRender);
        };

        controls.addEventListener('change', requestRender);
        controls.addEventListener('start', () => {
          transitionGoal.active = false;
        });

        const onPointerMove = (ev: PointerEvent) => {
          if (interactables.length === 0) return;
          const rect = renderer.domElement.getBoundingClientRect();
          pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, camera);
          const hits = raycaster.intersectObjects(interactables, true);
          let label: string | null = null;
          if (hits.length > 0) {
            let obj: THREE.Object3D | null = hits[0].object;
            while (obj && !obj.userData?.edge) obj = obj.parent;
            if (obj?.userData?.edge) {
              label = (obj.userData.edge as SpatialNavigationEdge).labelFa;
            }
          }
          renderer.domElement.style.cursor = label ? 'pointer' : 'grab';
          setHoveredEdgeLabel(label);
        };

        let downXY: [number, number] | null = null;
        const onPointerDown = (ev: PointerEvent) => {
          downXY = [ev.clientX, ev.clientY];
        };
        const onPointerUp = (ev: PointerEvent) => {
          if (!downXY) return;
          const dist = Math.hypot(ev.clientX - downXY[0], ev.clientY - downXY[1]);
          downXY = null;
          if (dist > 6 || interactables.length === 0) return;
          const rect = renderer.domElement.getBoundingClientRect();
          pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, camera);
          const hits = raycaster.intersectObjects(interactables, true);
          if (hits.length > 0) {
            let obj: THREE.Object3D | null = hits[0].object;
            while (obj && !obj.userData?.edge) obj = obj.parent;
            const edge = obj?.userData?.edge as SpatialNavigationEdge | undefined;
            if (edge) flyToNode(edge.toNodeId);
          }
        };

        const onKeyDown = (e: KeyboardEvent) => {
          if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
            pressedKeys.add(e.code);
            requestRender();
          }
        };
        const onKeyUp = (e: KeyboardEvent) => {
          pressedKeys.delete(e.code);
        };

        const resizeObserver = new ResizeObserver(() => {
          if (!hostRef.current) return;
          const w = Math.max(1, hostRef.current.clientWidth);
          const h = Math.max(1, hostRef.current.clientHeight);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          updateFocalUniforms(w, h);
          requestRender();
        });
        resizeObserver.observe(host);

        renderer.domElement.addEventListener('pointermove', onPointerMove);
        renderer.domElement.addEventListener('pointerdown', onPointerDown);
        renderer.domElement.addEventListener('pointerup', onPointerUp);
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);

        setLoading(false);
        requestRender();

        cleanupScene = () => {
          window.cancelAnimationFrame(frameId);
          window.clearTimeout(timerId);
          resizeObserver.disconnect();
          renderer.domElement.removeEventListener('pointermove', onPointerMove);
          renderer.domElement.removeEventListener('pointerdown', onPointerDown);
          renderer.domElement.removeEventListener('pointerup', onPointerUp);
          window.removeEventListener('keydown', onKeyDown);
          window.removeEventListener('keyup', onKeyUp);
          controls.dispose();
          quadGeo.dispose();
          splatMat.dispose();
          markerGroup.traverse((o) => {
            const m = o as THREE.Mesh;
            m.geometry?.dispose?.();
            if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
            else m.material?.dispose?.();
          });
          renderer.dispose();
          if (renderer.domElement.parentNode === host) {
            host.removeChild(renderer.domElement);
          }
          navigateFnRef.current = null;
          resetViewRef.current = null;
        };
      } catch (err) {
        if (!disposed) {
          setLoadError(err instanceof Error ? err.message : 'خطا در بارگذاری مدل 3D Gaussian Splatting.');
          setLoading(false);
        }
      }
    };

    boot();
    return () => {
      disposed = true;
      cleanupScene?.();
    };
  }, [modelUrl, manifestUrl, localModelBuffer, localModelFormat, localManifest]);

  // Distinct room buttons from real reconstructed spatial waypoints
  const roomEntries = useMemo(() => {
    if (!manifest?.nodes?.length) return [];
    const seen = new Set<string>();
    const result: SpatialWaypointNode[] = [];
    for (const nd of manifest.nodes) {
      if (!seen.has(nd.spaceId)) {
        seen.add(nd.spaceId);
        result.push(nd);
      }
    }
    return result;
  }, [manifest]);

  return (
    <div
      dir="rtl"
      data-testid="gaussian-splat-stage"
      data-splat-count={cloudStats?.count ?? 0}
      data-active-node={activeNodeId}
      className="relative w-full h-full min-h-[380px] bg-[#141416] overflow-hidden select-none"
    >
      <div ref={hostRef} className="w-full h-full" />

      {/* Top Left / Right compact floating bar (NO backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute top-3 inset-x-3 z-10 flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
        <div className="pointer-events-auto rounded-xl bg-[#1B1B1F]/92 border border-[#ECB122]/45 px-2.5 sm:px-3 py-1.5 sm:py-2 text-white max-w-full sm:max-w-[60%]">
          <div className="text-xs font-extrabold flex items-center gap-2">
            <span className="truncate">{activeNode?.spaceName || propertyTitle || 'مدل فضایی ملک'}</span>
            {cloudStats && (
              <span className="text-[11px] font-semibold text-[#ECB122] tabular-nums shrink-0">
                {cloudStats.count.toLocaleString('fa-IR')} گاوسی
              </span>
            )}
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#C4C4CE] flex items-center gap-1.5 mt-0.5">
            <Move className="w-3 h-3 text-[#ECB122] shrink-0" />
            <span className="truncate sm:whitespace-normal">چرخش با لمس/موس · حرکت با کلید جهت و فلش کف زمین</span>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => resetViewRef.current?.()}
            aria-label="بازگشت به نقطه شروع"
            className="min-h-[40px] sm:min-h-[44px] px-2.5 sm:px-3 rounded-xl bg-[#1B1B1F]/92 hover:bg-[#2A2A32] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4 text-[#ECB122]" />
            <span className="hidden sm:inline">نقطه شروع</span>
          </button>
          {onFallbackPanorama && (
            <button
              type="button"
              onClick={onFallbackPanorama}
              className="min-h-[40px] sm:min-h-[44px] px-2.5 sm:px-3 rounded-xl bg-[#24242B]/92 hover:bg-[#32323B] border border-white/15 text-[#D4D4DF] text-[11px] sm:text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Eye className="w-4 h-4 text-[#ECB122]" />
              <span>پانوراما (جایگزین)</span>
            </button>
          )}
        </div>
      </div>

      {/* Hovered 3D floor marker tooltip */}
      {hoveredEdgeLabel && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-xl bg-[#1B1B1F]/95 border border-[#ECB122] text-xs font-extrabold text-white">
          {hoveredEdgeLabel}
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-20 bg-[#141416]/90 flex flex-col items-center justify-center gap-2 text-white">
          <Layers className="w-7 h-7 text-[#ECB122] animate-pulse" />
          <p className="text-xs sm:text-sm font-bold">در حال بارگذاری ابر گاوسی سه‌بعدی...</p>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 z-20 bg-[#141416]/95 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
          <p className="text-xs sm:text-sm font-bold text-[#F87171] max-w-md">{loadError}</p>
          {onFallbackPanorama && (
            <button
              type="button"
              onClick={onFallbackPanorama}
              className="min-h-[44px] px-5 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
            >
              نمایش با حالت جایگزین پانوراما
            </button>
          )}
        </div>
      )}

      {/* Unified Collapsible Bottom Navigation Dock (Connected to real COLMAP floor arrows & room transitions) */}
      {(currentFloorEdges.length > 0 || roomEntries.length > 0) && (
        <div className="pointer-events-none absolute bottom-3 inset-x-3 z-10 flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHudCollapsed((c) => !c)}
            className="pointer-events-auto min-h-[34px] px-3 rounded-lg bg-[#1B1B1F]/92 border border-white/15 text-[11px] font-bold text-[#D4D4DF]"
          >
            {hudCollapsed ? 'نمایش مسیر فضاها ▲' : 'بستن نوار مسیر ▼'}
          </button>

          {!hudCollapsed && (
            <div className="pointer-events-auto w-full max-w-3xl rounded-2xl bg-[#1B1B1F]/94 border border-white/15 p-2.5 space-y-2">
              {currentFloorEdges.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {currentFloorEdges.map((edge) => (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => navigateFnRef.current?.(edge.toNodeId)}
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors ${
                        edge.kind === 'room_entry'
                          ? 'bg-[#ECB122] text-[#141416]'
                          : 'bg-[#2A2A32] hover:bg-[#383842] text-white border border-white/10'
                      }`}
                    >
                      {edge.kind === 'room_entry' ? (
                        <DoorOpen className="w-4 h-4 shrink-0" />
                      ) : (
                        <Footprints className="w-4 h-4 text-[#ECB122] shrink-0" />
                      )}
                      <span>{edge.labelFa}</span>
                    </button>
                  ))}
                </div>
              )}

              {roomEntries.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-white/10">
                  {roomEntries.map((rm) => {
                    const isActive = activeNode?.spaceId === rm.spaceId;
                    return (
                      <button
                        key={rm.id}
                        type="button"
                        onClick={() => navigateFnRef.current?.(rm.id)}
                        className={`min-h-[38px] px-3 rounded-xl text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                          isActive
                            ? 'bg-white text-[#141416]'
                            : 'bg-[#24242B] hover:bg-[#32323B] text-[#D4D4DF]'
                        }`}
                      >
                        {rm.spaceName}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
