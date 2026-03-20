import * as THREE from 'three';
import { HeadPose } from './headPose';
import { OffAxisCamera } from './offAxisCamera';
import { calibrationManager, CalibrationData } from './calibration';

export interface ThreeSceneOptions {
  container: HTMLElement;
  width?: number;
  height?: number;
}

export class ThreeSceneManager {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private offAxisCamera: OffAxisCamera;
  private model: THREE.Object3D | null = null;
  private animationFrameId: number | null = null;
  private isRunning = false;
  private currentHeadPose: HeadPose = { x: 0.5, y: 0.5, z: 1 };
  private debugMode: boolean = false;
  private debugHelpers: THREE.Object3D[] = [];
  private roomObjects: THREE.Object3D[] = [];
  private particles: THREE.Points | null = null;
  private clock = new THREE.Clock();

  constructor(options: ThreeSceneOptions) {
    const width = options.width || options.container.clientWidth;
    const height = options.height || options.container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0a12);

    this.camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000);
    this.camera.position.z = 5;

    const calibration = calibrationManager.getCalibration();
    calibration.pixelWidth = width;
    calibration.pixelHeight = height;
    calibrationManager.updatePixelDimensions(width, height);

    this.offAxisCamera = new OffAxisCamera(this.camera, calibration);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    options.container.appendChild(this.renderer.domElement);

    this.buildCityScene();
    this.createWireframeRoom();
    this.createDebugHelpers();
  }

  private buildCityScene(): void {
    const ambientLight = new THREE.AmbientLight(0x1a1a3a, 0.3);
    this.scene.add(ambientLight);

    const moonLight = new THREE.DirectionalLight(0x4466aa, 0.4);
    moonLight.position.set(0.5, 1, 0.5);
    this.scene.add(moonLight);

    const screenDims = this.offAxisCamera.getScreenDimensions();
    const roomW = screenDims.width;
    const roomH = screenDims.height;
    const roomD = 0.35;
    const floorY = -roomH / 2;

    const cityGroup = new THREE.Group();

    // --- Ground plane with neon grid ---
    const groundGeo = new THREE.PlaneGeometry(roomW * 0.95, roomD * 0.95, 16, 16);
    const groundMat = new THREE.MeshBasicMaterial({
      color: 0x000008,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, floorY + 0.001, -roomD / 2);
    cityGroup.add(ground);

    // Solid dark ground underneath the grid
    const solidGround = new THREE.Mesh(
      new THREE.PlaneGeometry(roomW, roomD),
      new THREE.MeshBasicMaterial({ color: 0x050510 })
    );
    solidGround.rotation.x = -Math.PI / 2;
    solidGround.position.set(0, floorY, -roomD / 2);
    cityGroup.add(solidGround);

    // --- Buildings ---
    const palette = [0x00ffff, 0xff00ff, 0xff6600, 0x00ff88, 0xffee00, 0x8844ff];
    const buildingCount = 45;
    const rng = this.seededRandom(42);

    for (let i = 0; i < buildingCount; i++) {
      const bw = 0.008 + rng() * 0.018;
      const bd = 0.008 + rng() * 0.018;
      const bh = 0.01 + rng() * 0.08;

      const x = (rng() - 0.5) * roomW * 0.85;
      const z = -(rng() * roomD * 0.85 + 0.02);

      const bodyGeo = new THREE.BoxGeometry(bw, bh, bd);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x0c0c1a,
        roughness: 0.8,
        metalness: 0.2,
      });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.set(x, floorY + bh / 2, z);
      cityGroup.add(body);

      // Neon edge outline
      const edgesGeo = new THREE.EdgesGeometry(bodyGeo);
      const accent = palette[Math.floor(rng() * palette.length)];
      const edgesMat = new THREE.LineBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.5 + rng() * 0.5,
      });
      const edges = new THREE.LineSegments(edgesGeo, edgesMat);
      edges.position.copy(body.position);
      cityGroup.add(edges);

      // Window lights — small emissive rectangles on tall buildings
      if (bh > 0.03) {
        const rows = Math.floor(bh / 0.012);
        const cols = Math.max(1, Math.floor(bw / 0.006));
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (rng() < 0.4) continue; // some windows off
            const wy = floorY + 0.005 + r * 0.012;
            const wx = x - bw / 2 + 0.003 + c * 0.006;
            const winGeo = new THREE.PlaneGeometry(0.003, 0.005);
            const winColor = rng() > 0.3 ? 0xffeebb : accent;
            const winMat = new THREE.MeshBasicMaterial({
              color: winColor,
              transparent: true,
              opacity: 0.4 + rng() * 0.6,
            });
            const win = new THREE.Mesh(winGeo, winMat);
            win.position.set(wx, wy, z + bd / 2 + 0.0005);
            cityGroup.add(win);
          }
        }
      }
    }

    // --- Floating particles (dust / ambient light motes) ---
    const particleCount = 120;
    const positions = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = (rng() - 0.5) * roomW * 0.9;
      positions[i * 3 + 1] = floorY + rng() * roomH * 0.9;
      positions[i * 3 + 2] = -(rng() * roomD * 0.9 + 0.01);
      const c = new THREE.Color(palette[Math.floor(rng() * palette.length)]);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    particleGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const particleMat = new THREE.PointsMaterial({
      size: 0.003,
      vertexColors: true,
      transparent: true,
      opacity: 0.7,
      sizeAttenuation: true,
    });
    this.particles = new THREE.Points(particleGeo, particleMat);
    cityGroup.add(this.particles);

    this.model = cityGroup;
    this.scene.add(cityGroup);
  }

  private seededRandom(seed: number): () => number {
    let s = seed;
    return () => {
      s = (s * 16807 + 0) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  private createWireframeRoom(): void {
    this.removeWireframeRoom();

    const screenDims = this.offAxisCamera.getScreenDimensions();
    const roomWidth = screenDims.width;
    const roomHeight = screenDims.height;
    const roomDepth = 0.35;
    const gridDivisions = 8;
    const gridColor = 0x1a3a5a;

    const wallMaterial = new THREE.LineBasicMaterial({
      color: gridColor,
      transparent: true,
      opacity: 0.8,
      depthTest: true,
      depthWrite: true,
      linewidth: 8
    });

    const createGridWall = (width: number, height: number): THREE.LineSegments => {
      const geometry = new THREE.BufferGeometry();
      const vertices: number[] = [];

      for (let i = 0; i <= gridDivisions; i++) {
        const t = i / gridDivisions;
        vertices.push(-width / 2 + t * width, -height / 2, 0);
        vertices.push(-width / 2 + t * width, height / 2, 0);
      }

      for (let i = 0; i <= gridDivisions; i++) {
        const t = i / gridDivisions;
        vertices.push(-width / 2, -height / 2 + t * height, 0);
        vertices.push(width / 2, -height / 2 + t * height, 0);
      }

      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      return new THREE.LineSegments(geometry, wallMaterial);
    };

    const backWall = createGridWall(roomWidth, roomHeight);
    backWall.position.z = -roomDepth;
    this.scene.add(backWall);
    this.roomObjects.push(backWall);

    const leftWall = createGridWall(roomDepth, roomHeight);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.x = -roomWidth / 2;
    leftWall.position.z = -roomDepth / 2;
    this.scene.add(leftWall);
    this.roomObjects.push(leftWall);

    const rightWall = createGridWall(roomDepth, roomHeight);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.x = roomWidth / 2;
    rightWall.position.z = -roomDepth / 2;
    this.scene.add(rightWall);
    this.roomObjects.push(rightWall);

    const floor = createGridWall(roomWidth, roomDepth);
    floor.rotation.x = Math.PI / 2;
    floor.position.y = -roomHeight / 2;
    floor.position.z = -roomDepth / 2;
    this.scene.add(floor);
    this.roomObjects.push(floor);

    const ceiling = createGridWall(roomWidth, roomDepth);
    ceiling.rotation.x = -Math.PI / 2;
    ceiling.position.y = roomHeight / 2;
    ceiling.position.z = -roomDepth / 2;
    this.scene.add(ceiling);
    this.roomObjects.push(ceiling);

    const screenFrame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(roomWidth, roomHeight)),
      new THREE.LineBasicMaterial({
        color: 0x00ffff,
        linewidth: 4,
        depthTest: true,
        depthWrite: true
      })
    );
    screenFrame.position.z = 0.001;
    this.scene.add(screenFrame);
    this.roomObjects.push(screenFrame);
  }

  private removeWireframeRoom(): void {
    this.roomObjects.forEach(obj => {
      this.scene.remove(obj);
      if (obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (obj.material instanceof THREE.Material) {
          obj.material.dispose();
        }
      }
    });
    this.roomObjects = [];
  }

  private createDebugHelpers(): void {
    const axesHelper = new THREE.AxesHelper(0.1);
    axesHelper.visible = false;
    this.debugHelpers.push(axesHelper);
    this.scene.add(axesHelper);

    const headPositionMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.02, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff00ff })
    );
    headPositionMarker.visible = false;
    this.debugHelpers.push(headPositionMarker);
    this.scene.add(headPositionMarker);
  }

  updateHeadPose(headPose: HeadPose): void {
    this.currentHeadPose = headPose;
  }

  setDebugMode(enabled: boolean): void {
    this.debugMode = enabled;
    this.debugHelpers.forEach(helper => {
      helper.visible = enabled;
    });
  }

  updateCalibration(calibration: CalibrationData): void {
    this.offAxisCamera.updateCalibration(calibration);
    this.createWireframeRoom();
  }

  updateModelPosition(x: number, y: number, z: number): void {
    if (this.model) {
      this.model.position.set(x, y, z);
    }
  }

  updateModelScale(scale: number): void {
    if (this.model) {
      this.model.scale.set(scale, scale, scale);
    }
  }

  getModelPosition(): { x: number; y: number; z: number } {
    if (this.model) {
      return {
        x: this.model.position.x,
        y: this.model.position.y,
        z: this.model.position.z
      };
    }
    return { x: 0, y: -0.09, z: -0.03 };
  }

  getModelScale(): number {
    if (this.model) {
      return this.model.scale.x;
    }
    return 0.071;
  }

  updateModelRotation(x: number, y: number, z: number): void {
    if (this.model) {
      this.model.rotation.set(x, y, z);
    }
  }

  getModelRotation(): { x: number; y: number; z: number } {
    if (this.model) {
      return {
        x: this.model.rotation.x,
        y: this.model.rotation.y,
        z: this.model.rotation.z
      };
    }
    return { x: 0, y: -0.628, z: 0 };
  }

  private animate = (): void => {
    if (!this.isRunning) return;

    this.animationFrameId = requestAnimationFrame(this.animate);

    this.offAxisCamera.updateFromHeadPose(this.currentHeadPose);

    if (this.debugMode && this.debugHelpers.length > 1) {
      const worldPos = this.offAxisCamera.headPoseToWorldPosition(this.currentHeadPose);
      this.debugHelpers[1].position.set(worldPos.x, worldPos.y, worldPos.z);
    }

    // Animate particles — gentle upward drift
    if (this.particles) {
      const t = this.clock.getElapsedTime();
      const pos = this.particles.geometry.attributes.position as THREE.BufferAttribute;
      const screenDims = this.offAxisCamera.getScreenDimensions();
      const floorY = -screenDims.height / 2;
      const ceilY = screenDims.height / 2;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i);
        y += 0.00008 + Math.sin(t + i) * 0.00003;
        if (y > ceilY) y = floorY;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  };

  start(): void {
    if (!this.isRunning) {
      this.isRunning = true;
      this.animate();
    }
  }

  stop(): void {
    this.isRunning = false;
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  dispose(): void {
    this.stop();

    if (this.model) {
      this.model.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          if (child.material instanceof THREE.Material) {
            child.material.dispose();
          }
        }
      });
    }

    this.renderer.dispose();

    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
  }
}
