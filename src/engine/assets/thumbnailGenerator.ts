import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const THUMB_SIZE = 256;

/**
 * Renders a crisp 3/4 studio thumbnail directly from a real GLB binary buffer
 * and disposes all WebGL resources immediately (zero GPU memory leak).
 */
export async function captureGlbThumbnailWebp(glbBuffer: ArrayBuffer): Promise<Blob | null> {
  if (!glbBuffer || glbBuffer.byteLength < 12) return null;

  let renderer: THREE.WebGLRenderer | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  let envTex: THREE.Texture | null = null;
  let root: THREE.Object3D | null = null;

  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x131b24);

    pmrem = new THREE.PMREMGenerator(renderer);
    envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const hemi = new THREE.HemisphereLight(0xddeeff, 0x34404a, 1.0);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff5e0, 2.35);
    key.position.set(5, 7, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fb3ff, 0.9);
    rim.position.set(-4, 3, -5);
    scene.add(rim);

    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        glbBuffer.slice(0),
        '',
        (g) => resolve(g),
        (err) => reject(err)
      );
    });

    root = gltf.scene;
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 2.0 / maxDim;

    root.scale.setScalar(scale);
    root.position.set(
      -center.x * scale,
      -center.y * scale,
      -center.z * scale
    );
    scene.add(root);

    const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 50);
    camera.position.set(2.35, 1.35, 2.45);
    camera.lookAt(0, 0, 0);

    renderer.render(scene, camera);

    const blob = await new Promise<Blob | null>((resolve) => {
      renderer!.domElement.toBlob(
        (b) => resolve(b),
        'image/webp',
        0.86
      );
    });
    return blob;
  } catch {
    return null;
  } finally {
    if (root) {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) m?.dispose();
        }
      });
    }
    envTex?.dispose();
    pmrem?.dispose();
    if (renderer) {
      renderer.dispose();
      renderer.forceContextLoss();
    }
  }
}
