import * as THREE from 'three';

export interface Mission {
  id: string;
  title: string;
  description: string;
  targetCount: number;
  currentCount: number;
  completed: boolean;
  rewardText: string;
  type: 'visit_worlds' | 'collect_crystals' | 'open_portals' | 'speed_run';
}

export interface FloatingCrystal {
  id: number;
  mesh: THREE.Mesh;
  worldKind: 'courtyard' | 'nature';
  sceneId: string | null;
  collected: boolean;
  basePosition: THREE.Vector3;
  floatOffset: number;
}

export const INITIAL_MISSIONS: Mission[] = [
  {
    id: 'first_portal',
    title: 'Apprentice Sorcerer',
    description: 'Cast your first Sling Ring portal to any destination.',
    targetCount: 1,
    currentCount: 0,
    completed: false,
    rewardText: 'Sling Ring Mastery Unlocked',
    type: 'open_portals',
  },
  {
    id: 'explore_realms',
    title: 'Multiversal Explorer',
    description: 'Step through portals to explore 3 distinct destination worlds.',
    targetCount: 3,
    currentCount: 0,
    completed: false,
    rewardText: 'Expanded Horizon Access',
    type: 'visit_worlds',
  },
  {
    id: 'gather_crystals',
    title: 'Ember Shard Hunter',
    description: 'Find and collect 5 floating temporal crystals hidden across the courtyard and destination worlds.',
    targetCount: 5,
    currentCount: 0,
    completed: false,
    rewardText: 'Aura Resonator Active',
    type: 'collect_crystals',
  },
  {
    id: 'speed_master',
    title: 'Dimension Drifter',
    description: 'Sprint (hold Shift) for a continuous duration of 8 seconds.',
    targetCount: 8,
    currentCount: 0,
    completed: false,
    rewardText: 'Swift Foot Agility',
    type: 'speed_run',
  },
];

export function createCrystalMesh(): THREE.Mesh {
  const geo = new THREE.OctahedronGeometry(0.35, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffb347,
    emissive: new THREE.Color(0xff6e14),
    emissiveIntensity: 0.9,
    roughness: 0.15,
    metalness: 0.85,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

