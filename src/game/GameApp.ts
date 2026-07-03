import * as THREE from 'three';
import RAPIER, { ColliderDesc, RigidBody, RigidBodyDesc, World } from '@dimforge/rapier3d-compat';
import { loadMap } from './mapLoader';
import { InputManager } from './input';
import { LoadedMap, Marker } from './types';

const BOARD_RADIUS = 10.5;
const BOARD_HALF_THICKNESS = 0.35;
const BOARD_WALL_HEIGHT = 1.6;
const BOARD_WALL_THICKNESS = 0.55;
const BOARD_TOP_Y = BOARD_HALF_THICKNESS;
const MARBLE_RADIUS = 0.42;
const CHECKPOINT_HEIGHT = 0.2;
const GOAL_HEIGHT = 0.24;
const MAX_TILT_RADIANS = THREE.MathUtils.degToRad(2.2);
const TILT_RESPONSE = 6;
const FIXED_TIMESTEP = 1 / 120;
const MAP_OPTIONS = [
  { name: 'Training Ground', url: '/maps/training-ground.svg' },
  { name: 'Checkpoint Carousel', url: '/maps/checkpoint-carousel.svg' }
] as const;

type BoardBundle = {
  group: THREE.Group;
  rigidBody: RigidBody;
};

type BoardPoint = {
  x: number;
  z: number;
};

type WallSegment = {
  id: string;
  start: BoardPoint;
  end: BoardPoint;
  thickness: number;
};

export class GameApp {
  private readonly root: HTMLElement;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private readonly clock = new THREE.Clock();
  private readonly input = new InputManager();
  private readonly statusText = document.createElement('p');
  private readonly checkpointText = document.createElement('p');
  private readonly toast = document.createElement('div');
  private readonly boardGroup = new THREE.Group();
  private readonly shadowFloor = new THREE.Mesh(
    new THREE.CircleGeometry(24, 64),
    new THREE.ShadowMaterial({ opacity: 0.28 })
  );

