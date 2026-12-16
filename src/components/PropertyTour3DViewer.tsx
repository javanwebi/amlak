import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Compass,
  DoorOpen,
  Eye,
  Home,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import type { PropertyTour3D, TourRoomNode } from '../types';
import {
  computeSharedDoorways,
  getDollhouseCameraPreset,
  getRoomCameraPreset,
  type SharedDoorway,
} from '../utils/tour3dLogic';
import { toPersianDigits } from '../utils/propertyLogic';

interface PropertyTour3DViewerProps {
  tour: PropertyTour3D;
  propertyTitle?: string;
  compact?: boolean;
  className?: string;
}

interface ProceduralTextures {
  woodMap: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  tileMap: THREE.CanvasTexture;
  tileBump: THREE.CanvasTexture;
  plasterBump: THREE.CanvasTexture;
  rugMap: THREE.CanvasTexture;
  dispose: () => void;
}

function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  const makeCanvas = (size = 256) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas;
  };

  // 1. Warm oak parquet texture + bump
  const woodCanvas = makeCanvas(256);
  const wCtx = woodCanvas.getContext('2d')!;
  wCtx.fillStyle = '#E8D8C2';
  wCtx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 8; row++) {
    const y = row * 32;
    const tone = 218 + ((row * 17) % 18) - 9;
    wCtx.fillStyle = `rgb(${tone}, ${tone - 18}, ${tone - 42})`;
    wCtx.fillRect(0, y, 256, 31);
    wCtx.fillStyle = 'rgba(92, 68, 42, 0.22)';
    wCtx.fillRect(0, y + 31, 256, 1);
    const seam = ((row * 73) % 180) + 32;
    wCtx.fillRect(seam, y, 1, 32);
    for (let g = 0; g < 6; g++) {
      wCtx.fillStyle = 'rgba(130, 96, 62, 0.08)';
      wCtx.fillRect(0, y + 4 + g * 4.5, 256, 1);
    }
  }
  const woodMap = new THREE.CanvasTexture(woodCanvas);
  woodMap.colorSpace = THREE.SRGBColorSpace;
  woodMap.wrapS = THREE.RepeatWrapping;
  woodMap.wrapT = THREE.RepeatWrapping;
  woodMap.repeat.set(2.5, 2.5);
  woodMap.anisotropy = maxAnisotropy;

  const woodBumpCanvas = makeCanvas(128);
  const wbCtx = woodBumpCanvas.getContext('2d')!;
  wbCtx.fillStyle = '#909090';
  wbCtx.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 8; row++) {
    wbCtx.fillStyle = '#404040';
    wbCtx.fillRect(0, row * 16 + 15, 128, 1);
  }
  const woodBump = new THREE.CanvasTexture(woodBumpCanvas);
  woodBump.wrapS = THREE.RepeatWrapping;
  woodBump.wrapT = THREE.RepeatWrapping;
  woodBump.repeat.set(2.5, 2.5);

  // 2. Travertine architectural stone tile texture + bump
  const tileCanvas = makeCanvas(256);
  const tCtx = tileCanvas.getContext('2d')!;
  tCtx.fillStyle = '#ECE6DC';
  tCtx.fillRect(0, 0, 256, 256);
  const cell = 64;
  for (let gx = 0; gx < 4; gx++) {
    for (let gy = 0; gy < 4; gy++) {
      const shade = 232 + (((gx * 13 + gy * 29) % 14) - 7);
      tCtx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 12})`;
      tCtx.fillRect(gx * cell + 1, gy * cell + 1, cell - 2, cell - 2);
    }
  }
  tCtx.strokeStyle = 'rgba(128, 118, 102, 0.3)';
  tCtx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    tCtx.beginPath();
    tCtx.moveTo(i * cell, 0);
    tCtx.lineTo(i * cell, 256);
    tCtx.stroke();
    tCtx.beginPath();
    tCtx.moveTo(0, i * cell);
    tCtx.lineTo(256, i * cell);
    tCtx.stroke();
  }
  const tileMap = new THREE.CanvasTexture(tileCanvas);
  tileMap.colorSpace = THREE.SRGBColorSpace;
  tileMap.wrapS = THREE.RepeatWrapping;
  tileMap.wrapT = THREE.RepeatWrapping;
  tileMap.repeat.set(2.5, 2.5);
  tileMap.anisotropy = maxAnisotropy;

  const tileBumpCanvas = makeCanvas(128);
  const tbCtx = tileBumpCanvas.getContext('2d')!;
  tbCtx.fillStyle = '#B8B8B8';
  tbCtx.fillRect(0, 0, 128, 128);
  tbCtx.strokeStyle = '#383838';
  tbCtx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    tbCtx.beginPath();
    tbCtx.moveTo(i * 32, 0);
    tbCtx.lineTo(i * 32, 128);
    tbCtx.stroke();
    tbCtx.beginPath();
    tbCtx.moveTo(0, i * 32);
    tbCtx.lineTo(128, i * 32);
    tbCtx.stroke();
  }
  const tileBump = new THREE.CanvasTexture(tileBumpCanvas);
  tileBump.wrapS = THREE.RepeatWrapping;
  tileBump.wrapT = THREE.RepeatWrapping;
  tileBump.repeat.set(2.5, 2.5);

  // 3. Subtle matte plaster micro-relief bump
  const plasterCanvas = makeCanvas(128);
  const pCtx = plasterCanvas.getContext('2d')!;
  pCtx.fillStyle = '#808080';
  pCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 650; i++) {
    const px = (i * 37) % 128;
    const py = (i * 71) % 128;
    const v = 114 + ((i * 19) % 28);
    pCtx.fillStyle = `rgb(${v},${v},${v})`;
    pCtx.fillRect(px, py, 2, 2);
  }
  const plasterBump = new THREE.CanvasTexture(plasterCanvas);
  plasterBump.wrapS = THREE.RepeatWrapping;
  plasterBump.wrapT = THREE.RepeatWrapping;
  plasterBump.repeat.set(3, 3);

  // 4. Woven Persian-minimalist cream/gold rug texture
  const rugCanvas = makeCanvas(256);
  const rCtx = rugCanvas.getContext('2d')!;
  rCtx.fillStyle = '#E5DAC8';
  rCtx.fillRect(0, 0, 256, 256);
  rCtx.strokeStyle = '#C29E56';
  rCtx.lineWidth = 8;
  rCtx.strokeRect(16, 16, 224, 224);
  rCtx.strokeStyle = '#4B4843';
  rCtx.lineWidth = 2;
  rCtx.strokeRect(30, 30, 196, 196);
  for (let y = 40; y < 216; y += 12) {
    rCtx.fillStyle = 'rgba(194, 158, 86, 0.14)';
    rCtx.fillRect(36, y, 184, 3);
  }
  const rugMap = new THREE.CanvasTexture(rugCanvas);
  rugMap.colorSpace = THREE.SRGBColorSpace;
  rugMap.anisotropy = maxAnisotropy;

  return {
    woodMap,
    woodBump,
    tileMap,
    tileBump,
    plasterBump,
    rugMap,
    dispose: () => {
      woodMap.dispose();
      woodBump.dispose();
      tileMap.dispose();
      tileBump.dispose();
      plasterBump.dispose();
      rugMap.dispose();
    },
  };
}

/**
 * Builds composite 3-12 part grounded architectural furniture matching each room kind.
 */
function buildRoomFurniture(
  room: TourRoomNode,
  textures: ProceduralTextures,
  castShadow: boolean
): THREE.Group {
  const group = new THREE.Group();
  const floorY = 0.02;

  const charcoalMat = new THREE.MeshStandardMaterial({ color: '#33363C', roughness: 0.78, metalness: 0.08 });
  const fabricMat = new THREE.MeshStandardMaterial({ color: '#DDD4C6', roughness: 0.9, metalness: 0.02 });
  const accentFabricMat = new THREE.MeshStandardMaterial({ color: '#C5B69F', roughness: 0.88, metalness: 0.02 });
  const walnutMat = new THREE.MeshStandardMaterial({ color: '#6E523A', roughness: 0.58, metalness: 0.05 });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#C29E56', roughness: 0.28, metalness: 0.72 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#EAE5DD', roughness: 0.35, metalness: 0.05 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#D8E7EC',
    roughness: 0.12,
    metalness: 0.15,
    transparent: true,
    opacity: 0.55,
  });
  const rugMat = new THREE.MeshStandardMaterial({
    map: textures.rugMap,
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
  });

  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rotY = 0
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
    group.add(m);
    return m;
  };

  const w = room.width;
  const d = room.depth;

  if (room.kind === 'living') {
    // Area rug (Y offset >= 0.025 above floor to prevent Z-fighting)
    const rugW = Math.min(w * 0.58, 3.2);
    const rugD = Math.min(d * 0.54, 2.3);
    addMesh(new THREE.BoxGeometry(rugW, 0.025, rugD), rugMat, 0, floorY + 0.015, 0.15);

    // L-shaped composite sofa (base, cushions, backrest, side arm, throw pillows)
    const sofaLen = Math.min(w * 0.48, 2.5);
    addMesh(new THREE.BoxGeometry(sofaLen, 0.24, 0.86), walnutMat, -0.2, floorY + 0.14, 0.75);
    addMesh(new THREE.BoxGeometry(sofaLen - 0.08, 0.22, 0.8), fabricMat, -0.2, floorY + 0.36, 0.73);
    addMesh(new THREE.BoxGeometry(sofaLen, 0.44, 0.18), fabricMat, -0.2, floorY + 0.56, 1.09);
    addMesh(new THREE.BoxGeometry(0.18, 0.36, 0.86), accentFabricMat, -0.2 - sofaLen / 2 + 0.09, floorY + 0.42, 0.75);
    addMesh(new THREE.BoxGeometry(0.18, 0.36, 0.86), accentFabricMat, -0.2 + sofaLen / 2 - 0.09, floorY + 0.42, 0.75);

    // Coffee table (walnut base + stone/glass top)
    addMesh(new THREE.BoxGeometry(1.15, 0.28, 0.65), walnutMat, -0.15, floorY + 0.15, -0.15);
    addMesh(new THREE.BoxGeometry(1.22, 0.05, 0.72), stoneMat, -0.15, floorY + 0.31, -0.15);

    // Accent armchair
    addMesh(new THREE.BoxGeometry(0.76, 0.34, 0.74), charcoalMat, w * 0.24, floorY + 0.19, -0.05, -0.4);
    addMesh(new THREE.BoxGeometry(0.72, 0.38, 0.16), charcoalMat, w * 0.24 + 0.12, floorY + 0.46, -0.26, -0.4);

    // Brass standing floor lamp
    const lampX = -w * 0.34;
    const lampZ = 0.85;
    addMesh(new THREE.CylinderGeometry(0.16, 0.18, 0.05, 16), brassMat, lampX, floorY + 0.025, lampZ);
    addMesh(new THREE.CylinderGeometry(0.025, 0.025, 1.38, 12), brassMat, lampX, floorY + 0.72, lampZ);
    const shadeMat = new THREE.MeshStandardMaterial({
      color: '#FAF4E8',
      emissive: '#F6D89B',
      emissiveIntensity: 0.42,
      roughness: 0.7,
    });
    addMesh(new THREE.CylinderGeometry(0.14, 0.22, 0.28, 16), shadeMat, lampX, floorY + 1.42, lampZ);
  } else if (room.kind === 'kitchen') {
    // Back cabinet counter run + stone top
    const runW = Math.min(w * 0.76, 3.0);
    addMesh(new THREE.BoxGeometry(runW, 0.84, 0.62), charcoalMat, 0, floorY + 0.42, -d / 2 + 0.42);
    addMesh(new THREE.BoxGeometry(runW + 0.04, 0.06, 0.68), stoneMat, 0, floorY + 0.87, -d / 2 + 0.42);
    // Brass faucet accent
    addMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 10), brassMat, 0, floorY + 1.04, -d / 2 + 0.32);

    // Central kitchen island + 2 bar stools
    const islandW = Math.min(w * 0.5, 1.9);
    addMesh(new THREE.BoxGeometry(islandW, 0.86, 0.78), walnutMat, 0, floorY + 0.43, 0.22);
    addMesh(new THREE.BoxGeometry(islandW + 0.12, 0.06, 0.88), stoneMat, 0, floorY + 0.89, 0.22);
    for (const sx of [-0.45, 0.45]) {
      addMesh(new THREE.CylinderGeometry(0.03, 0.04, 0.62, 10), charcoalMat, sx, floorY + 0.31, 0.84);
      addMesh(new THREE.CylinderGeometry(0.18, 0.17, 0.07, 14), accentFabricMat, sx, floorY + 0.65, 0.84);
    }

    // Tall matte stainless appliance tower
    const steelMat = new THREE.MeshStandardMaterial({ color: '#B7BCC0', roughness: 0.32, metalness: 0.58 });
    addMesh(new THREE.BoxGeometry(0.72, 1.75, 0.66), steelMat, w / 2 - 0.5, floorY + 0.88, -d / 2 + 0.48);
  } else if (room.kind === 'master_bedroom' || room.kind === 'bedroom') {
    const bedW = room.kind === 'master_bedroom' ? 1.85 : 1.45;
    const bedL = 2.05;
    // Rug beneath bed
    addMesh(new THREE.BoxGeometry(bedW + 0.8, 0.024, bedL + 0.5), rugMat, 0, floorY + 0.014, 0.1);
    // Upholstered bed base + headboard + mattress + duvet + pillows
    addMesh(new THREE.BoxGeometry(bedW, 0.26, bedL), walnutMat, 0, floorY + 0.14, -0.05);
    addMesh(new THREE.BoxGeometry(bedW - 0.06, 0.22, bedL - 0.06), fabricMat, 0, floorY + 0.36, -0.05);
    addMesh(new THREE.BoxGeometry(bedW + 0.1, 0.92, 0.14), charcoalMat, 0, floorY + 0.48, -bedL / 2 - 0.02);
    addMesh(new THREE.BoxGeometry(bedW - 0.04, 0.12, bedL * 0.58), accentFabricMat, 0, floorY + 0.48, 0.32);
    // Two pillows
    addMesh(new THREE.BoxGeometry(bedW * 0.4, 0.12, 0.36), stoneMat, -bedW * 0.23, floorY + 0.52, -bedL / 2 + 0.32);
    addMesh(new THREE.BoxGeometry(bedW * 0.4, 0.12, 0.36), stoneMat, bedW * 0.23, floorY + 0.52, -bedL / 2 + 0.32);

    // Bedside nightstands + warm brass lamps
    for (const side of [-1, 1]) {
      const nx = side * (bedW / 2 + 0.34);
      if (Math.abs(nx) < w / 2 - 0.28) {
        addMesh(new THREE.BoxGeometry(0.46, 0.44, 0.42), walnutMat, nx, floorY + 0.23, -bedL / 2 + 0.26);
        addMesh(new THREE.CylinderGeometry(0.08, 0.11, 0.24, 12), brassMat, nx, floorY + 0.56, -bedL / 2 + 0.26);
      }
    }
  } else if (room.kind === 'bathroom') {
    // Floating vanity + ceramic basin + wall mirror + glass shower enclosure
    addMesh(new THREE.BoxGeometry(1.15, 0.54, 0.48), walnutMat, -w * 0.18, floorY + 0.45, -d / 2 + 0.36);
    addMesh(new THREE.BoxGeometry(1.2, 0.06, 0.52), stoneMat, -w * 0.18, floorY + 0.74, -d / 2 + 0.36);
    addMesh(new THREE.CylinderGeometry(0.22, 0.18, 0.12, 16), stoneMat, -w * 0.18, floorY + 0.82, -d / 2 + 0.36);
    // Walk-in glass shower partition
    addMesh(new THREE.BoxGeometry(0.06, 1.72, d * 0.48), glassMat, w * 0.15, floorY + 0.88, -d * 0.12);
    addMesh(new THREE.BoxGeometry(w * 0.32, 0.06, d * 0.48), stoneMat, w * 0.31, floorY + 0.03, -d * 0.12);
  } else if (room.kind === 'courtyard') {
    // Turquoise architectural pool + stone coping + 2 loungers + 2 composite cypress trees
    const poolW = Math.min(w * 0.52, 3.4);
    const poolD = Math.min(d * 0.48, 2.2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#46A5B4',
      roughness: 0.12,
      metalness: 0.22,
    });
    addMesh(new THREE.BoxGeometry(poolW + 0.34, 0.12, poolD + 0.34), stoneMat, -0.35, floorY + 0.06, 0.15);
    addMesh(new THREE.BoxGeometry(poolW, 0.14, poolD), waterMat, -0.35, floorY + 0.075, 0.15);

    // Sun loungers
    for (const lz of [-0.48, 0.48]) {
      addMesh(new THREE.BoxGeometry(1.35, 0.18, 0.58), walnutMat, w * 0.3, floorY + 0.12, lz);
      addMesh(new THREE.BoxGeometry(1.28, 0.08, 0.52), fabricMat, w * 0.3, floorY + 0.24, lz);
    }

    // Two composite courtyard olive/cypress trees (planter + trunk + layered foliage)
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#587150', roughness: 0.82, metalness: 0.02 });
    const foliageLightMat = new THREE.MeshStandardMaterial({ color: '#6E8863', roughness: 0.8, metalness: 0.02 });
    for (const tx of [-w * 0.38, w * 0.38]) {
      const tz = -d * 0.32;
      addMesh(new THREE.CylinderGeometry(0.28, 0.24, 0.32, 12), stoneMat, tx, floorY + 0.16, tz);
      addMesh(new THREE.CylinderGeometry(0.06, 0.09, 0.72, 10), walnutMat, tx, floorY + 0.62, tz);
      addMesh(new THREE.ConeGeometry(0.42, 0.95, 12), foliageMat, tx, floorY + 1.18, tz);
      addMesh(new THREE.ConeGeometry(0.32, 0.7, 12), foliageLightMat, tx, floorY + 1.56, tz);
    }
  } else if (room.kind === 'balcony' || room.kind === 'facade') {
    // Outdoor bistro table + 2 chairs + planter
    addMesh(new THREE.CylinderGeometry(0.38, 0.38, 0.05, 16), stoneMat, 0, floorY + 0.64, 0);
    addMesh(new THREE.CylinderGeometry(0.04, 0.06, 0.62, 10), charcoalMat, 0, floorY + 0.32, 0);
    for (const cx of [-0.72, 0.72]) {
      addMesh(new THREE.BoxGeometry(0.46, 0.38, 0.46), walnutMat, cx, floorY + 0.2, 0);
      addMesh(new THREE.BoxGeometry(0.42, 0.08, 0.42), fabricMat, cx, floorY + 0.42, 0);
    }
    const shrubMat = new THREE.MeshStandardMaterial({ color: '#5C7654', roughness: 0.85 });
    addMesh(new THREE.BoxGeometry(0.9, 0.34, 0.34), stoneMat, -w * 0.32, floorY + 0.18, 0);
    addMesh(new THREE.SphereGeometry(0.26, 12, 10), shrubMat, -w * 0.32, floorY + 0.48, 0);
  } else if (room.kind === 'shop_floor') {
    // Reception counter + 2 architectural display pedestals + glass showcase
    addMesh(new THREE.BoxGeometry(2.1, 0.94, 0.68), charcoalMat, -w * 0.16, floorY + 0.47, -d * 0.22);
    addMesh(new THREE.BoxGeometry(2.18, 0.06, 0.74), brassMat, -w * 0.16, floorY + 0.96, -d * 0.22);
    for (const px of [-0.9, 0.95]) {
      addMesh(new THREE.BoxGeometry(0.75, 0.72, 0.75), stoneMat, px, floorY + 0.36, 0.75);
      addMesh(new THREE.BoxGeometry(0.68, 0.56, 0.68), glassMat, px, floorY + 1.0, 0.75);
    }
  } else {
    // Office / hallway: Executive desk + chair + sideboard
    addMesh(new THREE.BoxGeometry(1.55, 0.06, 0.78), walnutMat, 0, floorY + 0.74, -0.1);
    addMesh(new THREE.BoxGeometry(0.08, 0.72, 0.72), charcoalMat, -0.68, floorY + 0.37, -0.1);
    addMesh(new THREE.BoxGeometry(0.08, 0.72, 0.72), charcoalMat, 0.68, floorY + 0.37, -0.1);
    addMesh(new THREE.BoxGeometry(0.54, 0.42, 0.52), charcoalMat, 0, floorY + 0.22, 0.62);
    addMesh(new THREE.BoxGeometry(0.52, 0.46, 0.1), charcoalMat, 0, floorY + 0.64, 0.84);
  }

  return group;
}

/**
 * Adds a wall segment along one side of a room, automatically carving out clean doorways
 * with solid wall jambs and top lintels wherever a SharedDoorway intersects that side.
 */
function addCutawayWallWithDoorways(params: {
  parent: THREE.Group;
  room: TourRoomNode;
  side: 'north' | 'south' | 'east' | 'west';
  doorways: SharedDoorway[];
  wallMat: THREE.Material;
  capMat: THREE.Material;
  baseboardMat: THREE.Material;
  wallHeight: number;
  castShadow: boolean;
}) {
  const { parent, room, side, doorways, wallMat, capMat, baseboardMat, wallHeight, castShadow } = params;
  const thick = 0.14;
  const isHorizontal = side === 'north' || side === 'south';
  const length = isHorizontal ? room.width : room.depth;

  const sideDoorways = doorways
    .filter(
      (d) =>
        (d.roomAId === room.id && d.wallA === side) ||
        (d.roomBId === room.id && d.wallB === side)
    )
    .map((d) => {
      const localCenter = isHorizontal ? d.x - room.x : d.z - room.z;
      const halfOpen = Math.min(d.width / 2, length * 0.35);
      return {
        start: Math.max(-length / 2 + 0.22, localCenter - halfOpen),
        end: Math.min(length / 2 - 0.22, localCenter + halfOpen),
      };
    })
    .filter((seg) => seg.end > seg.start + 0.35)
    .sort((a, b) => a.start - b.start);

  // Build solid intervals around openings
  const intervals: Array<{ start: number; end: number }> = [];
  let cursor = -length / 2;
  for (const open of sideDoorways) {
    if (open.start > cursor + 0.08) {
      intervals.push({ start: cursor, end: open.start });
    }
    cursor = Math.max(cursor, open.end);
  }
  if (length / 2 > cursor + 0.08) {
    intervals.push({ start: cursor, end: length / 2 });
  }

  const placeSegment = (segStart: number, segEnd: number, segH: number, segY: number, isCap = false) => {
    const segLen = segEnd - segStart;
    if (segLen <= 0.05) return;
    const mid = (segStart + segEnd) / 2;

    const geo = isHorizontal
      ? new THREE.BoxGeometry(segLen, segH, isCap ? thick + 0.03 : thick)
      : new THREE.BoxGeometry(isCap ? thick + 0.03 : thick, segH, segLen);

    const mesh = new THREE.Mesh(geo, isCap ? capMat : wallMat);
    if (side === 'north') mesh.position.set(mid, segY, -room.depth / 2 + thick / 2);
    if (side === 'south') mesh.position.set(mid, segY, room.depth / 2 - thick / 2);
    if (side === 'west') mesh.position.set(-room.width / 2 + thick / 2, segY, mid);
    if (side === 'east') mesh.position.set(room.width / 2 - thick / 2, segY, mid);

    mesh.castShadow = castShadow;
    mesh.receiveShadow = castShadow;
    parent.add(mesh);
  };

  for (const seg of intervals) {
    // Main wall body
    placeSegment(seg.start, seg.end, wallHeight, 0.02 + wallHeight / 2, false);
    // Crisp architectural top cap trim
    placeSegment(seg.start, seg.end, 0.045, 0.02 + wallHeight + 0.022, true);
    // Subtle baseboard along floor
    const baseLen = seg.end - seg.start;
    const mid = (seg.start + seg.end) / 2;
    const baseGeo = isHorizontal
      ? new THREE.BoxGeometry(baseLen, 0.09, thick + 0.02)
      : new THREE.BoxGeometry(thick + 0.02, 0.09, baseLen);
    const baseMesh = new THREE.Mesh(baseGeo, baseboardMat);
    if (side === 'north') baseMesh.position.set(mid, 0.065, -room.depth / 2 + thick / 2);
    if (side === 'south') baseMesh.position.set(mid, 0.065, room.depth / 2 - thick / 2);
    if (side === 'west') baseMesh.position.set(-room.width / 2 + thick / 2, 0.065, mid);
    if (side === 'east') baseMesh.position.set(room.width / 2 - thick / 2, 0.065, mid);
    parent.add(baseMesh);
  }

  // Add subtle architectural lintels above doorways on indoor walls
  if (wallHeight >= 1.85) {
    for (const open of sideDoorways) {
      const lintelH = Math.max(0.28, wallHeight - 1.72);
      placeSegment(open.start, open.end, lintelH, 0.02 + wallHeight - lintelH / 2, false);
      placeSegment(open.start, open.end, 0.045, 0.02 + wallHeight + 0.022, true);
    }
  }
}

export const PropertyTour3DViewer: React.FC<PropertyTour3DViewerProps> = ({
  tour,
  propertyTitle,
  compact = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const pinElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [hoveredRoomId, setHoveredRoomId] = useState<string | null>(null);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [photoLightboxRoom, setPhotoLightboxRoom] = useState<TourRoomNode | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const activeRoom = useMemo(
    () => tour.rooms.find((r) => r.id === activeRoomId) ?? null,
    [tour.rooms, activeRoomId]
  );

  // Refs shared with the single WebGL lifecycle (never tearing down canvas on React state changes)
  const tourRef = useRef(tour);
  tourRef.current = tour;
  const activeRoomIdRef = useRef<string | null>(activeRoomId);
  activeRoomIdRef.current = activeRoomId;

  const sceneApiRef = useRef<{
    flyToRoom: (roomId: string | null) => void;
    rebuildHouse: (nextTour: PropertyTour3D) => void;
  } | null>(null);

  const handleSelectRoom = useCallback((roomId: string | null) => {
    setActiveRoomId(roomId);
    sceneApiRef.current?.flyToRoom(roomId);
  }, []);

  // Keyboard shortcuts: Escape -> return to Dollhouse overview, H -> toggle dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (photoLightboxRoom) {
          setPhotoLightboxRoom(null);
        } else if (activeRoomIdRef.current) {
          handleSelectRoom(null);
        }
      } else if (e.key.toLowerCase() === 'h') {
        setHudCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSelectRoom, photoLightboxRoom]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (!containerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await containerRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in restricted iframe contexts
    }
  }, []);

  // Single-mount Three.js lifecycle
  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;

    let renderer: THREE.WebGLRenderer;
    let isSoftwareGl = false;

    try {
      // Probe software WebGL renderer before creating final renderer
      const probeCanvas = document.createElement('canvas');
      const probeGl =
        probeCanvas.getContext('webgl2') ||
        probeCanvas.getContext('webgl') ||
        probeCanvas.getContext('experimental-webgl');
      if (!probeGl) {
        setWebglFailed(true);
        return;
      }
      const glProbe = probeGl as WebGLRenderingContext;
      const debugExt = glProbe.getExtension('WEBGL_debug_renderer_info');
      const rendererName = debugExt
        ? String(glProbe.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || '')
        : '';
      isSoftwareGl = /swiftshader|llvmpipe|softpipe|mesa|microsoft basic render|angle.*swiftshader/i.test(
        rendererName
      );

      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(mountEl.clientWidth, 320);
    const height = Math.max(mountEl.clientHeight, 260);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.cursor = 'grab';
    canvas.setAttribute('data-testid', 'tour3d-canvas');
    mountEl.innerHTML = '';
    mountEl.appendChild(canvas);

    const scene = new THREE.Scene();
    const bgHex = '#EDE6DC';
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 24, 58);

    // Studio IBL on every device so PBR surfaces have rich reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // 3-Point Warm/Cool Architectural Lighting
    const hemiLight = new THREE.HemisphereLight('#E3ECF7', '#C8B8A2', 1.15);
    hemiLight.position.set(0, 18, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF3E0', 1.95);
    keyLight.position.set(11, 18, 12);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 45;
      keyLight.shadow.camera.left = -14;
      keyLight.shadow.camera.right = 14;
      keyLight.shadow.camera.top = 14;
      keyLight.shadow.camera.bottom = -14;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#F3DEC0', 0.55);
    rimLight.position.set(-12, 9, -10);
    scene.add(rimLight);

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.15, 110);
    const getResponsiveDollhousePreset = () => {
      const base = getDollhouseCameraPreset(tourRef.current.rooms);
      const portraitBoost = camera.aspect < 0.95 ? Math.min(1.42, 1.02 / Math.max(camera.aspect, 0.65)) : 1;
      const dx = base.position[0] - base.target[0];
      const dy = base.position[1] - base.target[1];
      const dz = base.position[2] - base.target[2];
      return {
        position: [
          base.target[0] + dx * portraitBoost,
          base.target[1] + dy * portraitBoost,
          base.target[2] + dz * portraitBoost,
        ] as [number, number, number],
        target: base.target,
      };
    };
    const initialPreset = getResponsiveDollhousePreset();
    camera.position.set(...initialPreset.position);

    const controls = new OrbitControls(camera, canvas);
    controls.target.set(...initialPreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.465;
    controls.minDistance = 1.6;
    controls.maxDistance = 32;
    controls.panSpeed = 0.75;
    controls.rotateSpeed = 0.75;
    controls.update();

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const proceduralTextures = createProceduralTextures(maxAnisotropy);
    const textureLoader = new THREE.TextureLoader();

    // Mutable house scene containers
    let houseGroup = new THREE.Group();
    scene.add(houseGroup);
    let floorInteractables: THREE.Mesh[] = [];
    let highlightRings = new Map<string, THREE.Mesh>();
    let loadedPhotoTextures: THREE.Texture[] = [];

    // Scratch vectors allocated once outside loops
    const scratchVec = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    // Camera transition state
    let transitionActive = false;
    const goalPos = new THREE.Vector3(...initialPreset.position);
    const goalTarget = new THREE.Vector3(...initialPreset.target);
    let lastFrameTime = performance.now();

    // On-demand render scheduler + software-GL fenceSync pacing
    let rafId = 0;
    let fenceTimerId = 0;
    let dirty = false;
    let isDisposed = false;
    let contextLost = false;

    const updateProjectedPins = () => {
      const cw = mountEl.clientWidth;
      const ch = mountEl.clientHeight;
      if (cw <= 0 || ch <= 0) return;

      for (const room of tourRef.current.rooms) {
        const el = pinElsRef.current.get(room.id);
        if (!el) continue;

        // Hide floating 3D pins whenever inside a room so adjacent room pins never bleed through walls
        if (activeRoomIdRef.current !== null) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }

        scratchVec.set(room.x, room.kind === 'courtyard' || room.kind === 'balcony' ? 0.55 : 0.95, room.z);
        scratchVec.project(camera);

        if (scratchVec.z > 1 || scratchVec.z < -1) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }

        const sx = (scratchVec.x * 0.5 + 0.5) * cw;
        const sy = (-scratchVec.y * 0.5 + 0.5) * ch;
        const insideBounds = sx > 28 && sx < cw - 28 && sy > 52 && sy < ch - 76;
        if (!insideBounds) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }

        el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -50%)`;
        el.style.opacity = activeRoomIdRef.current ? '0.78' : '1';
        el.style.pointerEvents = 'auto';
      }
    };

    const scheduleAfterDraw = (cb: () => void) => {
      if (!isSoftwareGl) {
        rafId = requestAnimationFrame(cb);
        return;
      }
      const gl = renderer.getContext();
      if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          gl.flush();
          const poll = () => {
            if (isDisposed) {
              gl.deleteSync(sync);
              return;
            }
            const status = gl.clientWaitSync(sync, 0, 0);
            if (status === gl.WAIT_FAILED || status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
              gl.deleteSync(sync);
              rafId = requestAnimationFrame(cb);
            } else {
              fenceTimerId = window.setTimeout(poll, 4);
            }
          };
          fenceTimerId = window.setTimeout(poll, 2);
          return;
        }
      }
      rafId = requestAnimationFrame(cb);
    };

    const renderStep = () => {
      rafId = 0;
      if (isDisposed || contextLost) return;
      dirty = false;

      const now = performance.now();
      const dt = Math.min((now - lastFrameTime) / 1000, 0.08);
      lastFrameTime = now;

      let needsNext = false;

      if (transitionActive) {
        const lambda = isSoftwareGl ? 10 : 6.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, goalPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, goalPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, goalPos.z, lambda, dt);

        controls.target.x = THREE.MathUtils.damp(controls.target.x, goalTarget.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, goalTarget.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, goalTarget.z, lambda, dt);

        if (
          camera.position.distanceTo(goalPos) < 0.04 &&
          controls.target.distanceTo(goalTarget) < 0.04
        ) {
          camera.position.copy(goalPos);
          controls.target.copy(goalTarget);
          transitionActive = false;
        } else {
          needsNext = true;
        }
      }

      const dampingChanged = controls.update();
      if (dampingChanged && controls.enableDamping) {
        needsNext = true;
      }

      renderer.render(scene, camera);
      updateProjectedPins();

      if (needsNext || dirty) {
        dirty = false;
        scheduleAfterDraw(renderStep);
      }
    };

    const requestRender = () => {
      if (isDisposed || contextLost) return;
      if (rafId !== 0) {
        dirty = true;
        return;
      }
      lastFrameTime = performance.now();
      rafId = requestAnimationFrame(renderStep);
    };

    // Dispose helper for houseGroup rebuilds
    const disposeHouseGroup = () => {
      houseGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
      loadedPhotoTextures.forEach((t) => t.dispose());
      loadedPhotoTextures = [];
      scene.remove(houseGroup);
      floorInteractables = [];
      highlightRings.clear();
    };

    const buildHouse = (nextTour: PropertyTour3D) => {
      disposeHouseGroup();
      houseGroup = new THREE.Group();
      scene.add(houseGroup);

      const rooms = nextTour.rooms;
      if (!rooms.length) return;

      const doorways = computeSharedDoorways(rooms);

      // Compute architectural plinth footprint beneath the entire home
      const minX = Math.min(...rooms.map((r) => r.x - r.width / 2)) - 0.7;
      const maxX = Math.max(...rooms.map((r) => r.x + r.width / 2)) + 0.7;
      const minZ = Math.min(...rooms.map((r) => r.z - r.depth / 2)) - 0.7;
      const maxZ = Math.max(...rooms.map((r) => r.z + r.depth / 2)) + 0.7;
      const plinthW = maxX - minX;
      const plinthD = maxZ - minZ;

      const plinthMat = new THREE.MeshStandardMaterial({
        color: '#DDD3C4',
        roughness: 0.85,
        metalness: 0.04,
      });
      const plinthMesh = new THREE.Mesh(new THREE.BoxGeometry(plinthW, 0.24, plinthD), plinthMat);
      plinthMesh.position.set((minX + maxX) / 2, -0.12, (minZ + maxZ) / 2);
      plinthMesh.receiveShadow = !isSoftwareGl;
      houseGroup.add(plinthMesh);

      // Architectural gold hairline trim around base plinth
      const plinthTrimMat = new THREE.MeshStandardMaterial({
        color: '#C29E56',
        roughness: 0.35,
        metalness: 0.65,
      });
      const plinthTrim = new THREE.Mesh(
        new THREE.BoxGeometry(plinthW + 0.06, 0.035, plinthD + 0.06),
        plinthTrimMat
      );
      plinthTrim.position.set((minX + maxX) / 2, -0.22, (minZ + maxZ) / 2);
      houseGroup.add(plinthTrim);

      // Subtle architectural floor plane extending into horizon fog
      const groundMat = new THREE.MeshStandardMaterial({
        color: '#E6DED2',
        roughness: 0.95,
        metalness: 0.0,
      });
      const groundPlane = new THREE.Mesh(new THREE.CircleGeometry(42, 32), groundMat);
      groundPlane.rotation.x = -Math.PI / 2;
      groundPlane.position.y = -0.25;
      groundPlane.receiveShadow = !isSoftwareGl;
      houseGroup.add(groundPlane);

      const capMat = new THREE.MeshStandardMaterial({
        color: '#34363B',
        roughness: 0.55,
        metalness: 0.15,
      });
      const baseboardMat = new THREE.MeshStandardMaterial({
        color: '#C7B8A2',
        roughness: 0.65,
        metalness: 0.05,
      });

      for (const room of rooms) {
        const roomGroup = new THREE.Group();
        roomGroup.position.set(room.x, 0, room.z);
        houseGroup.add(roomGroup);

        const isWoodFloor =
          room.kind === 'living' ||
          room.kind === 'master_bedroom' ||
          room.kind === 'bedroom' ||
          room.kind === 'office_room';

        const floorMat = new THREE.MeshStandardMaterial({
          map: isWoodFloor ? proceduralTextures.woodMap : proceduralTextures.tileMap,
          bumpMap: isWoodFloor ? proceduralTextures.woodBump : proceduralTextures.tileBump,
          bumpScale: 0.015,
          color: 0xffffff,
          roughness: isWoodFloor ? 0.62 : 0.45,
          metalness: 0.04,
        });

        // Room floor mesh (also raycast target for clicking into the room)
        const floorGeo = new THREE.BoxGeometry(room.width - 0.04, 0.04, room.depth - 0.04);
        const floorMesh = new THREE.Mesh(floorGeo, floorMat);
        floorMesh.position.set(0, 0.0, 0);
        floorMesh.receiveShadow = !isSoftwareGl;
        floorMesh.userData = { roomId: room.id };
        roomGroup.add(floorMesh);
        floorInteractables.push(floorMesh);

        // Hover/active champagne-gold perimeter highlight ring
        const ringGeo = new THREE.RingGeometry(
          Math.min(room.width, room.depth) * 0.24,
          Math.min(room.width, room.depth) * 0.28,
          28
        );
        const ringMat = new THREE.MeshBasicMaterial({
          color: '#C29E56',
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = -Math.PI / 2;
        ringMesh.position.set(0, 0.042, 0);
        roomGroup.add(ringMesh);
        highlightRings.set(room.id, ringMesh);

        // Cutaway walls scaled cleanly for dollhouse visibility
        const isOutdoor = room.kind === 'courtyard' || room.kind === 'balcony' || room.kind === 'facade';
        const cutawayHeight = isOutdoor ? 0.95 : Math.min(room.height * 0.78, 2.22);

        const wallMat = new THREE.MeshStandardMaterial({
          color: room.wallColor,
          bumpMap: proceduralTextures.plasterBump,
          bumpScale: 0.01,
          roughness: 0.86,
          metalness: 0.02,
        });

        const sides: Array<'north' | 'south' | 'east' | 'west'> = ['north', 'south', 'east', 'west'];
        for (const side of sides) {
          // Keep south front facade wall slightly lower on outdoor spaces for clear viewing
          const h = isOutdoor && side === 'south' ? 0.55 : cutawayHeight;
          addCutawayWallWithDoorways({
            parent: roomGroup,
            room,
            side,
            doorways,
            wallMat,
            capMat,
            baseboardMat,
            wallHeight: h,
            castShadow: !isSoftwareGl,
          });
        }

        // Framed real captured room photo mounted on interior north wall (when photo exists)
        if (room.photoUrl && !isOutdoor) {
          const panelW = Math.min(room.width * 0.48, 1.9);
          const panelH = Math.min(cutawayHeight * 0.48, 1.05);
          const frameY = Math.min(cutawayHeight * 0.54, 1.24);
          const wallZ = -room.depth / 2 + 0.165;

          // Architectural charcoal-and-gold backing frame
          const frameMesh = new THREE.Mesh(
            new THREE.BoxGeometry(panelW + 0.1, panelH + 0.1, 0.03),
            new THREE.MeshStandardMaterial({ color: '#2F3035', roughness: 0.45, metalness: 0.25 })
          );
          frameMesh.position.set(0, frameY, wallZ);
          roomGroup.add(frameMesh);

          const photoMat = new THREE.MeshStandardMaterial({
            color: '#EAE3D6',
            roughness: 0.55,
            metalness: 0.02,
          });
          const photoPlane = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), photoMat);
          photoPlane.position.set(0, frameY, wallZ + 0.018);
          roomGroup.add(photoPlane);

          textureLoader.load(
            room.photoUrl,
            (tex) => {
              if (isDisposed) {
                tex.dispose();
                return;
              }
              tex.colorSpace = THREE.SRGBColorSpace;
              tex.anisotropy = maxAnisotropy;
              loadedPhotoTextures.push(tex);
              photoMat.map = tex;
              photoMat.color.setHex(0xffffff);
              photoMat.needsUpdate = true;
              requestRender();
            },
            undefined,
            () => {
              // Silent graceful fallback to warm neutral architectural canvas
            }
          );
        }

        // Composite architectural furniture tailored to room kind
        const furniture = buildRoomFurniture(room, proceduralTextures, !isSoftwareGl);
        roomGroup.add(furniture);
      }

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      requestRender();
    };

    buildHouse(tourRef.current);

    const flyToRoom = (roomId: string | null) => {
      if (!roomId) {
        const preset = getResponsiveDollhousePreset();
        goalPos.set(...preset.position);
        goalTarget.set(...preset.target);
        controls.minDistance = 2.5;
        controls.maxDistance = 36;
      } else {
        const room = tourRef.current.rooms.find((r) => r.id === roomId);
        if (!room) return;
        const preset = getRoomCameraPreset(room);
        goalPos.set(...preset.position);
        goalTarget.set(...preset.target);
        controls.minDistance = 0.8;
        controls.maxDistance = 12;
      }

      highlightRings.forEach((mesh, id) => {
        const mat = mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = id === roomId ? 0.55 : 0;
      });

      transitionActive = true;
      requestRender();
    };

    sceneApiRef.current = {
      flyToRoom,
      rebuildHouse: (nextTour) => {
        buildHouse(nextTour);
        flyToRoom(null);
      },
    };

    // OrbitControls events: cancel scripted fly-in on manual drag & re-render on orbit
    const onControlStart = () => {
      transitionActive = false;
      canvas.style.cursor = 'grabbing';
    };
    const onControlEnd = () => {
      canvas.style.cursor = 'grab';
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    // Raycast click-to-enter and hover highlight (with drag threshold)
    let downX = 0;
    let downY = 0;
    let currentHovered: string | null = null;

    const raycastRoomAt = (clientX: number, clientY: number): string | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(floorInteractables, false);
      if (hits.length > 0 && typeof hits[0].object.userData?.roomId === 'string') {
        return hits[0].object.userData.roomId;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      const roomId = raycastRoomAt(e.clientX, e.clientY);
      if (roomId !== currentHovered) {
        currentHovered = roomId;
        setHoveredRoomId(roomId);
        canvas.style.cursor = roomId ? 'pointer' : 'grab';
        highlightRings.forEach((mesh, id) => {
          const mat = mesh.material as THREE.MeshBasicMaterial;
          if (id === activeRoomIdRef.current) {
            mat.opacity = 0.55;
          } else {
            mat.opacity = id === roomId ? 0.38 : 0;
          }
        });
        requestRender();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 6) return; // User orbited/panned, don't hijack click
      const roomId = raycastRoomAt(e.clientX, e.clientY);
      if (roomId) {
        setActiveRoomId(roomId);
        flyToRoom(roomId);
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);

    // WebGL context loss resilience
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      setWebglFailed(true);
    };
    const onContextRestored = () => {
      contextLost = false;
      setWebglFailed(false);
      requestRender();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    // Responsive ResizeObserver
    const resizeObserver = new ResizeObserver(() => {
      if (isDisposed) return;
      const nw = Math.max(mountEl.clientWidth, 260);
      const nh = Math.max(mountEl.clientHeight, 220);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh, false);
      requestRender();
    });
    resizeObserver.observe(mountEl);

    return () => {
      isDisposed = true;
      sceneApiRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      if (fenceTimerId) clearTimeout(fenceTimerId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      disposeHouseGroup();
      proceduralTextures.dispose();
      envTarget.dispose();
      renderer.dispose();
      mountEl.innerHTML = '';
    };
  }, []);

  // Rebuild house scene if the tour object itself changes (e.g., inside Studio preview)
  const tourSignature = useMemo(
    () => `${tour.createdAt}-${tour.rooms.map((r) => `${r.id}:${r.photoUrl ?? ''}`).join('|')}`,
    [tour]
  );
  const firstSignatureRef = useRef(tourSignature);
  useEffect(() => {
    if (firstSignatureRef.current === tourSignature) return;
    firstSignatureRef.current = tourSignature;
    setActiveRoomId(null);
    sceneApiRef.current?.rebuildHouse(tour);
  }, [tour, tourSignature]);

  const hoveredRoom = useMemo(
    () => tour.rooms.find((r) => r.id === hoveredRoomId) ?? null,
    [tour.rooms, hoveredRoomId]
  );

  // Graceful 2D Interactive Fallback if WebGL is unavailable
  if (webglFailed) {
    const selected = activeRoom ?? tour.rooms[0];
    return (
      <div
        className={`rounded-2xl border border-[#DDD4C6] bg-[#FAF7F1] p-4 sm:p-5 ${className}`}
        data-testid="tour3d-fallback"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5DDD1]">
          <div>
            <p className="text-xs font-medium text-[#8C7038]">تور تعاملی فضاهای ملک (حالت جایگزین دوبعدی)</p>
            <h3 className="text-base font-semibold text-[#2B2D33] mt-0.5">
              {propertyTitle || 'نقشه فضاهای ملک'}
            </h3>
          </div>
          <span className="text-xs text-[#6B6760]">
            {toPersianDigits(tour.rooms.length)} فضای قابل مشاهده
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mt-4">
          <div className="md:col-span-5 space-y-2">
            {tour.rooms.map((room) => {
              const isSelected = selected?.id === room.id;
              return (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => setActiveRoomId(room.id)}
                  className={`w-full text-right px-3.5 py-2.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'bg-[#2F3035] text-[#FAF7F1] border-[#2F3035]'
                      : 'bg-white text-[#2B2D33] border-[#E0D8CB] hover:border-[#C29E56]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm">{room.name}</span>
                    <span className={`text-xs ${isSelected ? 'text-[#E5C989]' : 'text-[#7A756D]'}`}>
                      {toPersianDigits(room.width)} × {toPersianDigits(room.depth)} متر
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="md:col-span-7 rounded-xl border border-[#E0D8CB] bg-white overflow-hidden">
            {selected?.photoUrl ? (
              <img
                src={selected.photoUrl}
                alt={selected.photoAlt || selected.name}
                className="w-full h-56 object-cover"
              />
            ) : (
              <div className="w-full h-56 bg-[#EDE6DC] flex items-center justify-center text-[#7A756D] text-sm">
                تصویر واقعی این فضا ثبت نشده است
              </div>
            )}
            {selected && (
              <div className="p-3.5">
                <h4 className="font-semibold text-sm text-[#2B2D33]">{selected.name}</h4>
                {selected.aiSummary && (
                  <p className="text-xs text-[#5E5A53] mt-1 leading-relaxed">{selected.aiSummary}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="tour3d-viewer"
      data-active-room={activeRoomId ?? 'overview'}
      className={`relative w-full overflow-hidden rounded-2xl border border-[#DDD4C6] bg-[#EDE6DC] select-none ${
        isFullscreen
          ? 'h-screen rounded-none border-0'
          : compact
            ? 'h-[360px] sm:h-[420px]'
            : 'h-[400px] sm:h-[500px] lg:h-[540px]'
      } ${className}`}
    >
      {/* Dedicated isolated WebGL canvas mount — never re-renders children */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Projected clickable 3D room labels (DOM transforms updated imperatively) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
        {tour.rooms.map((room) => (
          <button
            key={room.id}
            ref={(el) => {
              if (el) pinElsRef.current.set(room.id, el);
              else pinElsRef.current.delete(room.id);
            }}
            type="button"
            onClick={() => handleSelectRoom(room.id)}
            aria-label={`ورود به ${room.name}`}
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 inline-flex items-center gap-1 rounded-lg border border-[#2F3035]/20 bg-[#FAF7F1] px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-semibold text-[#2B2D33] shadow-sm transition-colors hover:border-[#C29E56] hover:bg-[#2F3035] hover:text-[#FAF7F1] focus-visible:outline-2 focus-visible:outline-[#C29E56]"
          >
            <DoorOpen className="w-3 h-3 text-[#A6843E] shrink-0" />
            <span className="whitespace-nowrap">{room.name}</span>
          </button>
        ))}
      </div>

      {/* Top Minimal Architectural Status Strip (solid surface, zero backdrop-blur) */}
      <div className="pointer-events-none absolute top-3 inset-x-3 z-20 flex flex-wrap items-start justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-[#DDD4C6] bg-[#FAF7F1] px-3 py-2 shadow-sm max-w-[82%] sm:max-w-md">
          {activeRoom ? (
            <DoorOpen className="w-4 h-4 text-[#A6843E] shrink-0" />
          ) : (
            <Box className="w-4 h-4 text-[#A6843E] shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#2B2D33] truncate">
              {activeRoom ? `داخل فضا: ${activeRoom.name}` : 'نمای سه‌بعدی کلی خانه'}
            </p>
            <p className="text-[11px] text-[#6B6760] truncate">
              {activeRoom
                ? `ابعاد تقریبی ${toPersianDigits(activeRoom.width)} × ${toPersianDigits(activeRoom.depth)} متر · برای چرخش بکشید`
                : hoveredRoom
                  ? `برای ورود به «${hoveredRoom.name}» کلیک کنید`
                  : 'برای ورود به هر اتاق روی آن کلیک کنید یا برای چرخش بکشید'}
            </p>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {activeRoom && activeRoom.photoUrl && (
            <button
              type="button"
              onClick={() => setPhotoLightboxRoom(activeRoom)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#2F3035] bg-[#2F3035] px-3 py-2 text-xs font-medium text-[#FAF7F1] shadow-sm hover:bg-[#1E2024] transition-colors"
            >
              <ImageIcon className="w-3.5 h-3.5 text-[#E3C685]" />
              <span>عکس واقعی فضا</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'خروج از حالت تمام‌صفحه' : 'نمایش تمام‌صفحه مدل سه‌بعدی'}
            className="inline-flex items-center justify-center rounded-xl border border-[#DDD4C6] bg-[#FAF7F1] p-2 text-[#2B2D33] shadow-sm hover:border-[#C29E56] transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Inside-room architectural highlight note (compact, bottom-left above dock) */}
      {activeRoom && activeRoom.aiSummary && !hudCollapsed && (
        <div className="hidden sm:block absolute bottom-[76px] right-3 z-20 max-w-sm rounded-xl border border-[#DDD4C6] bg-[#FAF7F1] px-3.5 py-2.5 shadow-sm">
          <p className="text-xs text-[#3C3B38] leading-relaxed">{activeRoom.aiSummary}</p>
          {activeRoom.detectedFeatures && activeRoom.detectedFeatures.length > 0 && (
            <p className="text-[11px] text-[#8C7038] mt-1 font-medium">
              {activeRoom.detectedFeatures.join(' · ')}
            </p>
          )}
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Zero Viewport Occlusion, solid matte fill) */}
      <div className="absolute bottom-3 inset-x-3 z-20 flex flex-col items-center pointer-events-none">
        {hudCollapsed ? (
          <button
            type="button"
            onClick={() => setHudCollapsed(false)}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-xl border border-[#DDD4C6] bg-[#FAF7F1] px-3.5 py-2 text-xs font-medium text-[#2B2D33] shadow-sm hover:border-[#C29E56]"
          >
            <ChevronUp className="w-3.5 h-3.5 text-[#A6843E]" />
            <span>نمایش کنترل اتاق‌ها ({toPersianDigits(tour.rooms.length)})</span>
          </button>
        ) : (
          <div className="pointer-events-auto w-full max-w-3xl rounded-xl border border-[#DDD4C6] bg-[#FAF7F1] p-2 shadow-md">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleSelectRoom(null)}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeRoomId === null
                    ? 'bg-[#2F3035] text-[#FAF7F1]'
                    : 'bg-[#EDE6DC] text-[#2B2D33] hover:bg-[#E2D8C9]'
                }`}
              >
                <Home className="w-3.5 h-3.5 text-[#C29E56]" />
                <span>نمای کلی خانه</span>
              </button>

              <div className="h-5 w-px bg-[#DDD4C6] shrink-0" />

              <div className="flex-1 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {tour.rooms.map((room) => {
                  const selected = activeRoomId === room.id;
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => handleSelectRoom(room.id)}
                      className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#C29E56] text-[#1E1E22] font-semibold'
                          : 'bg-white border border-[#E4DCD0] text-[#3B3A37] hover:border-[#C29E56]'
                      }`}
                    >
                      <Compass className={`w-3 h-3 ${selected ? 'text-[#1E1E22]' : 'text-[#8C7038]'}`} />
                      <span>{room.name}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setHudCollapsed(true)}
                aria-label="مخفی‌کردن نوار اتاق‌ها"
                title="مخفی‌کردن کنترل‌ها (کلید H)"
                className="shrink-0 inline-flex items-center justify-center rounded-lg p-1.5 text-[#6B6760] hover:bg-[#EDE6DC] hover:text-[#2B2D33] transition-colors"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Real Room Photo Lightbox Modal */}
      {photoLightboxRoom && photoLightboxRoom.photoUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`تصویر واقعی ${photoLightboxRoom.name}`}
          className="absolute inset-0 z-30 flex items-center justify-center bg-[#1E2024]/85 p-4"
        >
          <div className="relative w-full max-w-2xl rounded-2xl border border-[#DDD4C6] bg-[#FAF7F1] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E5DDD1]">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 text-[#A6843E] shrink-0" />
                <h4 className="text-sm font-semibold text-[#2B2D33] truncate">
                  تصویر ثبت‌شده: {photoLightboxRoom.name}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPhotoLightboxRoom(null)}
                aria-label="بستن تصویر واقعی فضا"
                className="rounded-lg p-1.5 text-[#5E5A53] hover:bg-[#EDE6DC]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-[#1A1C20]">
              <img
                src={photoLightboxRoom.photoUrl}
                alt={photoLightboxRoom.photoAlt || photoLightboxRoom.name}
                className="w-full max-h-[340px] object-contain mx-auto"
              />
            </div>
            {photoLightboxRoom.aiSummary && (
              <div className="px-4 py-3 text-xs text-[#4C4943] leading-relaxed bg-[#FAF7F1]">
                {photoLightboxRoom.aiSummary}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
