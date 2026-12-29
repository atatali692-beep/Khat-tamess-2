import { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface AssetPreview3DProps {
  glbBuffer?: ArrayBuffer | null;
  sketchfabEmbedUrl?: string | null;
  label?: string;
}

export function AssetPreview3D({
  glbBuffer,
  sketchfabEmbedUrl,
  label,
}: AssetPreview3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [stats, setStats] = useState<{
    triangles: number;
    meshes: number;
    hasPbr: boolean;
  } | null>(null);

  useEffect(() => {
    if (!glbBuffer || sketchfabEmbedUrl) {
      setStatus('idle');
      setStats(null);
      return;
    }

    const mount = mountRef.current;
    if (!mount) return;

    setStatus('loading');
    setErrorMsg('');

    const width = Math.max(240, mount.clientWidth || 380);
    const height = Math.max(220, mount.clientHeight || 280);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setStatus('error');
      setErrorMsg('تعذر تهيئة WebGL للمعاينة ثلاثية الأبعاد');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    while (mount.firstChild) {
      mount.removeChild(mount.firstChild);
    }
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1015);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 500);
    camera.position.set(2.4, 1.5, 2.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.8;
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight(0xdce8f8, 0x262e35, 0.9);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff4df, 2.2);
    keyLight.position.set(5, 7, 4);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x7fb3ff, 0.8);
    rimLight.position.set(-4, 3, -5);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(6, 12, 0x334155, 0x1e293b);
    scene.add(grid);

    const loader = new GLTFLoader();
    let loadedRoot: THREE.Object3D | null = null;
    let rafId = 0;
    let disposed = false;

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    loader.parse(
      glbBuffer.slice(0),
      '',
      (gltf) => {
        if (disposed) return;
        const root = gltf.scene;
        let triangles = 0;
        let meshes = 0;
        let hasPbr = false;

        root.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh || !m.geometry) return;
          meshes++;
          const idx = m.geometry.index;
          const pos = m.geometry.attributes.position;
          if (idx) triangles += Math.floor(idx.count / 3);
          else if (pos) triangles += Math.floor(pos.count / 3);

          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std?.map) {
              std.map.colorSpace = THREE.SRGBColorSpace;
              std.map.anisotropy = maxAniso;
            }
            if (std?.normalMap || std?.roughnessMap || std?.metalnessMap) {
              hasPbr = true;
            }
          }
        });

        // Normalize and place flush on y = 0
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 2.0 / maxDim;
        root.scale.setScalar(scale);
        root.position.set(
          -center.x * scale,
          -box.min.y * scale,
          -center.z * scale
        );

        scene.add(root);
        loadedRoot = root;

        const fittedCenter = new THREE.Vector3(0, (size.y * scale) * 0.45, 0);
        controls.target.copy(fittedCenter);
        camera.position.set(2.3, Math.max(1.2, size.y * scale * 0.85), 2.5);
        controls.update();

        setStats({ triangles, meshes, hasPbr });
        setStatus('ready');
      },
      (err) => {
        if (disposed) return;
        setStatus('error');
        setErrorMsg(err instanceof Error ? err.message : 'فشل عرض النموذج ثلاثي الأبعاد');
      }
    );

    let resizeRafId = 0;
    const resizeObs = new ResizeObserver(() => {
      if (disposed || resizeRafId) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = 0;
        if (disposed || !mount) return;
        const w = Math.max(240, mount.clientWidth);
        const h = Math.max(220, mount.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
    });
    resizeObs.observe(mount);

    const animate = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (resizeRafId) cancelAnimationFrame(resizeRafId);
      resizeObs.disconnect();
      controls.dispose();
      controlsRef.current = null;
      if (loadedRoot) {
        loadedRoot.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh) {
            m.geometry?.dispose();
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => mat?.dispose());
          }
        });
      }
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [glbBuffer, sketchfabEmbedUrl]);

  if (sketchfabEmbedUrl) {
    return (
      <div className="relative h-[260px] w-full overflow-hidden rounded-lg border border-[#283542] bg-[#0b1015]">
        <iframe
          title={label || 'معاينة Sketchfab ثلاثية الأبعاد'}
          src={`${sketchfabEmbedUrl}?autostart=1&ui_theme=dark&ui_infos=0&ui_watermark=0`}
          allow="autoplay; fullscreen; xr-spatial-tracking"
          className="h-full w-full border-0"
        />
      </div>
    );
  }

  return (
    <div className="relative h-[260px] w-full overflow-hidden rounded-lg border border-[#283542] bg-[#0b1015]">
      <div ref={mountRef} className="h-full w-full" />

      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0b1015]/90 text-xs text-slate-300">
          <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
          <span>جاري تجهيز المعاينة ثلاثية الأبعاد...</span>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b1015]/95 p-4 text-center text-xs text-red-400">
          {errorMsg}
        </div>
      )}

      {status === 'idle' && !glbBuffer && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b1015] p-4 text-center text-xs text-slate-500">
          اختر نموذجاً للعرض ثلاثي الأبعاد
        </div>
      )}

      {status === 'ready' && stats && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-[#090d12]/85 px-2.5 py-1.5 font-mono text-[10px] text-slate-300 tabular-nums">
          <span>
            {stats.triangles.toLocaleString('en-US')} tri · {stats.meshes} mesh ·{' '}
            {stats.hasPbr ? 'PBR' : 'Color'}
          </span>
          <button
            type="button"
            onClick={() => controlsRef.current?.reset()}
            className="pointer-events-auto flex items-center gap-1 rounded border border-[#2d3b47] bg-[#141c24] px-1.5 py-0.5 font-sans text-[10px] text-slate-200 hover:bg-[#1d2833]"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            إعادة ضبط
          </button>
        </div>
      )}
    </div>
  );
}