  private world!: World;
  private boardBundle: BoardBundle | null = null;
  private marbleBody!: RigidBody;
  private marbleMesh!: THREE.Mesh;
  private loadedMap!: LoadedMap;
  private pendingMap: Promise<void> | null = null;
  private animationFrame = 0;
  private accumulator = 0;
  private currentTilt = new THREE.Vector2();
  private targetTilt = new THREE.Vector2();
  private currentCheckpoint!: Marker;
  private checkpointIndex = -1;
  private hasWon = false;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  async start() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -19.62, z: 0 });

    this.setupRenderer();
    this.setupScene();
    this.setupHud();
    this.setupPhysics();

    await this.loadSelectedMap(MAP_OPTIONS[0].url);

    this.clock.start();
    this.animationFrame = requestAnimationFrame(this.animate);
  }

  private setupRenderer() {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.root.appendChild(this.renderer.domElement);

    this.camera.position.set(0, 24, 0.001);
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(0, 0, 0);

    window.addEventListener('resize', this.onResize);
  }

  private setupScene() {
    this.scene.background = new THREE.Color('#08101b');
    this.scene.fog = new THREE.Fog('#08101b', 28, 52);

    const hemiLight = new THREE.HemisphereLight('#d9ecff', '#102132', 1.5);
    this.scene.add(hemiLight);

    const sun = new THREE.DirectionalLight('#fff4dd', 2.4);
    sun.position.set(12, 18, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 70;
    sun.shadow.camera.left = -18;
    sun.shadow.camera.right = 18;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    this.scene.add(sun);

    this.shadowFloor.rotation.x = -Math.PI / 2;
    this.shadowFloor.position.y = -7.8;
    this.shadowFloor.receiveShadow = true;
    this.scene.add(this.shadowFloor);

    const environment = new THREE.Mesh(
      new THREE.CylinderGeometry(21, 21, 2, 64),
      new THREE.MeshStandardMaterial({
        color: '#0c1625',
        metalness: 0.05,
        roughness: 0.96
      })
    );
    environment.position.y = -8.9;
    environment.receiveShadow = true;
    this.scene.add(environment);

    this.scene.add(this.boardGroup);
  }

  private setupHud() {
    this.toast.className = 'toast';
    this.root.appendChild(this.toast);

    window.addEventListener('keydown', (event) => {
      if (event.code === 'KeyR') {
        this.resetToCheckpoint();
      }
    });
  }

  private setupPhysics() {
    const marbleGeometry = new THREE.SphereGeometry(MARBLE_RADIUS, 48, 48);
    const marbleMaterial = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      metalness: 0.08,
      roughness: 0.18
    });

    this.marbleMesh = new THREE.Mesh(marbleGeometry, marbleMaterial);
    this.marbleMesh.castShadow = true;
    this.marbleMesh.receiveShadow = true;
    this.scene.add(this.marbleMesh);

    const marbleDesc = RigidBodyDesc.dynamic()
      .setTranslation(0, 3, 0)
      .setCanSleep(false)
      .setLinearDamping(0.18)
      .setAngularDamping(0.1);
    this.marbleBody = this.world.createRigidBody(marbleDesc);
    const marbleCollider = ColliderDesc.ball(MARBLE_RADIUS)
      .setRestitution(0.06)
      .setFriction(0.9)
      .setDensity(1.2);
    this.world.createCollider(marbleCollider, this.marbleBody);
  }

  private async loadSelectedMap(url: string) {
    if (this.pendingMap) {
      return;
    }

    const selected = MAP_OPTIONS.find((option) => option.url === url) ?? MAP_OPTIONS[0];
    this.pendingMap = (async () => {
      this.statusText.textContent = `Loading ${selected.name}...`;
      const map = await loadMap(selected.url, selected.name);
      this.loadedMap = map;
      this.rebuildBoard(map);
      this.currentCheckpoint = map.start;
      this.checkpointIndex = -1;
      this.resetToCheckpoint();
      this.statusText.textContent = `Reach the goal on ${selected.name}.`;
    })();

    try {
      await this.pendingMap;
    } finally {
      this.pendingMap = null;
    }
  }

  private rebuildBoard(map: LoadedMap) {
    if (this.boardBundle) {
      this.boardGroup.remove(this.boardBundle.group);
      this.world.removeRigidBody(this.boardBundle.rigidBody);
    }

    const group = new THREE.Group();
    group.position.y = 0;
    this.boardGroup.add(group);

    const rigidBody = this.world.createRigidBody(
      RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, 0)
    );

    const surfaceMaterial = new THREE.MeshStandardMaterial({
      color: '#7dd3fc',
      metalness: 0.12,
      roughness: 0.68
    });

    const sideMaterial = new THREE.MeshStandardMaterial({
      color: '#163348',
      metalness: 0.06,
      roughness: 0.9
    });

    const checkpointMaterial = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      emissive: '#7c4200',
      emissiveIntensity: 1.5,
      depthTest: true,
      depthWrite: false
    });

    const goalMaterial = new THREE.MeshStandardMaterial({
      color: '#22c55e',
      emissive: '#0d4d22',
      emissiveIntensity: 2.2,
      depthTest: true,
      depthWrite: false
    });

    const holesWorld = map.holes.map((hole) => ({
      ...hole,
      position: this.svgToBoard(map, hole.position.x, hole.position.y),
      radius: this.scaleRadius(map, hole.radius)
    }));

    const boardOutline = this.getOuterWallPoints(map);

    const boardSurfaceShape = new THREE.Shape(
      boardOutline.map((point) => this.boardToShapePoint(point))
    );

    for (const hole of holesWorld) {
      const holePath = new THREE.Path();
      holePath.absellipse(
        hole.position.x,
        -hole.position.z,
        hole.radius,
        hole.radius,
        0,
          Math.PI * 2,
          false,
          0
      );
      boardSurfaceShape.holes.push(holePath);
    }

    const boardSurfaceGeometry = new THREE.ExtrudeGeometry(boardSurfaceShape, {
      depth: BOARD_HALF_THICKNESS * 2,
      bevelEnabled: false,
      curveSegments: 40
    });
      boardSurfaceGeometry.rotateX(-Math.PI / 2);
      boardSurfaceGeometry.translate(0, -BOARD_HALF_THICKNESS, 0);
    boardSurfaceGeometry.computeVertexNormals();

    const boardSurface = new THREE.Mesh(boardSurfaceGeometry, [surfaceMaterial, sideMaterial]);
    boardSurface.castShadow = true;
    boardSurface.receiveShadow = true;
    group.add(boardSurface);

    const surfaceVertices = new Float32Array(
      boardSurfaceGeometry.getAttribute('position').array as ArrayLike<number>
    );
    const surfaceIndices = boardSurfaceGeometry.index
      ? new Uint32Array(boardSurfaceGeometry.index.array)
      : new Uint32Array(surfaceVertices.length / 3);

    if (!boardSurfaceGeometry.index) {
      for (let index = 0; index < surfaceIndices.length; index += 1) {
        surfaceIndices[index] = index;
      }
    }

    const boardCollider = ColliderDesc.trimesh(surfaceVertices, surfaceIndices)
      .setFriction(1.0)
      .setRestitution(0.02);
    this.world.createCollider(boardCollider, rigidBody);

    const wallSegments = this.getOuterWallSegments(map).concat(map.edges.map((edge) => ({
      ...edge,
      start: this.svgToBoard(map, edge.start.x, edge.start.y),
      end: this.svgToBoard(map, edge.end.x, edge.end.y),
      thickness: this.scaleThickness(map, edge.thickness)
    } satisfies WallSegment)));

    for (const segment of wallSegments) {
      this.addWallSegment(
        group,
        rigidBody,
        segment,
        sideMaterial,
        segment.id.startsWith('outer-') && this.isCornerOuterSegment(segment) ? Math.PI / 2 : 0
      );
    }

    const outerOutline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(
        boardOutline.map((point) => new THREE.Vector3(point.x, BOARD_WALL_HEIGHT + 0.03, point.z))
      ),
      new THREE.LineBasicMaterial({ color: '#08131c' })
    );
    outerOutline.position.y = BOARD_TOP_Y;
    group.add(outerOutline);

    for (const hole of holesWorld) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(hole.radius, 0.08, 16, 48),
        new THREE.MeshStandardMaterial({
          color: '#08131c',
          metalness: 0.15,
          roughness: 0.82
        })
        );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(hole.position.x, BOARD_TOP_Y + 0.03, hole.position.z);
      ring.receiveShadow = true;
      group.add(ring);
    }

    for (const checkpoint of map.checkpoints) {
      const position = this.svgToBoard(map, checkpoint.position.x, checkpoint.position.y);
      const radius = this.scaleRadius(map, checkpoint.radius);
      const checkpointMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, CHECKPOINT_HEIGHT, 48),
        checkpointMaterial
      );
        checkpointMesh.position.set(
          position.x,
          BOARD_TOP_Y + CHECKPOINT_HEIGHT / 2 + 0.02,
          position.z
        );
      checkpointMesh.receiveShadow = true;
      checkpointMesh.castShadow = true;
      checkpointMesh.renderOrder = 10;
      group.add(checkpointMesh);

      const checkpointHalo = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 1.02, 0.06, 16, 48),
        new THREE.MeshBasicMaterial({ color: '#ffd166' })
      );
      checkpointHalo.rotation.x = Math.PI / 2;
      checkpointHalo.position.set(position.x, BOARD_TOP_Y + CHECKPOINT_HEIGHT + 0.03, position.z);
      checkpointHalo.renderOrder = 11;
      group.add(checkpointHalo);
    }

    const goalPosition = this.svgToBoard(map, map.goal.position.x, map.goal.position.y);
    const goalRadius = this.scaleRadius(map, map.goal.radius);
    const goalMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(goalRadius, goalRadius * 1.05, GOAL_HEIGHT, 56),
      goalMaterial
    );
      goalMesh.position.set(
        goalPosition.x,
        BOARD_TOP_Y + GOAL_HEIGHT / 2 + 0.03,
        goalPosition.z
      );
    goalMesh.castShadow = true;
    goalMesh.receiveShadow = true;
    goalMesh.renderOrder = 12;
    group.add(goalMesh);

    const goalHalo = new THREE.Mesh(
      new THREE.TorusGeometry(goalRadius * 1.08, 0.08, 16, 56),
      new THREE.MeshBasicMaterial({ color: '#86efac' })
    );
    goalHalo.rotation.x = Math.PI / 2;
    goalHalo.position.set(goalPosition.x, BOARD_TOP_Y + GOAL_HEIGHT + 0.05, goalPosition.z);
    goalHalo.renderOrder = 13;
    group.add(goalHalo);

    const startPosition = this.svgToBoard(map, map.start.position.x, map.start.position.y);
    const startMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(this.scaleRadius(map, map.start.radius), this.scaleRadius(map, map.start.radius), 0.06, 48),
      new THREE.MeshStandardMaterial({
        color: '#c084fc',
        emissive: '#5b1f88',
        emissiveIntensity: 0.7
      })
    );
    startMesh.position.set(startPosition.x, BOARD_TOP_Y + 0.05, startPosition.z);
    startMesh.receiveShadow = true;
    startMesh.renderOrder = 9;
    group.add(startMesh);

    this.boardBundle = { group, rigidBody };
  }

  private addWallSegment(
    group: THREE.Group,
    rigidBody: RigidBody,
    segment: WallSegment,
    material: THREE.Material,
    rotationOffset = 0
  ) {
    const dx = segment.end.x - segment.start.x;
    const dz = segment.end.z - segment.start.z;
      const length = Math.hypot(dx, dz);

    if (length <= 0.001) {
      return;
    }

      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(length, BOARD_WALL_HEIGHT, segment.thickness),
        material
      );
      wall.position.set(
        (segment.start.x + segment.end.x) / 2,
        BOARD_TOP_Y + BOARD_WALL_HEIGHT / 2,
        (segment.start.z + segment.end.z) / 2
      );
      wall.rotation.y = Math.atan2(dz, dx) + rotationOffset;
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);

    const collider = ColliderDesc.cuboid(length / 2, BOARD_WALL_HEIGHT / 2, segment.thickness / 2)
      .setTranslation(wall.position.x, wall.position.y, wall.position.z)
      .setRotation(wall.quaternion);
    this.world.createCollider(collider, rigidBody);
  }

  private getOuterWallSegments(map: LoadedMap): WallSegment[] {
    const points = this.getOuterWallPoints(map);
  
      const segments: WallSegment[] = [];
    for (let index = 0; index < points.length; index += 1) {
      segments.push({
        id: `outer-${index}`,
        start: points[index],
        end: points[(index + 1) % points.length],
        thickness: BOARD_WALL_THICKNESS
      });
    }

    return segments;
  }

  private getOuterWallPoints(map: LoadedMap) {
    return map.boardShape.map((point) => this.svgToBoard(map, point.x, point.y));
  }

  private isCornerOuterSegment(segment: WallSegment) {
    const midpointX = (segment.start.x + segment.end.x) / 2;
    const midpointZ = (segment.start.z + segment.end.z) / 2;
    const dx = segment.end.x - segment.start.x;
    const dz = segment.end.z - segment.start.z;
    return (
      Math.abs(midpointX) > 0.01 &&
      Math.abs(midpointZ) > 0.01 &&
      Math.abs(dx) > 0.01 &&
      Math.abs(dz) > 0.01
    );
  }

  private svgToBoard(map: LoadedMap, x: number, y: number): BoardPoint {
    const usableRadius = BOARD_RADIUS - BOARD_WALL_THICKNESS * 2;
    return {
      x: (1 - (x / map.viewBox.width) * 2) * usableRadius,
      z: (1 - (y / map.viewBox.height) * 2) * usableRadius
    };
  }

  private boardToShapePoint(point: BoardPoint) {
    return new THREE.Vector2(point.x, -point.z);
  }

  private scaleRadius(map: LoadedMap, radius: number) {
    return (radius / map.viewBox.width) * (BOARD_RADIUS - BOARD_WALL_THICKNESS * 2) * 2;
  }

  private scaleThickness(map: LoadedMap, thickness: number) {
    return Math.max(
      0.25,
      (thickness / map.viewBox.width) * (BOARD_RADIUS - BOARD_WALL_THICKNESS * 2) * 2
    );
  }

  private animate = () => {
    this.animationFrame = requestAnimationFrame(this.animate);
    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.accumulator += delta;

    while (this.accumulator >= FIXED_TIMESTEP) {
      this.stepPhysics(FIXED_TIMESTEP);
      this.accumulator -= FIXED_TIMESTEP;
    }

    this.syncSceneFromPhysics();
    this.renderer.render(this.scene, this.camera);
  };

  private stepPhysics(delta: number) {
    if (!this.boardBundle) {
      return;
    }

    this.updateTargetTilt(delta);

    this.currentTilt.x = THREE.MathUtils.damp(
      this.currentTilt.x,
      this.targetTilt.x,
      TILT_RESPONSE,
      delta
    );
    this.currentTilt.y = THREE.MathUtils.damp(
      this.currentTilt.y,
      this.targetTilt.y,
      TILT_RESPONSE,
      delta
    );

    const boardQuaternion = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.currentTilt.y, 0, this.currentTilt.x)
    );

    this.boardBundle.group.quaternion.copy(boardQuaternion);
    this.boardBundle.rigidBody.setNextKinematicRotation(boardQuaternion);
    this.boardBundle.rigidBody.setNextKinematicTranslation({ x: 0, y: 0, z: 0 });

    this.world.step();
    this.updateProgressState();
  }

  private updateTargetTilt(delta: number) {
    const sideStrengths = this.input.getSideStrengths();
    const influence = new THREE.Vector2();

    for (let side = 0; side < sideStrengths.length; side += 1) {
      const angle = (side / 8) * Math.PI * 2;
      const outward = new THREE.Vector2(Math.cos(angle), Math.sin(angle));
      influence.addScaledVector(outward, sideStrengths[side]);
    }

    if (influence.lengthSq() > 1) {
      influence.normalize();
    }

    this.targetTilt.set(influence.x * MAX_TILT_RADIANS, influence.y * MAX_TILT_RADIANS);

    if (delta === 0) {
      this.currentTilt.copy(this.targetTilt);
    }
  }

  private syncSceneFromPhysics() {
    const translation = this.marbleBody.translation();
    const rotation = this.marbleBody.rotation();
    this.marbleMesh.position.set(translation.x, translation.y, translation.z);
    this.marbleMesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
  }

  private updateProgressState() {
    if (!this.loadedMap) {
      return;
    }

    const position = this.marbleBody.translation();

    for (let index = 0; index < this.loadedMap.checkpoints.length; index += 1) {
      if (index <= this.checkpointIndex) {
        continue;
      }

      const checkpoint = this.loadedMap.checkpoints[index];
      const checkpointPosition = this.svgToBoard(
        this.loadedMap,
        checkpoint.position.x,
        checkpoint.position.y
      );
      const distance = Math.hypot(
        position.x - checkpointPosition.x,
        position.z - checkpointPosition.z
      );

      if (distance <= this.scaleRadius(this.loadedMap, checkpoint.radius) + MARBLE_RADIUS * 0.85) {
        this.currentCheckpoint = checkpoint;
        this.checkpointIndex = index;
        this.checkpointText.textContent = `Checkpoint: ${checkpoint.id}`;
        this.showToast(`Checkpoint saved: ${checkpoint.id}`);
      }
    }

    const goalPosition = this.svgToBoard(
      this.loadedMap,
      this.loadedMap.goal.position.x,
      this.loadedMap.goal.position.y
    );
    const goalDistance = Math.hypot(position.x - goalPosition.x, position.z - goalPosition.z);

    if (
      !this.hasWon &&
      goalDistance <= this.scaleRadius(this.loadedMap, this.loadedMap.goal.radius) &&
      position.y <= 1.3
    ) {
      this.hasWon = true;
      this.statusText.textContent = `Goal reached on ${this.loadedMap.name}. Choose another map or replay.`;
      this.showToast('Goal reached!');
    }

    if (position.y < -8.5) {
      this.resetToCheckpoint();
    }
  }

  private resetToCheckpoint() {
    if (!this.loadedMap) {
      return;
    }

    const marker = this.currentCheckpoint ?? this.loadedMap.start;
    const worldPosition = this.svgToBoard(this.loadedMap, marker.position.x, marker.position.y);
    this.marbleBody.setTranslation(
      {
        x: worldPosition.x,
        y: 2.1,
        z: worldPosition.z
      },
      true
    );
    this.marbleBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.marbleBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.hasWon = false;

    const label = marker.id === 'start' ? 'start' : marker.id;
    this.checkpointText.textContent = `Checkpoint: ${label}`;
    this.statusText.textContent = `Reach the goal on ${this.loadedMap.name}.`;
  }

  private showToast(message: string) {
    this.toast.textContent = message;
    this.toast.classList.add('is-visible');
    window.setTimeout(() => {
      this.toast.classList.remove('is-visible');
    }, 1800);
  }

  private onResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };
}
